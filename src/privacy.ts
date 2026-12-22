import { asciiDigits } from './agent/pii.js';
import type { Conversation, PendingAction } from './agent/conversation.js';
import { findPincode, parseAddress } from './agent/rules.js';

/**
 * Two layers of protection for what customers type:
 * 1. Secrets (card, CVV, OTP, PIN, password, Aadhaar, PAN, bank account) are cut out before the
 *    message is understood, stored or sent to the LLM. We never need them.
 * 2. Phone numbers, e-mails, UPI ids and street addresses are hidden when the ops console shows a chat.
 */
const HIDDEN = '[hidden]';

const luhn = (s: string) => {
  const d = s.replace(/\D/g, '');
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return sum % 10 === 0;
};

const LABELLED: RegExp[] = [
  /((?<![a-z])(?:cvv|cvc)(?![a-z])\D{0,10})\d{3,4}(?!\d)/gi,
  /((?<![a-z])otp(?![a-z])\D{0,15}|(?:one[- ]time password|ओटीपी|ஓடிபி)\D{0,15})\d{4,8}(?!\d)/gi,
  /((?<![a-z])(?:upi|atm|debit card|credit card|card)(?![a-z])[^,\d]{0,12}(?<![a-z])pin(?! ?code)(?![a-z])\D{0,8}|(?<![a-z])mpin(?![a-z])\D{0,8}|@[a-z]+ +pin\D{0,6})\d{4,6}(?!\d)/gi,
  /((?<![a-z])(?:password|passcode|pwd)(?![a-z]) ?(?:is|:|=|hai|-) ?)\S+/gi,
  /((?<![a-z])(?:account|a\/c|acct)(?![a-z])\D{0,16})\d{9,18}(?!\d)/gi,
  /((?:(?<![a-z])aa?dh?aa?r(?![a-z])|आधार|ஆதார்)\D{0,16})\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)/gi,
];

export function redactSecrets(input: string): { text: string; found: boolean } {
  let t = asciiDigits(input);
  const before = t;
  const aboutCard = /(?<![a-z])(card|visa|mastercard|rupay|debit|credit)(?![a-z])|कार्ड|கார்டு/i.test(t);
  // 16 digits in fours is a card whatever the checksum says; an unbroken run needs the checksum or the word "card".
  t = t.replace(/(?<![\w])\d{4}([ -])\d{4}\1\d{4}\1\d{1,7}(?!\d)/g, HIDDEN);
  t = t.replace(/(?<![\w])\d{13,19}(?![\w])/g, (m) => (aboutCard || luhn(m) ? HIDDEN : m));
  if (t !== before) t = t.replace(/(?<!\d)(0[1-9]|1[0-2]) ?\/ ?(\d{4}|\d{2})(?!\d)/g, HIDDEN);
  for (const re of LABELLED) t = t.replace(re, `$1${HIDDEN}`);
  t = t.replace(/(?<!\d)\d{4,8}(?=(?: is| hai)?(?: my| the| mera)? otp(?![a-z]))/gi, HIDDEN);
  t = t.replace(/(?<![\d-])[2-9]\d{3}([ -])\d{4}\1\d{4}(?![\d-]| \d)/g, HIDDEN); // Aadhaar, written in fours
  t = t.replace(/(?<![A-Za-z0-9])[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z](?![A-Za-z0-9])/g, HIDDEN); // PAN
  return t === before ? { text: input, found: false } : { text: t, found: true };
}

export function hideContacts(input: string): string {
  return asciiDigits(input)
    .replace(/[\w.+-]{1,64}@[\w-]{1,64}(\.[\w-]{1,32}){0,4}/g, '[email or UPI hidden]')
    .replace(/(?<![\w])(?:\+?91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?!\d)/g, (m) => `[phone ending ${m.slice(-2)}]`);
}

const ADDRESS_READ_BACK = /((?:new address|address confirm kar lein|नया पता पुष्टि करें|புதிய முகவரியை உறுதிப்படுத்துகிறேன்): )[\s\S]*(, (?:pincode|पिनकोड|பின்கோடு) \d{6})/;

/** Messages as the console may show them: no secrets, contacts or street addresses. */
export function messagesForDesk<T extends { role: string; text: string }>(messages: T[]): T[] {
  return messages.map((m, i) => {
    const safe = hideContacts(redactSecrets(m.text).text);
    if (m.role !== 'customer') return { ...m, text: safe.replace(ADDRESS_READ_BACK, '$1[address hidden]$2') };
    const next = messages[i + 1];
    const typedAddress =
      (next?.role === 'agent' && ADDRESS_READ_BACK.test(next.text)) || (safe.split(',').length > 2 && Boolean(parseAddress(safe).line1)) || (findPincode(safe) !== undefined && safe.split(/\s+/).length > 4);
    const pin = findPincode(safe);
    return { ...m, text: typedAddress ? `[address hidden${pin ? `, pincode ${pin}` : ''}]` : safe };
  });
}

export function actionForDesk(a: PendingAction | null): PendingAction | null {
  return a?.type === 'address' ? { type: 'address', address: { line1: '[address hidden]', city: a.address.city, pincode: a.address.pincode } } : a;
}

/** Timeline details without the saved address inside a failed write. */
export function detailForDesk(detail: Record<string, unknown>): Record<string, unknown> {
  const action = detail.action as Conversation['pending'] | string | undefined;
  return action && typeof action === 'object' ? { ...detail, action: action.type } : detail;
}
