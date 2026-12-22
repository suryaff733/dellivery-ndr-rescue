/**
 * PII masking for anything that leaves our server (LLM calls, logs).
 *
 * Every run of digits (phone numbers, house numbers, pincodes) and every
 * e-mail address is replaced by a placeholder such as [N1]. The LLM sees and
 * returns placeholders; we put the real values back locally with `unmask`.
 * The customer's name and stored address are never sent at all. Words the customer
 * types (a street name, say) are sent if the rules could not read the message.
 */
export interface Masked {
  text: string;
  tokens: Record<string, string>;
}

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const DIGITS = /(?:\+?\d[\d\s-]{0,14}\d|\d)/g;

/** Hindi (०-९) and Tamil (௦-௯) digits as 0-9, so a number is a number whatever script it is typed in. */
export function asciiDigits(s: string): string {
  return s.replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/[\u0BE6-\u0BEF]/g, (d) => String(d.charCodeAt(0) - 0xbe6));
}

export function maskPii(input: string): Masked {
  const tokens: Record<string, string> = {};
  let n = 0;
  let e = 0;
  const text = asciiDigits(input)
    .replace(EMAIL, (m) => {
      const t = `[E${++e}]`;
      tokens[t] = m;
      return t;
    })
    .replace(DIGITS, (m) => {
      const t = `[N${++n}]`;
      tokens[t] = m;
      return t;
    });
  return { text, tokens };
}

export function unmask(value: string | null | undefined, tokens: Record<string, string>): string | undefined {
  if (value == null) return undefined;
  return value.replace(/\[[EN]\d+\]/g, (t) => tokens[t] ?? t);
}

/** For logs: keep the shape, hide the value. */
export function redactForLog(input: string): string {
  return input.replace(EMAIL, '[email]').replace(/\d{4,}/g, (m) => `${'*'.repeat(m.length - 2)}${m.slice(-2)}`);
}
