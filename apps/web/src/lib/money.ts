const rupees = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  trailingZeroDisplay: 'stripIfInteger',
});

/** Shows integer paise as rupees: 4500 is ₹45, 4550 is ₹45.50. */
export const formatPaise = (paise: number): string => rupees.format(paise / 100);
