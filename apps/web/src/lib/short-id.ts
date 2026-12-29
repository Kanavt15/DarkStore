/** How an order is named to people. The full ID is only for links and requests. */
export const shortId = (id: string): string => id.slice(0, 8);
