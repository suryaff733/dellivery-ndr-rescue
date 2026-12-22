import type { ReasonCode } from '../tms/types.js';
import type { Conversation } from './conversation.js';
import { EXTRA, type ExtraTopic } from './extras.js';
import type { Lang } from './lang.js';

/**
 * Questions customers ask before they answer ours: "who are you?", "how much do I pay?".
 * The answers are fixed sentences filled with facts from the order. Where we have no fact
 * (charges, opening the box), we say so and point to the team instead of guessing.
 */
export const TOPICS = ['greeting', 'thanks', 'identity', 'safe', 'order', 'amount', 'fee', 'how_to_pay', 'where', 'why', 'when', 'my_address', 'call', 'team', 'other'] as const;
/** 'secret' is set by our own check for card numbers and OTPs, never by the LLM. */
export type Topic = (typeof TOPICS)[number] | ExtraTopic | 'secret';

// These must be the whole message: "Hi, tomorrow evening" is an answer, not a greeting.
const GREETING =
  /^\s*((hi+|hello+|hey+|namaste|namaskar|vanakkam|good (morning|afternoon|evening)|how are you|how r u|(aap )?kaise (ho|hain|hai)|नमस्ते|नमस्कार|हेलो|हैलो|आप कैसे हैं|வணக்கம்|ஹலோ|எப்படி இருக்கீங்க|எப்படி இருக்கிறீர்கள்)( (there|ji|sir|madam|team|जी))?[\s,.!?।]*)+$/i;
const THANKS = /^\s*(thanks?( you)?( so much| a lot)?|thank u|thx|ty|(ok(ay)? )?(good ?)?bye|good ?night|see you|alvida|dhanya?vaad|shukriya|धन्यवाद|शुक्रिया|நன்றி)[\s,.!।]*$/i;

const MATCHERS: Array<[Topic, RegExp]> = [
  ['safe', /\b(scam|fraud|genuine|is (this|it) (real|fake)|asli hai)\b|फ्रॉड|धोखा|மோசடி/i],
  [
    'identity',
    /\b(your|ur) (good )?name\b|\bwho('?s| are| is| r) (you|this|u)\b|\bare (you|u) (an? )?(real|human|bot|robot|ai|person|computer|machine)\b|\b(aap|tum) (kaun|kon)\b|\b(kaun|kon) (ho|bol)\b|\b(aapka|tumhara|aap ka) (shubh )?naam\b|आप कौन|कौन (हो|बोल)|(आपका|तुम्हारा) (शुभ )?नाम|रोबोट|(நீங்க(ள்)?|நீ) யார்|யார் (நீங்க|பேசு)|(உங்கள்|உங்க|உன்) பெயர்|ரோபோ/i,
  ],
  // A person has to look at these.
  ['team', /\balready (received|got it|paid|delivered)\b|\b(paid|received|delivered)( it)? already\b|\bdamaged\b|\b(pick|collect) it (up )?(myself|from)\b|\b(mil (gaya|chuka) hai|tuta hua)\b|मिल (गया|चुका) है|टूटा हुआ|கிடைத்துவிட்டது|உடைந்த/i],
  [
    'other',
    /\bopen\b.{0,15}\b(box|parcel|package|it)\b.{0,15}\b(before|first|check)|\b(someone else|any ?one else|neighbou?r|brother|sister|mother|father|wife|husband|friend|watchman|security)\b.{0,20}\b(collect|receive|accept|take)\b|\b(khol ke|kholkar)\b|\b(koi aur|padosi)\b.{0,20}\ble\b|खोल(कर| के)|(कोई और|पड़ोसी).{0,15}ले|திறந்து|வேறு யாராவது/i,
  ],
  ['fee', /\b(extra|additional|delivery|return|re-?delivery|any|shipping) (charges?|fees?|cost)\b|\breturn\b.{0,15}\b(cost|charges?|fees?)\b|\bcharges? (lagega|lagenge|kitna)\b|(अतिरिक्त|डिलीवरी|कोई) (शुल्क|चार्ज)|கூடுதல் கட்டண|டெலிவரி கட்டண/i],
  ['how_to_pay', /\bhow (can|do|should|to) (i |we )?(pay|make (the )?payment)\b|\bpayment (options?|methods?|modes?)\b|\b(pay(ment)?|paise) kaise\b|\bkaise (pay|payment)\b|(भुगतान|पेमेंट) कैसे|எப்படி (பணம்|செலுத்)/i],
  [
    'amount',
    /\bhow much\b(?! (time|long))|\b(total|cod|order|bill) amount\b|\bwhat('?s| is) the (amount|price|cost|total|bill)\b|\b(kitn[aei])\b.{0,20}\b(paisa|paise|rupaye?|dena|pay|amount|cash|ka hai)\b|\b(paisa|paise|amount|cash)\b.{0,10}\bkitn[aei]\b|कितन[ाेी].{0,15}(पैस|रुप|देन|नकद|भुगतान|का है)|(पैस[ाे]|रकम|राशि).{0,8}कितन|எவ்வளவு (பணம்|காசு|ரூபாய்|கொடுக்க|தர)|(பணம்|தொகை|விலை) எவ்வளவு/i,
  ],
  ['my_address', /\bis (my|the|your) address (correct|right|ok|okay)\b|\b(what|which|whats|what'?s)\b.{0,20}\baddress\b|\baddress (kya|kaun ?sa|do you have)\b|पता क्या|(कौन ?सा|किस) पत[ाे]|(எந்த|என்ன) முகவரி|முகவரி (என்ன|எது)/i],
  [
    'order',
    /\b(which|what) (order|product|item|parcel|package)\b|\bwhat (did|have) i (order|bought|buy)|\bwhat('?s| is) (it|this|in (it|the|my)|my order)\b|\border (kya|kaun ?sa)\b|\bkaun ?sa (order|parcel|saman)\b|\bkya (order|mangwaya|hai (isme|is mein))\b|कौन ?सा (ऑर्डर|पार्सल|सामान)|ऑर्डर (क्या|कौन)|क्या (ऑर्डर|मंगवाया)|(எந்த|என்ன) (ஆர்டர்|பார்சல்|பொருள்)|ஆர்டர் என்ன/i,
  ],
  [
    'why',
    /\bwhy\b.{0,40}\b(deliver\w*|come|came|fail\w*|return\w*|call\w*|not accepted|messag\w*)\b|\bwhat (happened|went wrong)\b|\b(kyu|kyun|kyon)\b.{0,20}\b(nahi|aaye|aaya|hua|deliver)\b|\bkya hua\b|क्यों|क्या हुआ|ஏன்|என்ன (ஆச்சு|ஆனது)/i,
  ],
  [
    'where',
    /\bwhere('?s| is| are|s)?\b.{0,15}\b(parcel|order|package|courier|product|delivery|item)\b|\bwhere (is it|are you|r u)\b|\b(order|delivery|parcel) status\b|\btrack(ing)?\b|\b(kahan|kaha|kidhar)\b|कहाँ|कहां|किधर|எங்க/i,
  ],
  ['when', /\b(when|what time)\b.{0,25}\b(come|coming|deliver\w*|arrive|reach|get|receive)\b|\b(what|which) (time|day|slot)s?\b.{0,20}\b(available|possible|can)\b|\bkab (aa\w*|tak|mil\w*|deliver\w*)\b|\bhow (long|many days|much time)\b|कब (आ|तक|मिल)|எப்போ(து|)|எப்ப /i],
  [
    'call',
    /\b(call|phone|ring) (me|karo|kar|kijiye)\b|\b(courier|courier'?s|contact|customer care|support|helpline|driver'?s?|delivery (boy|man|guy|agent)'?s?|your|ka) (phone |mobile |contact )?(number|no)\b|\bcustomer care\b|\b(talk|speak) (to|with)\b.{0,15}\b(human|person|agent|someone|some one|executive|manager|courier)\b|\bbaat kar(na|ni|wa|ao)\w*\b|कॉल कर|फ़?ोन कर|(आपका|कूरियर का) नंबर|कस्टमर केयर|போன் (பண்ணு|செய்)|அழையுங்கள்|(போன்|தொலைபேசி) எண்/i,
  ],
  [
    'team',
    /\balready (got|have|received) (it|the|my|this)\b|\bgot (the|my) (parcel|order|package|delivery)\b|\b(already|was) delivered\b|\bdelivered (already|yesterday)\b|\bpaise de diye\b|\b(wrong|different|incorrect) (item|product)\b|\bexchange\b|\b(i will|i'll|i want to|can i|let me) (come (and |to )?)?(pick (it )?up|collect)\b|\b(don'?t|do not) know\b.{0,12}\bpin|\bpin ?code nahi (pata|malu)|\blink (not|nahi|abhi tak)\b/i,
  ],
  ['help', /^\s*(help|menu|options?|repeat|say again|what (are my options|can you do|can i do|should i do)|(i )?(don'?t|do not|didn'?t|did not) (understand|get it)|samajh nahi aaya|kya karun?|मदद|समझ नहीं आया|உதவி|புரியவில்லை)( (please|pls|me|that))*[\s.!?।]*$/i],
  ['later', /\b(busy|in a meeting|wait|hold on|one (min|minute|sec|second|moment)|ek (min|minute|second)|ruko|rukiye|let me (check|think|ask|see)|(call|text|message|talk|reply|tell|inform) (you |u )?later|let you know|baad (mein|me) (bat\w+|baat))\b|बाद में (बता|बात)|रुको|रुकिए|பிறகு (சொல்|பேசு)|அப்புறம் சொல்/i],
  [
    'sorry',
    /\b(nobody|no ?one) (came|called|come|calls?)\b|\b(didn'?t|did not) (call|come|ring|show up)\b|\bnever (called|came)\b|\bno call\b|\b(courier|delivery (boy|man|guy))\b.{0,12}\b(lied|lying|rude|jhoot\w*)\b|\bwas (at )?home\b|\bkoi (bhi )?nahi aaya\b|\b(call|phone) nahi (aaya|kiya|aayi)\b|\b(died|passed away|funeral|in (the )?hospital|accident|emergency)\b|कोई नहीं आया|(कॉल|फ़?ोन) नहीं|யாரும் வரவில்லை|யாரும் வரல/i,
  ],
];

/** The question in this message, if it is one we know. Numbers mean an address or a time, so those are left to the other rules. */
export function findTopic(text: string): Topic | undefined {
  const t = text.normalize('NFC').replace(/[’‘]/g, "'");
  if (GREETING.test(t)) return 'greeting';
  if (THANKS.test(t)) return 'thanks';
  if (/\b(call|phone|mobile|contact)\b.{0,40}(?<!\d)[6-9]\d{9}(?!\d)/i.test(t)) return /\b(change|update|new|wrong|different)\b/i.test(t) ? 'other' : 'call';
  if (/\d/.test(t)) return undefined;
  if (/\b(don'?t|do not|never|no need to|please no) (call|phone|ring)\b|\b(call|phone) (mat|na) kar\w*|(कॉल|फ़?ोन) (मत|ना|न) |(கால்|போன்) (பண்ண|செய்ய) ?வேண்டாம்/i.test(t)) return 'no_call';
  const topic = MATCHERS.find(([, re]) => re.test(t))?.[0];
  if (topic === 'call' && /\b(don'?t|do not|never|mat|nahi)\b|मत|नहीं|வேண்டாம்/i.test(t)) return undefined;
  return topic;
}

/** "Can I change my address?": the answer is to ask for the new one. */
export const wantsAddressChange = (text: string) =>
  !/\d/.test(text) &&
  /\b(change|update|correct|edit)\b.{0,12}\b(address|location)\b|\b(moved|shifted) (to|house|home|flat)\b|\bghar (badal|shift)|\baddress\b.{0,8}\b(change|update|badal\w*)\b|पता (बदल|चेंज)|முகவரி(யை)? மாற்ற/i.test(text);

type Facts = Pick<Conversation, 'brand' | 'awb' | 'city' | 'pincode' | 'reason' | 'codAmount' | 'paymentMode' | 'items'>;
type Ctx = { contact: string; onlineAllowed: boolean };

const WHY: Record<Lang, Record<ReasonCode, string>> = {
  en: {
    CUSTOMER_NOT_REACHABLE: "The courier came but couldn't reach you.",
    ADDRESS_ISSUE: "The courier couldn't find your address.",
    FUTURE_DELIVERY_REQUESTED: 'The courier noted that you asked for a later delivery.',
    CUSTOMER_REFUSED: 'The courier noted that the order was not accepted.',
    COD_NOT_READY: "The courier noted that the cash wasn't ready.",
  },
  hinglish: {
    CUSTOMER_NOT_REACHABLE: 'Courier aaya tha par aap se baat nahi ho payi.',
    ADDRESS_ISSUE: 'Courier ko aapka address nahi mila.',
    FUTURE_DELIVERY_REQUESTED: 'Courier ne likha hai ki aapne baad mein delivery maangi thi.',
    CUSTOMER_REFUSED: 'Courier ne likha hai ki order liya nahi gaya.',
    COD_NOT_READY: 'Courier ne likha hai ki cash ready nahi tha.',
  },
  hi: {
    CUSTOMER_NOT_REACHABLE: 'कूरियर आया था पर आपसे बात नहीं हो पाई।',
    ADDRESS_ISSUE: 'कूरियर को आपका पता नहीं मिला।',
    FUTURE_DELIVERY_REQUESTED: 'कूरियर ने लिखा है कि आपने बाद में डिलीवरी माँगी थी।',
    CUSTOMER_REFUSED: 'कूरियर ने लिखा है कि ऑर्डर लिया नहीं गया।',
    COD_NOT_READY: 'कूरियर ने लिखा है कि नकद तैयार नहीं था।',
  },
  ta: {
    CUSTOMER_NOT_REACHABLE: 'கூரியர் வந்தார், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை.',
    ADDRESS_ISSUE: 'கூரியரால் உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை.',
    FUTURE_DELIVERY_REQUESTED: 'நீங்கள் பின்னர் டெலிவரி கேட்டதாக கூரியர் பதிவு செய்துள்ளார்.',
    CUSTOMER_REFUSED: 'ஆர்டர் பெற்றுக்கொள்ளப்படவில்லை என்று கூரியர் பதிவு செய்துள்ளார்.',
    COD_NOT_READY: 'பணம் தயாராக இல்லை என்று கூரியர் பதிவு செய்துள்ளார்.',
  },
};

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

export function answer(topic: Topic, L: Lang, f: Facts, c: Ctx): string {
  if (topic === 'note') return ''; // the engine says which request it passes on
  if (topic in EXTRA[L]) return EXTRA[L][topic as Exclude<ExtraTopic, 'note'>];
  return fromOrder(topic as Exclude<Topic, ExtraTopic>, L, f, c);
}

function fromOrder(topic: Exclude<Topic, ExtraTopic>, L: Lang, f: Facts, c: Ctx): string {
  const items = (f.items ?? []).join(', ');
  const cod = f.paymentMode === 'COD' && f.codAmount ? rupees(f.codAmount) : null;
  const prepaid = f.paymentMode !== undefined && f.paymentMode !== 'COD';
  const place = f.pincode ? { en: `${f.city}, pincode ${f.pincode}`, hinglish: `${f.city}, pincode ${f.pincode}`, hi: `${f.city}, पिनकोड ${f.pincode}`, ta: `${f.city}, பின்கோடு ${f.pincode}` }[L] : f.city;
  const why = WHY[L][f.reason];
  switch (L) {
    case 'en':
      return {
        greeting: "Hello! I'm Dellivery's automated assistant.",
        thanks: "You're welcome!",
        identity: `I'm Dellivery's automated assistant. I help with the delivery of your ${f.brand} order.`,
        safe: `This is Dellivery's delivery chat about your ${f.brand} order, tracking number ${f.awb}. I will never ask for an OTP, password or card details here.`,
        order: `It's your ${f.brand} order${items ? `: ${items}` : ''}. The tracking number is ${f.awb}.`,
        amount: cod ? `The amount to pay is ${cod}, in cash on delivery.` : prepaid ? 'Your order is not cash on delivery, so there is nothing to pay the courier.' : `I can't see the amount in this chat. Our team can tell you: ${c.contact}.`,
        fee: `${cod ? `The amount on your order is ${cod}. ` : ''}I can't confirm other charges here. Our team can tell you: ${c.contact}.`,
        how_to_pay: prepaid ? 'Your order is not cash on delivery, so there is nothing to pay the courier.' : `You can pay${cod ? ` ${cod}` : ''} in cash when it arrives${c.onlineAllowed ? '. To pay online instead, just reply "pay online"' : ''}.`,
        where: `Your ${f.brand} order has not been delivered yet. ${why}`,
        why,
        when: 'You choose the time: morning (9am-12pm), afternoon (12-4pm) or evening (4-8pm), from today up to 3 days ahead (not Sunday).',
        my_address: `We have an address in ${place}. If it's wrong, please send the full correct address.`,
        call: `I can't make calls from this chat. You can reach our team at ${c.contact}.`,
        other: `I don't have that information here. Our team can tell you: ${c.contact}.`,
        team: `Our team will help you with this. You can reach them at ${c.contact}.`,
        secret: "Please don't share card numbers, OTPs, PINs, passwords or ID numbers here. We never need them, and I have removed what you sent.",
      }[topic];
    case 'hinglish':
      return {
        greeting: 'Namaste! Main Dellivery ka automated assistant hoon.',
        thanks: 'Aapka swagat hai!',
        identity: `Main Dellivery ka automated assistant hoon. Aapke ${f.brand} order ki delivery mein madad karta hoon.`,
        safe: `Yeh Dellivery ki delivery chat hai, aapke ${f.brand} order ke liye. Tracking number ${f.awb} hai. Main yahan kabhi OTP, password ya card details nahi maangunga.`,
        order: `Yeh aapka ${f.brand} order hai${items ? `: ${items}` : ''}. Tracking number ${f.awb} hai.`,
        amount: cod ? `Aapko delivery par ${cod} cash dena hai.` : prepaid ? 'Yeh cash on delivery order nahi hai, courier ko kuch nahi dena hai.' : `Amount is chat mein nahi dikh raha. Hamari team bata degi: ${c.contact}.`,
        fee: `${cod ? `Aapke order ka amount ${cod} hai. ` : ''}Baaki charges main yahan confirm nahi kar sakta. Hamari team bata degi: ${c.contact}.`,
        how_to_pay: prepaid ? 'Yeh cash on delivery order nahi hai, courier ko kuch nahi dena hai.' : `Delivery ke time${cod ? ` ${cod}` : ''} cash de sakte hain${c.onlineAllowed ? '. Online pay karna ho to "online pay" likhein' : ''}.`,
        where: `Aapka ${f.brand} order abhi deliver nahi hua hai. ${why}`,
        why,
        when: 'Time aap chunein: subah (9-12), dopahar (12-4) ya shaam (4-8), aaj se 3 din aage tak (Sunday nahi).',
        my_address: `Hamare paas ${place} ka address hai. Galat ho to poora sahi address bhejiye.`,
        call: `Main is chat se call nahi kar sakta. Hamari team se yahan baat karein: ${c.contact}.`,
        other: `Yeh jaankari mere paas nahi hai. Hamari team bata degi: ${c.contact}.`,
        team: `Ismein hamari team madad karegi. Yahan baat karein: ${c.contact}.`,
        secret: "Kripya yahan card number, OTP, PIN, password ya ID number na bhejein. Humein inki zaroorat nahi hoti. Aapne jo bheja tha, woh hata diya hai.",
      }[topic];
    case 'hi':
      return {
        greeting: 'नमस्ते! मैं Dellivery का ऑटोमेटेड असिस्टेंट हूँ।',
        thanks: 'आपका स्वागत है!',
        identity: `मैं Dellivery का ऑटोमेटेड असिस्टेंट हूँ। आपके ${f.brand} ऑर्डर की डिलीवरी में मदद करता हूँ।`,
        safe: `यह आपके ${f.brand} ऑर्डर के लिए Dellivery की डिलीवरी चैट है। ट्रैकिंग नंबर ${f.awb} है। मैं यहाँ कभी OTP, पासवर्ड या कार्ड की जानकारी नहीं माँगूँगा।`,
        order: `यह आपका ${f.brand} ऑर्डर है${items ? `: ${items}` : ''}। ट्रैकिंग नंबर ${f.awb} है।`,
        amount: cod ? `आपको डिलीवरी पर ${cod} नकद देने हैं।` : prepaid ? 'यह कैश ऑन डिलीवरी ऑर्डर नहीं है, कूरियर को कुछ नहीं देना है।' : `राशि इस चैट में नहीं दिख रही। हमारी टीम बता देगी: ${c.contact}।`,
        fee: `${cod ? `आपके ऑर्डर की राशि ${cod} है। ` : ''}बाकी शुल्क मैं यहाँ पक्का नहीं बता सकता। हमारी टीम बता देगी: ${c.contact}।`,
        how_to_pay: prepaid ? 'यह कैश ऑन डिलीवरी ऑर्डर नहीं है, कूरियर को कुछ नहीं देना है।' : `डिलीवरी के समय${cod ? ` ${cod}` : ''} नकद दे सकते हैं${c.onlineAllowed ? '। ऑनलाइन भुगतान करना हो तो "ऑनलाइन" लिखें' : ''}।`,
        where: `आपका ${f.brand} ऑर्डर अभी डिलीवर नहीं हुआ है। ${why}`,
        why,
        when: 'समय आप चुनें: सुबह (9-12), दोपहर (12-4) या शाम (4-8), आज से 3 दिन आगे तक (रविवार नहीं)।',
        my_address: `हमारे पास ${place} का पता है। गलत हो तो पूरा सही पता भेजें।`,
        call: `मैं इस चैट से कॉल नहीं कर सकता। हमारी टीम से यहाँ बात करें: ${c.contact}।`,
        other: `यह जानकारी मेरे पास नहीं है। हमारी टीम बता देगी: ${c.contact}।`,
        team: `इसमें हमारी टीम मदद करेगी। यहाँ बात करें: ${c.contact}।`,
        secret: "कृपया यहाँ कार्ड नंबर, OTP, PIN, पासवर्ड या पहचान नंबर न भेजें। हमें इनकी ज़रूरत नहीं होती। आपने जो भेजा था, उसे हटा दिया है।",
      }[topic];
    case 'ta':
      return {
        greeting: 'வணக்கம்! நான் Dellivery-யின் தானியங்கி உதவியாளர்.',
        thanks: 'மகிழ்ச்சி!',
        identity: `நான் Dellivery-யின் தானியங்கி உதவியாளர். உங்கள் ${f.brand} ஆர்டரின் டெலிவரிக்கு உதவுகிறேன்.`,
        safe: `இது உங்கள் ${f.brand} ஆர்டருக்கான Dellivery டெலிவரி அரட்டை. டிராக்கிங் எண் ${f.awb}. OTP, கடவுச்சொல் அல்லது கார்டு விவரங்களை இங்கு ஒருபோதும் கேட்க மாட்டேன்.`,
        order: `இது உங்கள் ${f.brand} ஆர்டர்${items ? `: ${items}` : ''}. டிராக்கிங் எண் ${f.awb}.`,
        amount: cod ? `டெலிவரியின் போது ${cod} பணமாகக் கொடுக்க வேண்டும்.` : prepaid ? 'இது கேஷ் ஆன் டெலிவரி ஆர்டர் இல்லை, கூரியருக்கு எதுவும் கொடுக்க வேண்டியதில்லை.' : `தொகை இந்த அரட்டையில் தெரியவில்லை. எங்கள் குழு சொல்லும்: ${c.contact}.`,
        fee: `${cod ? `உங்கள் ஆர்டரின் தொகை ${cod}. ` : ''}மற்ற கட்டணங்களை இங்கு உறுதி செய்ய முடியாது. எங்கள் குழு சொல்லும்: ${c.contact}.`,
        how_to_pay: prepaid ? 'இது கேஷ் ஆன் டெலிவரி ஆர்டர் இல்லை, கூரியருக்கு எதுவும் கொடுக்க வேண்டியதில்லை.' : `டெலிவரியின் போது${cod ? ` ${cod}` : ''} பணமாகக் கொடுக்கலாம்${c.onlineAllowed ? '. ஆன்லைனில் செலுத்த "ஆன்லைன்" என்று அனுப்புங்கள்' : ''}.`,
        where: `உங்கள் ${f.brand} ஆர்டர் இன்னும் டெலிவரி ஆகவில்லை. ${why}`,
        why,
        when: 'நேரத்தை நீங்களே தேர்வு செய்யலாம்: காலை (9-12), மதியம் (12-4) அல்லது மாலை (4-8), இன்று முதல் 3 நாட்கள் வரை (ஞாயிறு தவிர).',
        my_address: `எங்களிடம் ${place} முகவரி உள்ளது. தவறாக இருந்தால் முழு சரியான முகவரியை அனுப்புங்கள்.`,
        call: `இந்த அரட்டையிலிருந்து அழைக்க முடியாது. எங்கள் குழுவை இங்கே தொடர்பு கொள்ளுங்கள்: ${c.contact}.`,
        other: `அந்தத் தகவல் என்னிடம் இல்லை. எங்கள் குழு சொல்லும்: ${c.contact}.`,
        team: `இதில் எங்கள் குழு உதவும். இங்கே தொடர்பு கொள்ளுங்கள்: ${c.contact}.`,
        secret: "கார்டு எண், OTP, PIN, கடவுச்சொல் அல்லது அடையாள எண்ணை இங்கு அனுப்ப வேண்டாம். அவை எங்களுக்குத் தேவையில்லை. நீங்கள் அனுப்பியதை நீக்கிவிட்டேன்.",
      }[topic];
  }
}

/** Back to the delivery after an answer, when nothing more exact is waiting. */
export const NEXT: Record<Lang, { again: string; wanted: string }> = {
  en: { again: 'When should we come again?', wanted: 'Do you still want the order? We can come again, or return it to the seller.' },
  hinglish: { again: 'Hum dobara kab aayein?', wanted: 'Kya aapko order abhi bhi chahiye? Hum dobara aa sakte hain, ya seller ko wapas bhej sakte hain.' },
  hi: { again: 'हम दोबारा कब आएँ?', wanted: 'क्या आपको ऑर्डर अभी भी चाहिए? हम दोबारा आ सकते हैं, या विक्रेता को वापस भेज सकते हैं।' },
  ta: { again: 'மீண்டும் எப்போது வரலாம்?', wanted: 'உங்களுக்கு ஆர்டர் இன்னும் வேண்டுமா? மீண்டும் வரலாம், அல்லது விற்பனையாளருக்குத் திருப்பி அனுப்பலாம்.' },
};

/** Short replies around the main question. */
export const SHORT: Record<Lang, { retry: string; settled: (contact: string) => string; timePassed: (days: string) => string }> = {
  en: {
    retry: "Sorry, I didn't get that.",
    settled: (c) => `This is already settled, so I can't change it in this chat. Please contact our team: ${c}.`,
    timePassed: (d) => `Sorry, that time has already passed today. Would ${d} work?`,
  },
  hinglish: {
    retry: 'Sorry, samajh nahi aaya.',
    settled: (c) => `Yeh pehle hi tay ho chuka hai, is chat mein badal nahi sakta. Hamari team se baat karein: ${c}.`,
    timePassed: (d) => `Sorry, aaj woh time nikal chuka hai. Kya ${d} chalega?`,
  },
  hi: {
    retry: 'माफ़ कीजिए, समझ नहीं आया।',
    settled: (c) => `यह पहले ही तय हो चुका है, इस चैट में बदल नहीं सकता। हमारी टीम से बात करें: ${c}।`,
    timePassed: (d) => `माफ़ कीजिए, आज वह समय निकल चुका है। क्या ${d} ठीक रहेगा?`,
  },
  ta: {
    retry: 'மன்னிக்கவும், புரியவில்லை.',
    settled: (c) => `இது ஏற்கனவே முடிவாகிவிட்டது, இந்த அரட்டையில் மாற்ற முடியாது. எங்கள் குழுவைத் தொடர்பு கொள்ளுங்கள்: ${c}.`,
    timePassed: (d) => `மன்னிக்கவும், இன்று அந்த நேரம் முடிந்துவிட்டது. ${d} சரியா?`,
  },
};
