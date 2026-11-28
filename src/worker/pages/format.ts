const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number): string => String(n).padStart(2, '0');

/** `24 Nov 2026`, in UTC. Unparseable input is returned unchanged. */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${two(date.getUTCDate())} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** `28 Nov 2026, 06:10 UTC` */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${formatDate(iso)}, ${two(date.getUTCHours())}:${two(date.getUTCMinutes())} UTC`;
}

/** `02 Nov to 24 Nov 2026`; the first year is shown only when it differs. */
export function formatDateRange(min: string, max: string): string {
  const from = formatDate(min);
  const to = formatDate(max);
  return `${from.slice(-4) === to.slice(-4) ? from.slice(0, -5) : from} to ${to}`;
}

/** `a`, `a and b`, `a, b and c` */
export function listWords(words: string[]): string {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}
