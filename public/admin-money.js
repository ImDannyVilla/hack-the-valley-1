// Dollar text <-> integer cents for admin money fields. Amounts are stored and
// summed as whole cents so totals never pick up floating-point error. Shared by
// the sponsorship workspace, the sponsorship packet, and event budgets.
export function parseMoney(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw new Error('Enter a non-negative amount with at most two decimal places.');
  const [dollars, cents = ''] = raw.split('.');
  const result = Number(dollars) * 100 + Number(cents.padEnd(2, '0'));
  if (!Number.isSafeInteger(result)) throw new Error('This amount is too large.');
  return result;
}

export function formatMoney(cents) {
  if (cents == null) return '';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
}

export function moneyInput(cents) {
  return cents == null ? '' : (cents / 100).toFixed(2);
}
