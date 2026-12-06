/**
 * Exact XLM arithmetic. Every amount in the ledger is an integer number of
 * stroops held in a `bigint`; floating-point numbers never represent money.
 */

/** Stroops per XLM (1 XLM = 10,000,000 stroops). */
export const STROOPS = 10_000_000n

/**
 * Parses a decimal XLM string (up to 12 integer digits and 7 decimals) into
 * stroops. Rejects numbers, signs, exponents and extra precision instead of
 * rounding.
 */
export function parseXlm(value: unknown): bigint {
  if (typeof value !== 'string' || !/^\d{1,12}(\.\d{1,7})?$/.test(value)) {
    throw new Error('Enter an XLM amount with up to seven decimal places.')
  }
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole) * STROOPS + BigInt(fraction.padEnd(7, '0'))
}

/** Formats stroops as XLM, padding to at least `precision` decimals without rounding. */
export function xlm(stroops: string | bigint, precision = 2): string {
  const value = BigInt(stroops)
  const absolute = value < 0n ? -value : value
  const fraction = (absolute % STROOPS).toString().padStart(7, '0').replace(/0+$/, '')
  const decimals = fraction.padEnd(precision, '0')
  return (value < 0n ? '−' : '') + absolute / STROOPS + (decimals ? '.' + decimals : '')
}
