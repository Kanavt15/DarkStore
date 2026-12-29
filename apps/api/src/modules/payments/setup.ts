import type { Config } from '../../platform/config';
import { createMockProvider, type MockProvider } from './mock';
import { paymentProviders, type PaymentProviders } from './provider';
import { createRazorpayProvider } from './razorpay';
import { sign } from './signature';

export interface PaymentSetup {
  providers: PaymentProviders;
  mock: MockProvider;
}

export function setUpPayments(config: Config): PaymentSetup {
  // Derived, so every API process agrees on it without another secret to manage.
  const mock = createMockProvider(sign(config.JWT_SECRET, 'mock-gateway'));
  const {
    RAZORPAY_KEY_ID: keyId,
    RAZORPAY_KEY_SECRET: keySecret,
    RAZORPAY_WEBHOOK_SECRET: webhookSecret,
  } = config;
  const razorpay =
    keyId && keySecret && webhookSecret
      ? createRazorpayProvider({ keyId, keySecret, webhookSecret })
      : undefined;

  const providers =
    config.PAYMENT_PROVIDER === 'razorpay' && razorpay
      ? paymentProviders(razorpay, [mock])
      : paymentProviders(mock, razorpay && [razorpay]);
  return { providers, mock };
}
