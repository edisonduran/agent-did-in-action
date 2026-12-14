/** Keeps the head and the tail of a long identifier: `did:webvh:QmYw…:tesorero-7`. */
export function mid(text: string, head = 14, tail = 8): string {
  return text.length <= head + tail + 1 ? text : `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

/** `4800000.00` to `4,800,000.00` / `4.800.000,00`. */
export function money(amount: string, currency: string, lang: 'es' | 'en'): string {
  const n = Number(amount);
  const text = Number.isFinite(n)
    ? n.toLocaleString(lang === 'es' ? 'es-CO' : 'en-US', { minimumFractionDigits: 2 })
    : amount;
  return `${text} ${currency}`;
}

/** Unix seconds as an ISO instant, without milliseconds. */
export function isoSeconds(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().replace('.000Z', 'Z');
}

/** Lines of a string, hard-wrapped so that long tokens (base64, hex) stay readable. */
export function chunk(text: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}
