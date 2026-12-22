export type Lang = 'en' | 'hinglish' | 'hi' | 'ta';

const TAMIL = /[\u0B80-\u0BFF]/;
const DEVANAGARI = /[\u0900-\u097F]/;
const HINGLISH_WORDS =
  /\b(hai|hain|nahi|nahin|haan|han|kal|parso|parson|karo|kar|kya|kyun|mein|main|ghar|chahiye|bhej|bhejo|theek|thik|sahi|galat|toh|lunga|paas|tha|thi|ho|bhaiya|aa|jao|aaj|abhi|dopahar|subah|shaam|wapas|mat|ji|accha|acha|batao|kaun|pe|ka|ki|ko|ke|se|aur|hn|yr|yaar|sham|bhejdo|baje|zarurat|tum|log|hogi|hoga|tab|thoda|mujhe|naya|chalega|aap|ab|aapka|naam|kitna|kitne|mera|kab|kahan|paise|dena|kaise)\b/gi;

/**
 * Detects the language and script of one customer message.
 * Returns null when the message is too short to tell (e.g. "STOP", "ok", "400021"),
 * so the conversation keeps its current language.
 */
export function detectLanguage(text: string): Lang | null {
  if (TAMIL.test(text)) return 'ta';
  if (DEVANAGARI.test(text)) return 'hi';
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length === 0) return null;
  const hinglishHits = (text.match(HINGLISH_WORDS) ?? []).length;
  if (hinglishHits >= 1 && hinglishHits / words.length >= 0.2) return 'hinglish';
  if (words.length <= 1 && /^(stop|ok|okay|yes|no|hi|hii|hello|hey|namaste|thanks)$/i.test(words[0] ?? '')) return null;
  return 'en';
}

const CITY_DEFAULT: Record<string, Lang> = {
  chennai: 'ta',
  coimbatore: 'ta',
  madurai: 'ta',
  delhi: 'hinglish',
  lucknow: 'hinglish',
  patna: 'hinglish',
  jaipur: 'hinglish',
};

/** Language for the first message, before the customer has written anything. */
export function openingLanguage(preferred: string | null | undefined, city: string): Lang {
  if (preferred && ['en', 'hinglish', 'hi', 'ta'].includes(preferred)) return preferred as Lang;
  return CITY_DEFAULT[city.trim().toLowerCase()] ?? 'en';
}
