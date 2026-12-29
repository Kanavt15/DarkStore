import type { ConfirmPayment, PaymentSession } from '@darkstore/contracts';

const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';

interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_signature: string;
}
type RazorpayConstructor = new (options: object) => {
  open: () => void;
  on: (event: 'payment.failed', handler: () => void) => void;
};
const constructorOnPage = () => (window as { Razorpay?: RazorpayConstructor }).Razorpay;

function loadRazorpay(): Promise<RazorpayConstructor> {
  const loaded = constructorOnPage();
  if (loaded) return Promise.resolve(loaded);
  return new Promise((resolve, reject) => {
    const failed = () => reject(new Error('The payment page could not be loaded'));
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.onload = () => {
      const Razorpay = constructorOnPage();
      if (Razorpay) resolve(Razorpay);
      else failed();
    };
    script.onerror = () => {
      script.remove();
      failed();
    };
    document.head.append(script);
  });
}

/** Opens Razorpay's payment window. Resolves with proof, or null if it was closed unpaid. */
export async function payWithRazorpay(
  session: PaymentSession,
  prefill: { name: string; contact: string },
): Promise<ConfirmPayment | null> {
  const Razorpay = await loadRazorpay();
  return new Promise((resolve) => {
    const checkout = new Razorpay({
      key: session.keyId,
      order_id: session.providerOrderId,
      amount: session.amountPaise,
      currency: session.currency,
      name: 'DarkStore OS',
      prefill,
      theme: { color: '#0e5266' },
      handler: (response: RazorpayResponse) =>
        resolve({
          providerPaymentId: response.razorpay_payment_id,
          signature: response.razorpay_signature,
        }),
      // The window stays open after a failed attempt so the customer can try another way.
      modal: { ondismiss: () => resolve(null) },
    });
    checkout.open();
  });
}
