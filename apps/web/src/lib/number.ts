const format = new Intl.NumberFormat('en-IN');

export const formatNumber = (value: number): string => format.format(value);

/** A number with the word for what it counts. */
export const count = (total: number, one: string, many = `${one}s`): string =>
  `${formatNumber(total)} ${total === 1 ? one : many}`;
