import type { Slot } from '../tms/types.js';
import { findTopic, wantsAddressChange, type Topic } from './questions.js';

export type Intent =
  | 'stop' // opt out: never message again
  | 'abuse' // close politely, no write-back
  | 'discount' // asks for discount/refund/freebie: never promise
  | 'off_topic' // steer back to the delivery
  | 'rto' // not ordered / does not want it
  | 'prepaid' // wants to pay online
  | 'address' // gives a corrected address (and/or pincode)
  | 'reattempt' // gives a day and/or slot
  | 'question' // asks something about the order or about us: answer, then go on
  | 'yes'
  | 'no'
  | 'unclear';

export interface Understanding {
  intent: Intent;
  topic?: Topic; // for 'question'
  dayOffset?: number;
  slot?: Slot;
  line1?: string;
  landmark?: string;
  /** Raw pincode as the customer wrote it (may be invalid, e.g. 5 digits). */
  pincode?: string;
  source: 'rules' | 'llm';
}

const has = (re: RegExp, s: string) => re.test(s);

// Hindi and Tamil letters are not "word" characters in JS, so \b only guards the Roman words.
const STOP =
  /^\s*stop\b(?! by)|\b(unsubscribe|opt[\s-]?out)\b|\bstop\b.{0,12}\b(messag|msg|text|sms|contact|spam|notif)|\b(don'?t|do not|never) (message|msg|text|contact|whatsapp) me\b|\b(remove|delete|take) (my number|me)\b.{0,12}\b(from|off)\b|\b(bhejna band|band karo)\b|\b(message|msg|sms|whatsapp)s? (mat|na|band)\b|मैसेज (बंद|मत|ना|न )|(संदेश|मैसेज).{0,8}(मत|बंद)|बंद करो|भेजना बंद|நிறுத்து|(மெசேஜ்|மெஸேஜ்|செய்தி|குறுஞ்செய்தி).{0,12}(அனுப்பாத|வேண்டாம்)|அனுப்ப வேண்டாம்/i;
const ABUSE_STRONG =
  /\b(idiots?|morons?|fools|thieves|thief|scammers?|bastards?|bloody|go to hell|shut up|pagal|chor|gadh[ae]|ghatiya|nikamm[ae]|bakwas|dimaag mat|chutiya|kamin[ae]|harami)\b|पागल|बकवास|परेशान मत|निकम्म|चोर|गध[ेा]|घटिया|कमीन|பயனற்ற|தொல்லை|முட்டாள்|மடைய|திருட/i;
// Words people also use about a bad service while still wanting the parcel.
const ABUSE_MILD = /\b(useless|stupid|worst|nonsense|rubbish|pathetic|bekaar|bekar)\b|बेकार/i;
const DISCOUNT =
  /\b(discount|refund|cashback|money back|free delivery|coupon|chhoot|chhut|cheaper|sasta)\b|% ?(off|less|kam)\b|\b\d+ ?(rs|rupees|rupaye|rupay)? ?(off|less|kam)\b|\b(knock|reduce|lower|cut|less)\b.{0,20}\b(price|amount|rupees|rs|bill|rate)\b|\b(price|rate|paise|paisa|rupaye|amount)\b.{0,12}\bkam\b|\bkam\b.{0,8}\b(price|rate|paise|daam)\b|छूट|रिफंड|डिस्काउंट|(पैसे|दाम|कीमत|रेट).{0,6}कम|தள்ளுபடி|பணத்தை திருப்பி|விலை.{0,8}குறை/i;
const OFF_TOPIC =
  /\b(match|cricket|score|movie|film|song|weather|mausam|baarish|barish|recommend|joke|news|phone batao|which (phone|laptop|mobile|tv)|should i buy)\b|मैच|क्रिकेट|मौसम|बारिश|फ़?िल्म|மேட்ச்|கிரிக்கெட்|சினிமா|வானிலை|மழை/i;
const RTO =
  /\b(never ordered|not ordered|(didn'?t|did not|haven'?t|have not|never) (order|buy|bought|ordered|purchased?|placed?)|return it|send it back|take it back|order (hi )?nahi kiya|wap[ai]s (le|bhej|kar)|cancel)\b|\b(order|placed?|bought|mangwa\w*)\b.{0,25}\b(mistake|galti)\b|\b(mistake|galti)\b.{0,15}\b(order|placed)\b|ऑर्डर नहीं किया|नहीं मंगवाया|मंगवाया नहीं|वापस (ले|भेज|कर)|रद्द|ஆர்டர் செய்யவில்லை|வாங்கவில்லை|வாங்கியது இல்லை|திருப்பி அனுப்பு|திரும்ப எடு|ரத்து/i;
// "I don't want it" on its own means a return; with a day ("don't want it today, come Friday") it does not.
const NOT_WANTED =
  /\b(don'?t want|do not want|no longer (want|need)|not needed|don'?t need|no need (of|for) (it|this)|nah?ii?n? chah?iye|(zar[ou]*rat|jar[ou]*rat) nahi)\b|नहीं चाहिए|[जज़]\u093c?रूरत नहीं|வேண்டாம்|தேவையில்லை|தேவை இல்லை/i;
const PREPAID =
  /\b(online|upi|prepaid|pay now|payment link|g ?pay|google pay|phonepe|paytm|qr|scan|by card|card se|pay kar)\b|\blink\b.{0,25}\bpay\b|\bsend\b.{0,12}\blink\b|\blink (bhej|send)|ऑनलाइन|भुगतान|यूपीआई|जी ?पे|गूगल पे|क्यूआर|स्कैन|ஆன்லைன|செலுத்த|யுபிஐ|ஜி ?பே|கூகுள் பே|ஸ்கேன்/i;
const NO_CASH =
  /\b(no cash|(did not|didn'?t|don'?t|do not) have (the )?cash|cash\b.{0,15}\bnahi)\b|(नकद|कैश|पैसे).{0,16}नहीं|(பணம்|காசு) இல்ல/i;
const ADDRESS_HINT = /\b(address|house no|house number|ghar ka number|flat|plot|pincode|pin code|landmark)\b|पता|पिनकोड|முகவரி|பின்கோடு/i;
const YES = /^\s*(yes|yeah|yep|yup|correct|right|ok|okay|sure|done|perfect|fine|great|confirm(ed)?|haan|han|haa|hn|hmm?|ji|ji haan|sahi|theek|thik|bilkul|हाँ|हां|जी|सही|ठीक|बिल्कुल|ஆம்|சரி|ஆமா|ஆமாம்|ஓகே)(?=$|[\s,.!?।])/i;
const NO = /^\s*(no|nope|wrong|not correct|nahi|nahin|galat|नहीं|गलत|இல்லை|தவறு)(?=$|[\s,.!?।])/i;

/** True if the customer starts by agreeing ("yes, cancel it"), even when more words follow. */
export const startsWithYes = (text: string) => has(YES, text.normalize('NFC'));

const YES_AT_END =
  /(?<![\p{L}\p{M}\p{N}])(ok|okay|yes|sure|fine|perfect|correct|good|works|haan|han|theek|thik|sahi|chalega|हाँ|हां|ठीक|सही|चलेगा|சரி|ஓகே|ஆம்|ஆமா)( (hai|h|rahega|है|रहेगा|for me|with me|please|thanks|thank you))*[\s.!।]*$/iu;

/** True if the customer ends by agreeing ("around 6 pm ok"). A question ("6 pm ok?") or a refusal ("6 pm not ok") is not a yes. */
export const endsWithYes = (text: string) => {
  const t = text.normalize('NFC');
  return has(YES_AT_END, t) && !t.includes('?') && !has(NEGATED, t);
};

/**
 * Phrases that contain a trigger word but mean something else. Removed before intent matching:
 * "don't cancel", "I ordered it online", "I did not refuse", "already paid online".
 */
const MISLEADING =
  /\b(don'?t|do not|dont|never said to|not|mat|please no) (cancel|return)( it)?\b|\bcancel (mat|nahi|na)\b|\bmana nahi kiya\b|\b(order(ed)?|bought|purchased?|booked|shopping|mangwaya)\b( \w+){0,2} online\b|\bonline (order|shopping|store|mangwaya)\w*|\balready paid\b.{0,10}(online|upi)?|रद्द (मत|न |ना|नहीं)|ரத்து செய்ய(ாத|\s?வேண்டாம்)/gi;

// Order matters: "parso" / "day after tomorrow" must be checked before "kal" / "tomorrow".
const DAY_WORDS: Array<[RegExp, number]> = [
  [/\bnext week\b|\bagle hafte\b|अगले हफ़?्ते|அடுத்த வாரம்/i, 7],
  [/\bday after\b|\bparso\b|\bparson\b|परसों|நாளை மறுநாள்|நாளன்னைக்கு/i, 2],
  [/\b(tomorrow|tomorow|tommorow|tommorrow|tmrw|tmr|tmw|2moro|kal|kl)\b|कल|நாளை/i, 1],
  [/\b(today|tonight|aaj)\b|आज|இன்று|இன்னைக்கு/i, 0],
];
const SLOT_WORDS: Array<[RegExp, Slot]> = [
  [/\bmorning\b|\bmrng\b|\bsubah\b|\bsubha\b|\bbefore (noon|lunch)\b|सुबह|காலை/i, 'morning'],
  [/\bafternoon\b|\bdopahar\b|\bdopehar\b|\bnoon\b|\b(after|post) lunch\b|\blunch (ke )?ba+d\b|दोपहर|மதியம்/i, 'afternoon'],
  [/\bevening\b|\bevng?\b|\beve\b|\bshaam\b|\bsham\b|\bnight\b|\btonight\b|\bafter (office|work)\b|\boffice ke ba+d\b|शाम|रात|மாலை|சாயங்காலம்/i, 'evening'],
];
/** Sunday first, as in Date.getUTCDay(). */
const WEEKDAYS: RegExp[] = [
  /\bsun(day)?\b|\bravivar\b|\bitwar\b|रविवार|इतवार|ஞாயிறு/i,
  /\bmon(day)?\b|\bsomvar\b|सोमवार|திங்கள்|திங்கட்/i,
  /\btues?(day)?\b|\bmangalvar\b|\bmangalwar\b|मंगलवार|செவ்வாய்/i,
  /\bwed(nesday|s)?\b|\bbudhvar\b|\bbudhwar\b|बुधवार|புதன்/i,
  /\bthu(rs?(day)?)?\b|\b(guru|veer|brihaspati)[vw]ar\b|गुरुवार|वीरवार|வியாழ/i,
  /\bfri(day)?\b|\bshukra?[vw]ar\b|शुक्रवार|வெள்ளி/i,
  /\bsat(urday)?\b|\bshani[vw]ar\b|शनिवार|சனி/i,
];
const NEGATED = /\b(not|no|nahi|nahin|nai|can'?t|cannot|won'?t|don'?t|isn'?t|mat|except)\b|नहीं|मत|வேண்டாம்|முடியாது|இல்லை/i;
const PAST = /\b(yesterday|last|was|were|came|tha|thi|the|aaye|aaya|gaya)\b|था|थी|आए थे|வந்தீங்க|வந்தார்/i;
/** "the" is also English, so it only counts as Hindi past tense at the end of a clause or before "par/lekin". */
const isPast = (c: string) => has(PAST, c.replace(/\bthe\b(?!\s*(par|lekin|aur)?\s*$)/gi, ''));

/** Splits on punctuation and joining words, so "not tomorrow, day after" is judged piece by piece. */
const clauses = (text: string) =>
  text
    // "kal nahi parso", "நாளைக்கு வேண்டாம் ...": the refusal ends the clause even without a comma
    .replace(/(\b(?:kal|parso|aaj|tomorrow|today)\b(?: \w+)?? nahi)\s+(?=(?:kal|parso|aaj)\b)/gi, '$1, ')
    .split(/[.,!?।;\n]+|\b(?:but|par|lekin|then|instead|because|kyunki)\b|लेकिन|\bபर\b|ஆனால்/i)
    .filter((c) => c.trim());

function dayIn(clause: string, todayWeekday: number, today?: string): number | undefined {
  const inDays = clause.match(/\b([1-9]|two|three|do|teen) (?:days?|din)\b/i);
  if (inDays && /\b(in|after|later|baad|bad)\b/i.test(clause)) return { two: 2, do: 2, three: 3, teen: 3 }[inDays[1].toLowerCase()] ?? Number(inDays[1]);
  for (const [re, offset] of DAY_WORDS) if (has(re, clause)) return offset;
  const date = clause.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s+)?(?:dec|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|tarikh|तारीख|தேதி)|\b(\d{1,2})(?:st|nd|rd|th)\b/i);
  if (date && today) {
    const day = Number(date[1] ?? date[2]);
    // The next time this day of the month comes round. Anything past the window is refused later.
    for (let i = 0; i <= 31; i++) if (new Date(Date.parse(`${today}T00:00:00Z`) + i * 86_400_000).getUTCDate() === day) return i;
  }
  for (let i = 0; i < 7; i++) if (has(WEEKDAYS[i], clause)) return (i - todayWeekday + 7) % 7;
  return undefined;
}

function slotIn(clause: string): Slot | undefined {
  for (const [re, slot] of SLOT_WORDS) if (has(re, clause)) return slot;
  // "6pm", "10:30 am", "11 baje", "after 5". Without am/pm: 8-11 is morning, 12-3 afternoon, 4-7 evening.
  const t =
    clause.match(/\b(\d{1,2})(?:[:.]\d{2})?\s*(am|pm|a\.m|p\.m|baje|bje|o'?clock|बजे|மணி)/i) ??
    clause.match(/\b(?:after|by|around|before|at|till|until)\s+(\d{1,2})(?:[:.]\d{2})?\b(?!\s*(?:days?|din|min|hours?|hrs?|weeks?|st|nd|rd|th))/i);
  if (!t) return undefined;
  let h = Number(t[1]);
  const half = (t[2] ?? '').toLowerCase();
  if (h < 1 || h > 23) return undefined;
  if (half.startsWith('p') && h < 12) h += 12;
  else if (!half.startsWith('a') && h < 8) h += 12;
  return h < 12 ? 'morning' : h < 16 ? 'afternoon' : 'evening';
}

/** The day the customer wants: skips days they rule out ("not tomorrow") or that are in the past ("kal aaye the"). */
export function findDayOffset(text: string, todayWeekday: number, today?: string): number | undefined {
  let found: number | undefined;
  for (const c of clauses(text)) {
    const d = dayIn(c, todayWeekday, today);
    if (d !== undefined && !has(NEGATED, c) && !isPast(c)) found = d;
  }
  return found;
}

export function findSlot(text: string): Slot | undefined {
  let found: Slot | undefined;
  for (const c of clauses(text)) {
    const s = slotIn(c);
    if (s && !has(NEGATED, c) && !isPast(c)) found = s;
  }
  return found;
}

/** A pincode-looking number: 5-7 digits, optionally after "pin"/"pincode". */
export function findPincode(text: string): string | undefined {
  const labelled = text.match(/(?:pin\s*code|pincode|pin|पिनकोड|பின்கோடு)\s*[:\-]?\s*(\d{5,7})\b/i);
  if (labelled) return labelled[1];
  const all = text.match(/\b\d{5,7}\b/g);
  if (all) return all[all.length - 1];
  // A 4-digit number alone at the end of a full address is a mistyped pincode.
  return text.match(/,[^,]*,\s*(\d{4})\s*$/)?.[1];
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
  for (const raw of parts) {
    if (/^(?:pin\s*code|pincode|pin|पिनकोड|பின்கோடு)?\s*[:\-]?\s*\d{5,7}$/i.test(raw) || raw === pincode) continue;
    // The TMS has no field for a second phone number, and an address is no place for it.
    if (/^\D{0,24}(?:\+?91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}\D{0,3}$/.test(raw)) continue;
    // Chat around the address: "pincode galat tha", "sahi wala 400053 hai aur ghar Flat 4"
    let part = raw;
    if (/\b(galat|sahi|wrong|correct|hai|tha|please|pls|mera|naya|my)\b/i.test(raw) && !/[.:।]\s/.test(raw)) {
      const house = raw.match(/\b(?:flat|house|h\.? ?no|plot|makaan|makan|door)\b.*$/i);
      if (house) part = house[0];
      else if (/\b(pin|pin ?code|address)\b/i.test(raw)) continue;
    }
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
    line1Parts[0] = first.replace(/^(?:ghar|makaan|flat|house) ka (?:number|no\.?)\s+(\S+)(?:\s+hai)?$/i, '$1').replace(/^(?:it should be|it is|it's|its|should be|new address is)\s+/i, '').trim();
  }
  const line1 = line1Parts.length ? line1Parts.join(', ') : undefined;
  return { line1, landmark, pincode };
}

const PICTURES = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D\s]+/u;
/** A thumbs up is a yes. Otherwise drops emoji at the start, which would hide a "yes" behind them. */
export function readEmoji(text: string): string {
  const rest = text.replace(new RegExp(`^${PICTURES.source}`, 'u'), '');
  if (rest) return rest;
  if (/[👍👌✅🆗]/u.test(text)) return 'yes';
  if (/[👎❌]/u.test(text)) return 'no';
  return text.includes('🙏') ? 'thanks' : text;
}

/**
 * Fast, free, private intent detection for the phrasings we know.
 * Returns null when unsure; the caller then asks the LLM.
 */
export function understandByRules(text: string, ctx: { todayWeekday: number; today?: string; awaitingConfirm: boolean; awaitingPincode: boolean }): Understanding | null {
  const t = text.normalize('NFC').trim();
  const base = { source: 'rules' as const };

  if (has(STOP, t)) return { ...base, intent: 'stop' };

  // Addresses come before the word lists: "Useless Traders Lane" or "Cricket Colony" is not abuse or small talk.
  const pincode = findPincode(t);
  const looksLikeAddress = pincode !== undefined && (t.match(/,/g) ?? []).length >= 2;
  if (looksLikeAddress) {
    const a = parseAddress(t);
    if (a.line1) return { ...base, intent: 'address', ...a };
  }

  const dayOffset = findDayOffset(t, ctx.todayWeekday, ctx.today);
  const slot = findSlot(t);
  const wantsDelivery = dayOffset !== undefined && slot !== undefined;

  if (has(ABUSE_STRONG, t) || (has(ABUSE_MILD, t) && !wantsDelivery)) return { ...base, intent: 'abuse' };
  if (has(DISCOUNT, t)) return { ...base, intent: 'discount' };

  const topic = has(OFF_TOPIC, t) ? undefined : findTopic(t);
  // "Good morning" is not a delivery slot.
  if (topic === 'greeting' || topic === 'thanks') return { ...base, intent: 'question', topic };

  const c = t.replace(MISLEADING, ' ');
  // "Not tomorrow" refuses the day, not the order.
  const dayRefused = clauses(t).some((x) => has(NEGATED, x) && dayIn(x, ctx.todayWeekday, ctx.today) !== undefined);
  if (has(RTO, c) || (has(NOT_WANTED, c) && !(dayRefused && dayOffset !== undefined) && !wantsDelivery)) return { ...base, intent: 'rto' };
  if (has(PREPAID, c) || (has(NO_CASH, c) && !wantsDelivery)) return { ...base, intent: 'prepaid' };

  // A day or time in the message is an answer, even inside a question ("can you come tomorrow evening?").
  if (dayOffset === undefined && slot === undefined && !dayRefused) {
    if (wantsAddressChange(t)) return { ...base, intent: 'address' };
    if (topic) return { ...base, intent: 'question', topic };
  }

  if (has(ADDRESS_HINT, t)) {
    const a = parseAddress(t);
    if (a.line1 || a.pincode) return { ...base, intent: 'address', ...a };
  }
  // A bare pincode correction: "Sorry, 411021 hai" / "மன்னிக்கவும், 641012"
  if (pincode && t.replace(/\d/g, '').trim().length < 30 && !has(OFF_TOPIC, t)) return { ...base, intent: 'address', pincode };

  // "aaj" alone is too weak ("Aaj match kaun jeeta?"); need a slot or a clear future day.
  if ((slot !== undefined || (dayOffset !== undefined && dayOffset > 0)) && !has(OFF_TOPIC, t)) {
    return { ...base, intent: 'reattempt', dayOffset, slot };
  }

  if (has(OFF_TOPIC, t)) return { ...base, intent: 'off_topic' };
  if (has(YES, t)) return { ...base, intent: 'yes' };
  if (has(NO, t)) return { ...base, intent: 'no' };
  return null;
}
