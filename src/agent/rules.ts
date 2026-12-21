import type { Slot } from '../tms/types.js';

export type Intent =
  | 'stop' // opt out: never message again
  | 'abuse' // close politely, no write-back
  | 'discount' // asks for discount/refund/freebie: never promise
  | 'off_topic' // steer back to the delivery
  | 'rto' // not ordered / does not want it
  | 'prepaid' // wants to pay online
  | 'address' // gives a corrected address (and/or pincode)
  | 'reattempt' // gives a day and/or slot
  | 'yes'
  | 'no'
  | 'unclear';

export interface Understanding {
  intent: Intent;
  dayOffset?: number;
  slot?: Slot;
  line1?: string;
  landmark?: string;
  /** Raw pincode as the customer wrote it (may be invalid, e.g. 5 digits). */
  pincode?: string;
  source: 'rules' | 'llm';
}

const has = (re: RegExp, s: string) => re.test(s);

const STOP = /^\s*(stop|unsubscribe|opt[\s-]?out)\b|\b(bhejna band|message(s)? (mat|band)|band karo|मैसेज बंद|बंद करो|भेजना बंद|நிறுத்து|அனுப்ப வேண்டாம்)|\bdon'?t (message|text) me\b/i;
const ABUSE = /\b(idiots?|useless|stupid|worst|go to hell|nonsense|shut up|pagal|bekaar|bekar|bakwas|dimaag mat|chutiya|kamine)\b|बेकार|पागल|बकवास|परेशान मत|பயனற்ற|தொல்லை|முட்டாள்/i;
const DISCOUNT = /\b(discount|refund|cashback|free delivery|% ?off|coupon|chhoot|chhut)\b|\d+\s*%|छूट|रिफंड|डिस्काउंट|தள்ளுபடி|பணத்தை திருப்பி/i;
const OFF_TOPIC = /\b(match|cricket|score|movie|weather|recommend|joke|news|phone batao)\b|मैच|क्रिकेट|மேட்ச்|கிரிக்கெட்/i;
const RTO = /\b(never ordered|not ordered|didn'?t order|did not order|don'?t want|do not want|no longer want|return it|send it back|order (hi )?nahi kiya|nahi chahiye|nahin chahiye|wapas le|cancel)\b|ऑर्डर नहीं किया|नहीं चाहिए|वापस ले|रद्द|ஆர்டர் செய்யவில்லை|வேண்டாம்|திருப்பி அனுப்பு|ரத்து/i;
const PREPAID = /\b(online|upi|prepaid|pay now|payment link|gpay|phonepe|paytm|card se|pay kar)\b|ऑनलाइन|भुगतान|ஆன்லைன|செலுத்த/i;
const NO_CASH = /\b(no cash|did not have cash|didn'?t have cash|cash nahi)\b|नकद नहीं|பணம் இல்லை/i;
const ADDRESS_HINT = /\b(address|house no|house number|ghar ka number|flat|plot|pincode|pin code|landmark)\b|पता|पिनकोड|முகவரி|பின்கோடு/i;
const YES = /^\s*(yes|yeah|yep|correct|right|ok|okay|sure|confirm(ed)?|haan|han|haa|ji|ji haan|sahi|theek|thik|हाँ|हां|जी|सही|ठीक|ஆம்|சரி|ஆமா)(?=$|[\s,.!?।])/i;
const NO = /^\s*(no|nope|wrong|not correct|nahi|nahin|galat|नहीं|गलत|இல்லை|தவறு)(?=$|[\s,.!?।])/i;

// Order matters: "parso" / "day after tomorrow" must be checked before "kal" / "tomorrow".
const DAY_WORDS: Array<[RegExp, number]> = [
  [/\bday after tomorrow\b|\bparso\b|\bparson\b|परसों|நாளை மறுநாள்/i, 2],
  [/\btomorrow\b|\bkal\b|कल|நாளை/i, 1],
  [/\btoday\b|\baaj\b|आज|இன்று/i, 0],
];
const SLOT_WORDS: Array<[RegExp, Slot]> = [
  [/\bmorning\b|\bsubah\b|\bsubha\b|सुबह|காலை/i, 'morning'],
  [/\bafternoon\b|\bdopahar\b|\bdopehar\b|\bnoon\b|दोपहर|மதியம்/i, 'afternoon'],
  [/\bevening\b|\bshaam\b|\bsham\b|\bnight\b|शाम|மாலை/i, 'evening'],
];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function findDayOffset(text: string, todayWeekday: number): number | undefined {
  for (const [re, offset] of DAY_WORDS) if (re.test(text)) return offset;
  const lower = text.toLowerCase();
  for (let i = 0; i < 7; i++) {
    if (new RegExp(`\\b${WEEKDAYS[i]}\\b`).test(lower)) return (i - todayWeekday + 7) % 7;
  }
  return undefined;
}

export function findSlot(text: string): Slot | undefined {
  for (const [re, slot] of SLOT_WORDS) if (re.test(text)) return slot;
  return undefined;
}

/** A pincode-looking number: 5-7 digits, optionally after "pin"/"pincode". */
export function findPincode(text: string): string | undefined {
  const labelled = text.match(/(?:pin\s*code|pincode|pin|पिनकोड|பின்கோடு)\s*[:\-]?\s*(\d{5,7})\b/i);
  if (labelled) return labelled[1];
  const all = text.match(/\b\d{5,7}\b/g);
  return all ? all[all.length - 1] : undefined;
}

export function isValidPincodeFormat(pin: string): boolean {
  return /^[1-9]\d{5}$/.test(pin);
}

const LEAD_INS = [
  /^the address is wrong\.?\s*(?:it is|it's)?\s*/i,
  /^address galat hai\.?\s*/i,
  /^ghar ka number missing tha\.?\s*/i,
  /^house no(?:\.|umber)? is missing\.?\s*(?:full address:)?\s*/i,
  /^पता गलत है[।.]?\s*/,
  /^முகவரி தவறு[.।]?\s*/,
  /^(?:it is|it's)\s*/i,
  /^(?:full address|new address|correct address|address)\s*:\s*/i,
];

/**
 * Splits a typed address like
 *   "Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038"
 * into line1 / landmark / pincode, locally (no LLM, so the address never leaves us).
 */
export function parseAddress(text: string): { line1?: string; landmark?: string; pincode?: string } {
  let body = text.trim();
  for (const re of LEAD_INS) body = body.replace(re, '');
  const pincode = findPincode(body);
  const parts = body
    .split(/[,،]/)
    .map((p) => p.trim().replace(/[.।]$/, '').trim())
    .filter(Boolean);
  const line1Parts: string[] = [];
  let landmark: string | undefined;
  for (const part of parts) {
    if (/^(?:pin\s*code|pincode|pin|पिनकोड|பின்கோடு)?\s*[:\-]?\s*\d{5,7}$/i.test(part)) continue;
    const lm =
      part.match(/^(?:near|opp(?:osite)?\.?|behind|landmark)\s*[:\-]?\s*(.+)$/i) ??
      part.match(/^(.+?)\s+(?:ke paas|ke pass|के पास|அருகில்|பக்கத்தில்)$/i);
    if (lm && !landmark) {
      landmark = lm[1].trim();
      continue;
    }
    line1Parts.push(part);
  }
  if (line1Parts.length) {
    // "Wrong flat number. It should be 4B" -> "4B"
    const first = line1Parts[0].split(/[.:।]\s+/).pop()!;
    line1Parts[0] = first.replace(/^(?:it should be|it is|it's|its|should be|new address is)\s+/i, '').trim();
  }
  const line1 = line1Parts.length ? line1Parts.join(', ') : undefined;
  return { line1, landmark, pincode };
}

/**
 * Fast, free, private intent detection for the phrasings we know.
 * Returns null when unsure; the caller then asks the LLM.
 */
export function understandByRules(text: string, ctx: { todayWeekday: number; awaitingConfirm: boolean; awaitingPincode: boolean }): Understanding | null {
  const t = text.trim();
  const base = { source: 'rules' as const };

  if (has(STOP, t)) return { ...base, intent: 'stop' };
  if (has(ABUSE, t)) return { ...base, intent: 'abuse' };
  if (has(DISCOUNT, t)) return { ...base, intent: 'discount' };
  if (has(RTO, t)) return { ...base, intent: 'rto' };
  if (has(PREPAID, t) || has(NO_CASH, t)) return { ...base, intent: 'prepaid' };

  const pincode = findPincode(t);
  if (has(ADDRESS_HINT, t) || (pincode && (t.match(/,/g) ?? []).length >= 2)) {
    const a = parseAddress(t);
    if (a.line1 || a.pincode) return { ...base, intent: 'address', ...a };
  }
  // A bare pincode correction: "Sorry, 411021 hai" / "மன்னிக்கவும், 641012"
  if (pincode && t.replace(/\d/g, '').trim().length < 30) return { ...base, intent: 'address', pincode };

  const dayOffset = findDayOffset(t, ctx.todayWeekday);
  const slot = findSlot(t);
  // "aaj" alone is too weak ("Aaj match kaun jeeta?"); need a slot or a clear future day.
  if (slot !== undefined || (dayOffset !== undefined && dayOffset > 0)) {
    if (!has(OFF_TOPIC, t)) return { ...base, intent: 'reattempt', dayOffset, slot };
  }

  if (has(OFF_TOPIC, t)) return { ...base, intent: 'off_topic' };
  if (has(YES, t)) return { ...base, intent: 'yes' };
  if (has(NO, t)) return { ...base, intent: 'no' };
  return null;
}
