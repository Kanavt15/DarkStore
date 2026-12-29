import {
  confirmPaymentSchema,
  mockPaymentRequestSchema,
  type PaymentProviderName,
} from '@darkstore/contracts';
import { payments, type Database } from '@darkstore/db';
import { eq } from 'drizzle-orm';
import type { Logger } from 'pino';
import { HttpError } from '../../platform/errors';
import { uuidParam, type Route } from '../../platform/routes';
import { requireOwnOrder } from '../orders/policy';
import { applyPaymentEvent, receiveWebhook } from './apply-event';
import { InvalidSignatureError, type PaymentProvider } from './provider';
import { openPaymentSession } from './session';
import type { PaymentSetup } from './setup';

const badSignature = () =>
  new HttpError(400, 'INVALID_SIGNATURE', 'The signature does not match the message');

export function paymentRoutes(deps: {
  db: Database;
  logger: Logger;
  payments: PaymentSetup;
}): Route[] {
  const { db, logger } = deps;
  const { providers, mock } = deps.payments;

  const webhookRoute = (path: string, name: PaymentProviderName): Route => ({
    method: 'post',
    path,
    // Public because the caller is the provider; the signature is the credential.
    access: 'public',
    handler: async (req, res) => {
      const rawBody: unknown = req.body;
      if (!Buffer.isBuffer(rawBody)) throw badSignature();
      let message;
      try {
        message = providers.get(name).readWebhook(rawBody, req.headers);
      } catch (error) {
        if (error instanceof InvalidSignatureError) throw badSignature();
        throw error;
      }
      res.json({ outcome: await receiveWebhook({ db, logger }, name, message) });
    },
  });

  const routes: Route[] = [
    {
      method: 'post',
      path: '/api/orders/:orderId/payment-session',
      access: ['CUSTOMER'],
      handler: async (req, res) => {
        const order = await requireOwnOrder(db, req, uuidParam(req, 'orderId'));
        res.json(await openPaymentSession({ db, providers, logger }, order.id));
      },
    },
    {
      method: 'post',
      path: '/api/orders/:orderId/payment/confirm',
      access: ['CUSTOMER'],
      handler: async (req, res) => {
        const order = await requireOwnOrder(db, req, uuidParam(req, 'orderId'));
        const proof = confirmPaymentSchema.parse(req.body);
        const [payment] = await db.select().from(payments).where(eq(payments.orderId, order.id));
        if (!payment?.providerOrderId) throw badSignature();

        const provider: PaymentProvider = providers.get(payment.provider);
        let event;
        try {
          event = await provider.confirm(payment.providerOrderId, proof);
        } catch (error) {
          if (error instanceof InvalidSignatureError) throw badSignature();
          throw error;
        }
        await db.transaction((tx) => applyPaymentEvent(tx, provider.name, event));
        res.status(204).end();
      },
    },
    webhookRoute('/api/webhooks/mock', 'MOCK'),
  ];

  if (providers.active.name === 'RAZORPAY') {
    routes.push(webhookRoute('/api/webhooks/razorpay', 'RAZORPAY'));
  } else {
    routes.push({
      // Stands in for the gateway's own payment page.
      method: 'post',
      path: '/api/mock-gateway/orders/:orderId/pay',
      access: ['CUSTOMER'],
      handler: async (req, res) => {
        const order = await requireOwnOrder(db, req, uuidParam(req, 'orderId'));
        const { outcome } = mockPaymentRequestSchema.parse(req.body);
        const session = await openPaymentSession({ db, providers, logger }, order.id);
        const { webhook, proof } = mock.pay(session.providerOrderId, outcome);
        await receiveWebhook(
          { db, logger },
          'MOCK',
          mock.readWebhook(webhook.body, webhook.headers),
        );
        res.json({ proof });
      },
    });
  }
  return routes;
}
