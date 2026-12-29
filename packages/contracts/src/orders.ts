import { z } from 'zod';
import { ORDER_STATUSES } from './statuses';

export const deliveryAddressSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(80),
  phone: z
    .string()
    .trim()
    .regex(/^[6-9]\d{9}$/, 'Enter a 10-digit mobile number'),
  line1: z.string().trim().min(5, 'Enter the flat, building and street').max(160),
  pincode: z
    .string()
    .trim()
    .regex(/^[1-9]\d{5}$/, 'Enter a 6-digit PIN code'),
});
export type DeliveryAddress = z.infer<typeof deliveryAddressSchema>;

export const checkoutRequestSchema = z.object({
  address: deliveryAddressSchema,
  /** The total the customer saw. The server refuses if its own total differs. */
  expectedTotalPaise: z.int().positive(),
});
export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;

export const idempotencyKeySchema = z
  .string({ error: 'Send an Idempotency-Key header' })
  .regex(/^[\w-]{16,64}$/, 'Idempotency-Key must be 16 to 64 letters, digits, - or _');

export const PAYMENT_PROVIDERS = ['MOCK', 'RAZORPAY'] as const;
export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number];

/** What the browser needs to open the payment screen. */
export const paymentSessionSchema = z.object({
  provider: z.enum(PAYMENT_PROVIDERS),
  providerOrderId: z.string(),
  amountPaise: z.int(),
  currency: z.literal('INR'),
  /** Razorpay's public key ID; absent for the mock. */
  keyId: z.string().optional(),
});
export type PaymentSession = z.infer<typeof paymentSessionSchema>;

export const checkoutResponseSchema = z.object({
  orderId: z.uuid(),
  payment: paymentSessionSchema,
});
export type CheckoutResponse = z.infer<typeof checkoutResponseSchema>;

/** Proof of payment that the provider hands to the browser. */
export const confirmPaymentSchema = z.object({
  providerPaymentId: z.string().min(1).max(100),
  signature: z.string().min(1).max(200),
});
export type ConfirmPayment = z.infer<typeof confirmPaymentSchema>;

export const mockPaymentRequestSchema = z.object({ outcome: z.enum(['success', 'failure']) });
export const mockPaymentResponseSchema = z.object({ proof: confirmPaymentSchema.nullable() });

const orderSummarySchema = z.object({
  id: z.uuid(),
  status: z.enum(ORDER_STATUSES),
  totalPaise: z.int(),
  unitCount: z.int(),
  createdAt: z.iso.datetime(),
});
export const orderListSchema = z.object({ orders: z.array(orderSummarySchema) });
export type OrderList = z.infer<typeof orderListSchema>;

export const orderDetailSchema = orderSummarySchema.extend({
  version: z.int(),
  subtotalPaise: z.int(),
  deliveryFeePaise: z.int(),
  reservationExpiresAt: z.iso.datetime(),
  /** When the order is due. Null until it is paid. */
  promisedAt: z.iso.datetime().nullable(),
  deliveryAddress: deliveryAddressSchema,
  items: z.array(
    z.object({
      productId: z.uuid(),
      name: z.string(),
      unit: z.string(),
      unitPricePaise: z.int(),
      qty: z.int(),
      /** Units the picker could not find. Stays 0 until the order is packed. */
      missingQty: z.int(),
    }),
  ),
  events: z.array(
    z.object({ version: z.int(), status: z.enum(ORDER_STATUSES), at: z.iso.datetime() }),
  ),
  payment: z.object({
    status: z.enum(['CREATED', 'FAILED', 'CAPTURED']),
    refundedPaise: z.int(),
    /** Money that is owed back but has not been confirmed by the provider yet. */
    refundPendingPaise: z.int(),
  }),
});
export type OrderDetail = z.infer<typeof orderDetailSchema>;
