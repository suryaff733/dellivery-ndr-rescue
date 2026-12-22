import type { Slot } from '../tms/types.js';
import { courierNote, isLocation, isSameAddress, wantsLanguage } from './extras.js';
import type { Lang } from './lang.js';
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
  soonest?: boolean; // any time will do: take the first free day and time
  dayRefused?: boolean; // "not tomorrow": forget the day we had
  language?: Lang; // asked for this language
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
  /\b(discount|refund|cashback|money back|free delivery|coupon|chhoot|chhut|cheaper|sasta|mehnga|too (expensive|costly))\b|\b(price|cost|rate|amount)\b.{0,12}\b(high|zyada|jyada)\b|% ?(off|less|kam)\b|\b\d+ ?(rs|rupees|rupaye|rupay)? ?(off|less|kam)\b|\b(knock|reduce|lower|cut|less)\b.{0,20}\b(price|amount|rupees|rs|bill|rate)\b|\b(price|rate|paise|paisa|rupaye|amount)\b.{0,12}\bkam\b|\bkam\b.{0,8}\b(price|rate|paise|daam)\b|छूट|रिफंड|डिस्काउंट|(पैसे|दाम|कीमत|रेट).{0,6}कम|தள்ளுபடி|பணத்தை திருப்பி|விலை.{0,8}குறை/i;
const OFF_TOPIC =
  /\b(match|cricket|score|movie|film|song|weather|mausam|baarish|barish|recommend|joke|news|phone batao|which (phone|laptop|mobile|tv)|should i buy)\b|मैच|क्रिकेट|मौसम|बारिश|फ़?िल्म|மேட்ச்|கிரிக்கெட்|சினிமா|வானிலை|மழை/i;
const RTO =
  /\b(never ordered|not ordered|(didn'?t|did not|haven'?t|have not|never) (order|buy|bought|ordered|purchased?|placed?)|return it|send it back|take it back|order (hi )?nahi kiya|wap[ai]s (le|bhej|kar)|cancel)\b|\b(order|placed?|bought|mangwa\w*)\b.{0,25}\b(mistake|galti)\b|\b(mistake|galti)\b.{0,15}\b(order|placed)\b|ऑर्डर नहीं किया|नहीं मंगवाया|मंगवाया नहीं|वापस (ले|भेज|कर)|रद्द|ஆர்டர் செய்யவில்லை|வாங்கவில்லை|வாங்கியது இல்லை|திருப்பி அனுப்பு|திரும்ப எடு|ரத்து/i;
// "I don't want it" on its own means a return; with a day ("don't want it today, come Friday") it does not.
const NOT_WANTED =
  /\b(don'?t want|do not want|no longer (want|need)|not needed|don'?t need|no need (of|for) (it|this)|nah?ii?n? chah?iye|(zar[ou]*rat|jar[ou]*rat) nahi|venda+m)\b|नहीं चाहिए|[जज़]\u093c?रूरत नहीं|வேண்டாம்|தேவையில்லை|தேவை இல்லை/i;
const PREPAID =
  /\b(online|upi|prepaid|pay now|payment link|g ?pay|google pay|phonepe|paytm|qr|scan|by card|card se|pay kar)\b|\blink\b.{0,25}\bpay\b|\bsend\b.{0,12}\blink\b|\blink (bhej|send)|ऑनलाइन|भुगतान|यूपीआई|जी ?पे|गूगल पे|क्यूआर|स्कैन|ஆன்லைன|செலுத்த|யுபிஐ|ஜி ?பே|கூகுள் பே|ஸ்கேன்/i;
const NO_CASH =
  /\b(no cash|(did not|didn'?t|don'?t|do not) have (the )?cash|cash\b.{0,15}\bnahi)\b|(नकद|कैश|पैसे).{0,16}नहीं|(பணம்|காசு) இல்ல/i;
const ADDRESS_HINT = /\b(address|house no|house number|ghar ka number|flat|plot|pincode|pin code|landmark)\b|पता|पिनकोड|முகவரி|பின்கோடு/i;
const YES = /^\s*(ye+s+|yeah|yea|yep|yup|correct|right|ok+|okay|okey|okie|sure|done|perfect|fine|great|confirm(ed)?|haan|han|haa|hn|hmm?|ha+n ?ji|ji|ji haan|sahi|theek|thik|bilkul|हाँ|हां|जी|सही|ठीक|बिल्कुल|ஆம்|சரி|ஆமா|ஆமாம்|ஓகே)(?=$|[\s,.!?।])/i;
const NO = /^\s*(no|nope|wrong|not correct|nahi|nahin|galat|नहीं|गलत|இல்லை|தவறு)(?=$|[\s,.!?।])/i;

// Too short to trust with more words after them ("K Block, Sector 5").
const YES_ALONE = /^\s*(y|k+|ya|ha|go ahead|please do|that works|works( for me)?|good|book it|kar ?do|chalega|np|no (problem|issues?)|aama+m?|sari|seri|चलेगा|कर दो)[\s.!।]*$/i;
const NO_ALONE = /^\s*(n|nah|na|illa|illai|incorrect|not (ok|okay|right|sure))[\s.!।]*$/i;
/** "Hmm" and "yes no" don't confirm a booking. "Yes, no problem" does. */
const HESITANT = /^\s*(hm+|h+m+)[\s.!?…]*$/i;
const TAKES_BACK = /\b(no|nahi|nahin|not|but|wait|lekin|change)\b|नहीं|लेकिन|रुको|இல்லை|ஆனால்/i;
const FINE = /\bno (problem|issues?|worries)\b|\bwhy not\b|\bkoi (dikkat|problem|baat|issue) nahi\b|कोई (दिक्कत|बात|समस्या) नहीं/gi;
const unsure = (t: string) => has(HESITANT, t) || (has(TAKES_BACK, t.replace(FINE, ' ')) && !courierNote(t));

const PINCODE_TALK = /\b(change|update|correct|correction|pin|code|pincode|to|is|the|my|it|its|should|be|sorry|new|wrong|not|hai|galat|sahi|please|pls|kar|do|karo|karein|ka|ko)\b|पिनकोड|பின்கோடு/gi;

/** Still wants it: "cash is ready", "I did not refuse". */
const STILL_WANTS = /\bcash (is |abhi )?(ready|available|arranged)\b|\b(cash|paise) (hai|hain)\b|\b(didn'?t|did not|never) refuse\b|\bmana nahi kiya\b|\b(cash only|only cash)\b|^\W*(please |just |ok |yes )*(re-? ?)?(deliver|send|bring) (it|again|my order|the order)?( again)?( please)?\W*$|\b(come|deliver|send) (it )?again\b|^\W*(dobara |phir se |please )*(bhej|bhejo|bhejdo|bhej do|la do|le aao)( please)?\W*$|^\W*(फिर से|दोबारा)? ?(भेजो|भेज दो|भेजें)\W*$|^\W*(மீண்டும்|திரும்ப)? ?(அனுப்பு|அனுப்புங்க|அனுப்புங்கள்)\W*$|\b(still|do) want (it|this|the|my)\b|\bi want (it|this|(the|my) (order|parcel))\b|नकद (है|तैयार)|मना नहीं किया|பணம் (இருக்கு|தயார்)/i;
export const stillWants = (text: string) => has(STILL_WANTS, text.normalize('NFC')) && !text.includes('?') && !has(NO_CASH, text);
// Any time will do, or as early as possible.
const SOONEST = /\b(any ?time|whenever|any slot|(all|whole|full) day|kabhi bhi|kisi bhi (time|waqt|samay)|din bhar|a\.?s\.?a\.?p|as (soon|early) as possible|earliest|immediately|urgent(ly)?|right now|turant|jaldi)\b|^\s*(now|abhi)[\s.!]*$|कभी भी|किसी भी (समय|टाइम|वक़?्त)|जल्दी|तुरंत|எப்போது வேண்டுமானாலும்|எப்ப வேணும்னாலும்|உடனே|சீக்கிரம்/i;

/** True if the customer starts by agreeing ("yes, cancel it"), even when more words follow. */
export const startsWithYes = (text: string) => {
  const t = text.normalize('NFC');
  return has(YES, t) && !unsure(t);
};
/** "No evening": refuses what we offered, without a comma before a new offer. */
export const startsWithNo = (text: string) => /^\s*\S+\s+\S/.test(text) && has(NO, text.normalize('NFC')) && !/^\s*\S+[,.]/.test(text);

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
  /\b(don'?t|do not|dont|never said to|not|mat|please no) (cancel|return)( it)?\b|\bcancel (mat|nahi|na)\b|\bmana nahi kiya\b|\b(order(ed)?|bought|purchased?|booked|shopping|mangwaya)\b( \w+){0,2} online\b|\bonline (order|shopping|store|mangwaya)\w*|\balready paid\b.{0,10}(online|upi)?|\b(no|not|without|(don'?t|do not) (have|want|use)) (online|upi|g ?pay|google pay|paytm|phonepe|card)( payment)?\b|\b(online|upi) (nahi|nahin)\b|रद्द (मत|न |ना|नहीं)|ரத்து செய்ய(ாத|\s?வேண்டாம்)/gi;

// Order matters: "parso" / "day after tomorrow" must be checked before "kal" / "tomorrow".
const DAY_WORDS: Array<[RegExp, number]> = [
  [/\bnext month\b|\bagle mahine\b|अगले महीने|அடுத்த மாதம்/i, 30],
  [/\bnext week\b|\bagle hafte\b|अगले हफ़?्ते|அடுத்த வாரம்/i, 7],
  [/\bday after\b|\bparso\b|\bparson\b|परसों|நாளை மறுநாள்|நாளன்னைக்கு/i, 2],
  [/\b(tomorrow|tomorow|tommorow|tommorrow|tmrw|tmr|tmw|2moro|kal|kl)\b|कल|நாளை/i, 1],
  [/\bnalai(kk?u)?\b|\bnaalai(kk?u)?\b/i, 1],
  [/\b(today|tonight|aaj)\b|आज|இன்று|இன்னைக்கு/i, 0],
];
const SLOT_WORDS: Array<[RegExp, Slot]> = [
  [/\bmorn?in?g?s?\b|\bmrng\b|\bsubah\b|\bsubha\b|\bbefore (noon|lunch)\b|सुबह|காலை/i, 'morning'],
  [/\bafter ?noo?n\b|\bdopahar\b|\bdopehar\b|\bnoon\b|\b(after|post) lunch\b|\blunch (ke )?ba+d\b|दोपहर|மதியம்/i, 'afternoon'],
  [/\beven+i?n+g?s?\b|\bevng?\b|\beve\b|\bshaam\b|\bsham\b|\bnight\b|\btonight\b|\bafter (office|work)\b|\boffice ke ba+d\b|\bsaa?yanga+lam\b|\bmaalai\b|शाम|रात|மாலை|சாயங்காலம்/i, 'evening'],
];
/** Sunday first, as in Date.getUTCDay(). */
const WEEKDAYS: RegExp[] = [
  /\bsun(day)?\b|\bravivar\b|\bitwar\b|रविवार|इतवार|ஞாயிறு/i,
  /\bmon(day)?\b|\bsomvar\b|सोमवार|திங்கள்|திங்கட்/i,
  /\btues?(day)?\b|\bmangalvar\b|\bmangalwar\b|मंगलवार|செவ்வாய்/i,
  /\bwed(nesday|s)?\b|\bbudhvar\b|\bbudhwar\b|बुधवार|புதன்/i,
  /\bthu(rs?(day)?)?\b|\b(guru|veer|brihaspati)[vw]ar\b|गुरुवार|वीरवार|வியாழ/i,
  /\bfri(day)?\b|\bshukra?[vw]ar\b|शुक्रवार|வெள்ளி/i,
  /\bsat(urday)?\b|\bweekend\b|\bshani[vw]ar\b|शनिवार|சனி/i,
];
const NEGATED = /\b(not|no|nahi|nahin|nai|can'?t|cannot|won'?t|don'?t|isn'?t|mat|except|busy|travell?ing|away|out of (town|station))\b|नहीं|मत|வேண்டாம்|முடியாது|இல்லை/i;
const PAST = /\b(yesterday|last|was|were|came|tha|thi|the|aaye|aaya|gaya)\b|था|थी|आए थे|வந்தீங்க|வந்தார்/i;
/** "the" is also English, so it only counts as Hindi past tense at the end of a clause or before "par/lekin". */
const isPast = (c: string) => has(PAST, c.replace(/\bthe\b(?!\s*(par|lekin|aur)?\s*$)/gi, ''));

/** Splits on punctuation and joining words, so "not tomorrow, day after" is judged piece by piece. */
const clauses = (text: string) =>
  text
    // "kal nahi parso", "நாளைக்கு வேண்டாம் ...": the refusal ends the clause even without a comma
    .replace(/(\b(?:kal|parso|aaj|tomorrow|today)\b(?: \w+)?? nahi)\s+(?=(?:kal|parso|aaj)\b)/gi, '$1, ')
    // "not friday thursday"
    .replace(/(\bnot (?:sun|mon|tue|wed|thu|fri|sat)[a-z]*)\s+(?=(?:sun|mon|tue|wed|thu|fri|sat))/gi, '$1, ')
    // "busy today come tomorrow"
    .replace(/\b(today|tomorrow|aaj)\s+(?=(?:come|deliver|send|bring)\b)/gi, '$1, ')
    .split(/[.,!?।;\n]+|\b(?:but|par|lekin|then|instead|because|kyunki)\b|लेकिन|\bபर\b|ஆனால்/i)
    .filter((c) => c.trim());

function dayIn(whole: string, todayWeekday: number, today?: string): number | undefined {
  // "Saturday or Sunday": take the first one they offer.
  for (const part of whole.split(/\b(?:or|ya)\b|(?<=\s)या(?=\s)|அல்லது/i)) {
    const d = oneDay(part, todayWeekday, today);
    if (d !== undefined) return d;
  }
  return undefined;
}

function oneDay(clause: string, todayWeekday: number, today?: string): number | undefined {
  const inDays = clause.match(/\b([1-9]\d?|two|three|do|teen) (?:days?|din)\b/i);
  if (inDays && /\b(in|after|later|baad|bad)\b/i.test(clause)) return { two: 2, do: 2, three: 3, teen: 3 }[inDays[1].toLowerCase()] ?? Number(inDays[1]);
  for (const [re, offset] of DAY_WORDS) if (has(re, clause)) return offset;
  const date = clause.replace(/\b(christmas|x-?mas)\b/i, '25 dec').match(/\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s+)?(?:dec|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|tarikh|तारीख|தேதி)|\b(\d{1,2})(?:st|nd|rd|th)\b(?!\s*(?:floor|cross|main|street|block|phase|stage|road|lane|avenue|sector))|\bon (3[01]|[12]?\d)\b(?!\s*(?:am|pm|baje|[:.]))/i);
  if (date && today) {
    const day = Number(date[1] ?? date[2] ?? date[3]);
    // The next time this day of the month comes round. Anything past the window is refused later.
    for (let i = 0; i <= 31; i++) if (new Date(Date.parse(`${today}T00:00:00Z`) + i * 86_400_000).getUTCDate() === day) return i;
  }
  // "23/12", "23-12-2026"
  const numeric = clause.match(/(?<![\d/-])(\d{1,2})(?:\/(\d{1,2})(?:\/\d{2,4})?|-(\d{1,2})-\d{2,4})(?![\d/-])/);
  if (numeric && today) {
    for (let i = 0; i <= 31; i++) {
      const d = new Date(Date.parse(`${today}T00:00:00Z`) + i * 86_400_000);
      if (d.getUTCDate() === Number(numeric[1]) && d.getUTCMonth() + 1 === Number(numeric[2] ?? numeric[3])) return i;
    }
  }
  for (let i = 0; i < 7; i++) if (has(WEEKDAYS[i], clause)) return (i - todayWeekday + 7) % 7;
  return undefined;
}

function slotIn(clause: string): Slot | undefined {
  for (const [re, slot] of SLOT_WORDS) if (has(re, clause)) return slot;
  // "6pm", "10:30 am", "11 baje", "after 5". Without am/pm: 8-11 is morning, 12-3 afternoon, 4-7 evening.
  const t =
    clause.match(/\b(\d{1,2})(?:[:.]\d{2})?\s*(am|pm|a\.m|p\.m|baje|bje|o'?clock|बजे|மணி)/i) ??
    clause.match(/\b(?:after|by|around|before|at|till|until|between|from)\s+(\d{1,2})(?:[:.]\d{2})?\b(?!\s*(?:days?|din|min|hours?|hrs?|weeks?|st|nd|rd|th))/i);
  // "tomorrow 11:30", "tomorrow 2-4"
  const bare = t ?? clause.match(/\b(\d{1,2}):\d{2}\b/) ?? (oneDay(clause, 0) !== undefined && !/\b(flat|house|plot)\b/i.test(clause) ? clause.match(/\b(\d{1,2})\s?(?:-|to)\s?\d{1,2}\b(?!\s*(?:days?|din))/i) : null);
  if (!bare) return undefined;
  let h = Number(bare[1]);
  const half = (bare[2] ?? '').toLowerCase();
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

/** "411 045" at the end of an address is one pincode. */
const joinPincode = (text: string) => text.replace(/(?<![\d-])([1-9]\d{2}) (\d{3})(?=\s*[.।]?\s*$)/, '$1$2');

/** A pincode-looking number: 5-7 digits, optionally after "pin"/"pincode". */
export function findPincode(text: string): string | undefined {
  const labelled = text.match(/(?:pin\s*code|pincode|pin|पिनकोड|பின்கோடு)\s*[:\-]?\s*(\d{5,7})\b/i);
  if (labelled) return labelled[1];
  const all = text.match(/\b\d{5,7}\b/g);
  if (all) return all[all.length - 1];
  // A number of 4, 8 or 9 digits alone at the end of a full address is a mistyped pincode.
  return text.match(/,[^,]*,\s*(\d{4}|\d{8,9})\s*$/)?.[1];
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
  let body = joinPincode(text.trim());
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
    if (pincode) part = part.replace(new RegExp(`(?:\\bpin ?code\\b|\\bpin\\b)?\\s*[:-]?\\s*\\b${pincode}\\b\\s*`, 'i'), ' ').trim();
    if (!part) continue;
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
export function understandByRules(text: string, ctx: { todayWeekday: number; today?: string; awaitingConfirm: boolean; awaitingPincode: boolean; awaitingDay?: boolean; awaitingAddress?: boolean }): Understanding | null {
  const raw = text.normalize('NFC').trim();
  const t = ctx.awaitingAddress || has(ADDRESS_HINT, raw) ? joinPincode(raw) : raw;
  const base = { source: 'rules' as const };

  if (has(STOP, t)) return { ...base, intent: 'stop' };
  if (isLocation(t)) return { ...base, intent: 'question', topic: 'location' };
  const language = wantsLanguage(t);
  if (language) return { ...base, intent: 'question', topic: 'language', language };

  // Addresses come before the word lists: "Useless Traders Lane" or "Cricket Colony" is not abuse or small talk.
  const pincode = findPincode(t);
  // We asked for the address and got one without a pincode: keep it and ask only for the pincode.
  const noPincode = ctx.awaitingAddress === true && pincode === undefined && /\d/.test(t) && (t.match(/,/g) ?? []).length >= 2 && findDayOffset(t, ctx.todayWeekday, ctx.today) === undefined;
  const looksLikeAddress = noPincode || pincode !== undefined && ((t.match(/,/g) ?? []).length >= 2 || (ctx.awaitingAddress === true && t.split(/\s+/).length >= 5));
  if (looksLikeAddress) {
    const a = parseAddress(t);
    if (a.line1) return { ...base, intent: 'address', ...a };
  }

  // "No morning", "nahi parso" after our read-back: the no is for our offer, the rest is the new one.
  const correction = ctx.awaitingConfirm ? t.replace(NO, '') : t;
  const dayOffset = findDayOffset(correction, ctx.todayWeekday, ctx.today);
  const slot = findSlot(correction);
  const wantsDelivery = dayOffset !== undefined && slot !== undefined;

  if (has(ABUSE_STRONG, t) || (has(ABUSE_MILD, t) && !wantsDelivery)) return { ...base, intent: 'abuse' };
  if (has(DISCOUNT, t)) return { ...base, intent: 'discount' };

  const topic = has(OFF_TOPIC, t) ? undefined : findTopic(t);
  // "Good morning" is not a delivery slot.
  if (topic === 'greeting' || topic === 'thanks') return { ...base, intent: 'question', topic };

  const c = t.replace(MISLEADING, ' ');
  // "Not tomorrow" refuses the day, not the order.
  const dayRefused = clauses(correction).some((x) => has(NEGATED, x) && dayIn(x, ctx.todayWeekday, ctx.today) !== undefined);
  if (has(RTO, c) || (has(NOT_WANTED, c) && !dayRefused && !wantsDelivery)) return { ...base, intent: 'rto' };
  if (has(PREPAID, c) || (has(NO_CASH, c) && !wantsDelivery)) return { ...base, intent: 'prepaid' };

  // A day or time in the message is an answer, even inside a question ("can you come tomorrow evening?").
  if (dayOffset === undefined && slot === undefined && !dayRefused) {
    if (wantsAddressChange(t)) return { ...base, intent: 'address' };
    if (isSameAddress(t)) return { ...base, intent: 'question', topic: 'same_address' };
    if (topic) return { ...base, intent: 'question', topic };
    if (!ctx.awaitingConfirm && stillWants(t)) return { ...base, intent: 'yes' };
  }
  if (has(SOONEST, t) && !has(NEGATED, t) && !/\d/.test(t.replace(/\b\d{1,2}\b/g, '')) && t.split(/\s+/).length <= 8) {
    return { ...base, intent: 'reattempt', dayOffset, slot, soonest: true };
  }

  // "Same address, tomorrow evening" gives a time, not an address.
  if (has(ADDRESS_HINT, t) && !((dayOffset !== undefined || slot !== undefined) && (isSameAddress(t) || !/\d/.test(t)))) {
    if (/^\s*(change|update|correct)\b[^,]*$/i.test(t) && !pincode) return { ...base, intent: 'address' };
    // "Change pincode to 411046", "landmark is SBI ATM": one part, not a whole address.
    if (pincode && !/[a-z\u0900-\u0dff]/i.test(t.replace(PINCODE_TALK, ' '))) return { ...base, intent: 'address', pincode };
    const mark = t.match(/^[^,\d]{0,12}\blandmark\s*(?:is|:|-)?\s+([^,]{3,80})$/i)?.[1];
    if (mark) return { ...base, intent: 'address', landmark: mark.trim() };
    // Talks about an address without giving one: "I sent you the address already".
    if (!/[\d,]/.test(t)) return { ...base, intent: 'address' };
    const a = parseAddress(t);
    if (a.line1 || a.pincode) return { ...base, intent: 'address', ...a };
  }
  // A bare pincode correction: "Sorry, 411021 hai" / "மன்னிக்கவும், 641012"
  if (pincode && t.replace(/\d/g, '').trim().length < 30 && !has(OFF_TOPIC, t)) return { ...base, intent: 'address', pincode };

  // "aaj" alone is too weak ("Aaj match kaun jeeta?"); need a slot or a clear future day.
  if ((slot !== undefined || (dayOffset !== undefined && (dayOffset > 0 || (ctx.awaitingDay && t.split(/\s+/).length <= 3)))) && !has(OFF_TOPIC, t)) {
    return { ...base, intent: 'reattempt', dayOffset, slot };
  }

  // "Not today": ask which day instead of starting over.
  if (dayRefused && !has(OFF_TOPIC, t)) return { ...base, intent: 'reattempt', dayRefused: true };

  if (has(OFF_TOPIC, t)) return { ...base, intent: 'off_topic' };
  if (has(YES, t) || has(YES_ALONE, t)) return { ...base, intent: ctx.awaitingConfirm && unsure(t) ? 'unclear' : 'yes' };
  if ((has(NO, t) && !/^\s*no (need|problem|issues?|worries)\b/i.test(t)) || has(NO_ALONE, t)) return { ...base, intent: 'no' };
  return null;
}
