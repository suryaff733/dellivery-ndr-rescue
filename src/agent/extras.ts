import type { Lang } from './lang.js';

/** Replies for messages that are neither an answer nor a question about the order. Written per language, like the rest. */
export const EXTRA_TOPICS = ['help', 'later', 'sorry', 'location', 'language', 'same_address', 'no_call', 'note'] as const;
export type ExtraTopic = (typeof EXTRA_TOPICS)[number];

/** What a customer may ask the courier to do. A fixed list, so nothing they type is copied into the TMS. */
export type CourierNote = 'call_first' | 'security' | 'neighbour' | 'family';

/** English, because couriers' notes in the TMS are. */
export const TMS_NOTE: Record<CourierNote, string> = {
  call_first: 'Customer asks: call before coming',
  security: 'Customer asks: hand over to security',
  neighbour: 'Customer asks: hand over to a neighbour',
  family: 'Customer asks: a family member or friend will receive it',
};

type Texts = Record<Exclude<ExtraTopic, 'note'>, string> & { askPincode: string; noted: string; note: Record<CourierNote, string>; cashLine: string };

export const EXTRA: Record<Lang, Texts> = {
  en: {
    help: 'I can book a new delivery, correct your address, switch to online payment, or return the order to the seller.',
    later: "No problem, take your time. Reply here when you're ready.",
    sorry: "I'm sorry about that.",
    location: "I can't open map locations here. Please type the full address: house/flat number, street, a landmark and the 6-digit pincode.",
    language: 'Sure, English it is.',
    same_address: "Okay, we'll use the address we have.",
    noted: "I've noted that for our team.",
    no_call: "I only send messages here, I don't make calls.",
    askPincode: 'Thanks. What is the 6-digit pincode for this address?',
    cashLine: ' Please keep the cash ready.',
    note: {
      call_first: "I'll ask the courier to call you before coming.",
      security: "I'll tell the courier you want it handed to security.",
      neighbour: "I'll tell the courier you want it handed to a neighbour.",
      family: "I'll tell the courier someone else will receive it for you.",
    },
  },
  hinglish: {
    help: 'Main nayi delivery book kar sakta hoon, address theek kar sakta hoon, online payment par switch kar sakta hoon, ya order seller ko wapas bhej sakta hoon.',
    later: 'Koi baat nahi, aaram se. Jab ready ho, yahan reply karein.',
    sorry: 'Iske liye maafi chahte hain.',
    location: 'Main yahan map location nahi khol sakta. Kripya poora address type karein: ghar/flat number, gali, landmark aur 6 digit pincode.',
    language: 'Theek hai, Hinglish mein baat karte hain.',
    same_address: 'Theek hai, jo address hamare paas hai wahi rakhenge.',
    noted: 'Yeh hamari team ke liye note kar liya hai.',
    no_call: "Main yahan sirf message karta hoon, call nahi karta.",
    askPincode: 'Shukriya. Is address ka 6 digit pincode kya hai?',
    cashLine: ' Cash ready rakhiye.',
    note: {
      call_first: 'Main courier ko bolunga ki aane se pehle aapko call kare.',
      security: 'Main courier ko bataunga ki order security ko dena hai.',
      neighbour: 'Main courier ko bataunga ki order padosi ko dena hai.',
      family: 'Main courier ko bataunga ki aapki taraf se koi aur order lega.',
    },
  },
  hi: {
    help: 'मैं नई डिलीवरी बुक कर सकता हूँ, पता ठीक कर सकता हूँ, ऑनलाइन भुगतान पर बदल सकता हूँ, या ऑर्डर विक्रेता को वापस भेज सकता हूँ।',
    later: 'कोई बात नहीं, आराम से। जब तैयार हों, यहाँ जवाब दें।',
    sorry: 'इसके लिए हमें खेद है।',
    location: 'मैं यहाँ मैप लोकेशन नहीं खोल सकता। कृपया पूरा पता लिखें: मकान/फ्लैट नंबर, गली, लैंडमार्क और 6 अंकों का पिनकोड।',
    language: 'ठीक है, हिन्दी में बात करते हैं।',
    same_address: 'ठीक है, जो पता हमारे पास है वही रखेंगे।',
    noted: 'यह हमारी टीम के लिए नोट कर लिया है।',
    no_call: "मैं यहाँ केवल संदेश भेजता हूँ, कॉल नहीं करता।",
    askPincode: 'धन्यवाद। इस पते का 6 अंकों का पिनकोड क्या है?',
    cashLine: ' कृपया नकद तैयार रखें।',
    note: {
      call_first: 'मैं कूरियर से कहूँगा कि आने से पहले आपको कॉल करे।',
      security: 'मैं कूरियर को बताऊँगा कि ऑर्डर सिक्योरिटी को देना है।',
      neighbour: 'मैं कूरियर को बताऊँगा कि ऑर्डर पड़ोसी को देना है।',
      family: 'मैं कूरियर को बताऊँगा कि आपकी तरफ़ से कोई और ऑर्डर लेगा।',
    },
  },
  ta: {
    help: 'புதிய டெலிவரி பதிவு செய்யலாம், முகவரியைத் திருத்தலாம், ஆன்லைன் கட்டணத்துக்கு மாற்றலாம், அல்லது ஆர்டரை விற்பனையாளருக்குத் திருப்பி அனுப்பலாம்.',
    later: 'பரவாயில்லை, நேரம் எடுத்துக்கொள்ளுங்கள். தயாரானதும் இங்கே பதில் அனுப்புங்கள்.',
    sorry: 'இதற்கு வருந்துகிறோம்.',
    location: 'வரைபட இருப்பிடத்தை என்னால் இங்கு திறக்க முடியாது. முழு முகவரியைத் தட்டச்சு செய்யுங்கள்: வீட்டு எண், தெரு, அடையாளம் மற்றும் 6 இலக்க பின்கோடு.',
    language: 'சரி, தமிழில் பேசுவோம்.',
    same_address: 'சரி, எங்களிடம் உள்ள முகவரியையே பயன்படுத்துவோம்.',
    noted: 'இதை எங்கள் குழுவுக்காகக் குறித்துக்கொண்டேன்.',
    no_call: "நான் இங்கு செய்திகள் மட்டுமே அனுப்புகிறேன், அழைப்பதில்லை.",
    askPincode: 'நன்றி. இந்த முகவரியின் 6 இலக்க பின்கோடு என்ன?',
    cashLine: ' பணத்தைத் தயாராக வைத்திருங்கள்.',
    note: {
      call_first: 'வருவதற்கு முன் உங்களை அழைக்க கூரியரிடம் சொல்கிறேன்.',
      security: 'ஆர்டரை செக்யூரிட்டியிடம் கொடுக்க கூரியரிடம் சொல்கிறேன்.',
      neighbour: 'ஆர்டரை பக்கத்து வீட்டில் கொடுக்க கூரியரிடம் சொல்கிறேன்.',
      family: 'உங்களுக்காக வேறொருவர் பெற்றுக்கொள்வார் என்று கூரியரிடம் சொல்கிறேன்.',
    },
  },
};

const NOT = /\b(don'?t|do not|never|mat|nahi|not)\b|मत|नहीं|வேண்டாம்/i;
const NOTES: Array<[CourierNote, RegExp]> = [
  ['call_first', /\b(call|phone|ring)\b.{0,20}\b(before|first|when (you|he|they) (reach|arrive|come)|karke|kar ke)\b|\bbefore coming\b.{0,12}\b(call|phone)\b|\b(pehle|phle)\b.{0,15}\b(call|phone)\b|(कॉल|फ़?ोन).{0,10}करके|पहले.{0,12}(कॉल|फ़?ोन)|(வருவதற்கு|வரும்) முன்.{0,15}(கால்|அழை|போன்)/i],
  ['security', /\b(leave|give|hand|drop|keep)\b.{0,20}\b(security|guard|watchman|reception)\b|\b(security|guard|watchman|chowkidar)\b.{0,10}\b(ko|ke paas)\b|(सिक्योरिटी|गार्ड|चौकीदार) (को|के पास)|(செக்யூரிட்டி|வாட்ச்மேன்).{0,5}(கொடு|குடு)/i],
  ['neighbour', /\b(leave|give|hand|drop|keep)\b.{0,20}\bneighbou?rs?\b|\bneighbou?r\b.{0,12}\b(will|can) (take|collect|receive|accept)\b|\bpadosi\b.{0,10}\b(ko|ke)\b|पड़ोसी (को|के)|பக்கத்து வீட்ட/i],
  ['family', /\b(give|hand)\b.{0,15}\bmy (brother|sister|mother|father|wife|husband|son|daughter|mom|dad|friend|roommate)\b|\bmy (brother|sister|mother|father|wife|husband|son|daughter|mom|dad|friend|roommate)\b.{0,12}\b(will|can) (take|collect|receive|accept)\b|\b(bhai|behen|mummy|papa|patni|wife|dost)\b.{0,12}\b(le lega|le legi|le lenge|ko de)/i],
];

/** "Call me before coming", "leave it with security": passed to the courier with the booking. */
export function courierNote(text: string): CourierNote | undefined {
  const t = text.normalize('NFC');
  return NOT.test(t) ? undefined : NOTES.find(([, re]) => re.test(t))?.[0];
}

/** A map link or "I'll send my location". Coordinates would otherwise look like numbers in an address. */
export const isLocation = (t: string) =>
  /\bmaps\.(google|app)\b|\bgoogle\.[a-z.]+\/maps\b|\bgoo\.gl\/maps\b|\b(send|share|shared|sending|sharing)\b.{0,12}\blocation\b|\blocation\b.{0,8}\b(bhej\w*|share|send)\b|लोकेशन भेज|லொகேஷன் அனுப்பு/i.test(t);

const LANGUAGES: Array<[RegExp, Lang]> = [
  [/hinglish/i, 'hinglish'],
  [/english|अंग्रेज|ஆங்கில/i, 'en'],
  [/hindi|हिंदी|हिन्दी|இந்தி/i, 'hi'],
  [/tamil|तमिल|தமிழ/i, 'ta'],
];
const LANGUAGE_WORDS =
  /^(please|pls|can|could|you|we|i|want|speak|talk|reply|write|chat|message|switch|change|use|to|in|only|language|mein|me|main|la|bolo|boliye|baat|karo|kariye|kijiye|likho|likhiye|pesunga|pesu|my|english|hindi|hinglish|tamil|में|मे|बात|करो|करें|कीजिए|बोलो|बोलिए|लिखो|हिंदी|हिन्दी|अंग्रेज़ी|अंग्रेजी|तमिल|தமிழ்|தமிழில்|ஆங்கிலம்|ஆங்கிலத்தில்|இந்தி|இந்தியில்|பேசு|பேசுங்க|பேசுங்கள்)$/i;

/** "Hindi please": the whole message must be about the language, so "Tamil Nagar" in an address is not a request. */
export function wantsLanguage(text: string): Lang | undefined {
  const words = text.normalize('NFC').split(/[\s,.!?।]+/).filter(Boolean);
  if (!words.length || words.length > 8 || !words.every((w) => LANGUAGE_WORDS.test(w))) return undefined;
  return LANGUAGES.find(([re]) => re.test(text))?.[1];
}

export const isSameAddress = (t: string) =>
  !/\?|\b(wrong|galat|change|new|not|nahi|moved)\b|गलत|नहीं|தவறு/i.test(t) &&
  /\b(same|old|purana|existing|registered|previous) (address|pata)\b|\baddress (is )?(correct|right|same|sahi|ok|okay|fine|theek)\b|\b(pata|address) (wahi|sahi)\b|पता (सही|वही|ठीक)|वही पता|முகவரி (சரி|அதே)|அதே முகவரி/i.test(t);

/** "Change flat to 5" after an address: puts the new number into the address we have, instead of replacing all of it. */
export function changeHouseNumber(text: string, line1: string | undefined): string | undefined {
  const said = text.match(/^[^,]{0,40}\b(flat|house|plot|door|room)\b[^,\d]{0,25}?\b([a-z]?-?\d{1,4}[a-z]?)(?:\s*(?:hai|please|pls|not \w+))?\s*[.!]?$/i);
  if (!said || !line1) return undefined;
  const now = line1.replace(/\b(flat|house|plot|door|room)((?: no\.?| number)?\s*)[\w/-]*\d[\w/-]*/i, (_, kind: string, gap: string) => `${kind}${gap}${said[2]}`);
  return now === line1 ? undefined : now;
}
