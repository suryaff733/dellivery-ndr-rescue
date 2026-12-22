/**
 * City for the first three digits of a pincode (the postal sorting district). The TMS says whether
 * a pincode is served, not where it is. Large cities only; the customer sees the city before saying yes.
 */
const CITY_BY_PREFIX: Record<string, string> = {
  110: 'Delhi', 121: 'Faridabad', 122: 'Gurugram', 141: 'Ludhiana', 143: 'Amritsar', 160: 'Chandigarh',
  208: 'Kanpur', 221: 'Varanasi', 226: 'Lucknow', 248: 'Dehradun', 282: 'Agra',
  302: 'Jaipur', 342: 'Jodhpur', 360: 'Rajkot', 380: 'Ahmedabad', 390: 'Vadodara', 395: 'Surat',
  400: 'Mumbai', 411: 'Pune', 422: 'Nashik', 440: 'Nagpur', 452: 'Indore', 462: 'Bhopal', 482: 'Jabalpur', 492: 'Raipur',
  500: 'Hyderabad', 520: 'Vijayawada', 530: 'Visakhapatnam', 560: 'Bengaluru', 570: 'Mysuru',
  600: 'Chennai', 620: 'Tiruchirappalli', 625: 'Madurai', 641: 'Coimbatore', 682: 'Kochi', 695: 'Thiruvananthapuram',
  700: 'Kolkata', 751: 'Bhubaneswar', 781: 'Guwahati', 800: 'Patna', 831: 'Jamshedpur', 834: 'Ranchi',
};

/** The city for a new pincode, or null if it moved to an area we can't name and must ask about. */
export function cityForPincode(pincode: string, onFile: { city: string; pincode?: string }): string | null {
  const area = pincode.slice(0, 3);
  if (onFile.pincode?.slice(0, 3) === area) return onFile.city; // same area: trust the order
  if (CITY_BY_PREFIX[area]) return CITY_BY_PREFIX[area];
  return onFile.pincode ? null : onFile.city; // chats opened before we kept the old pincode
}

const NOT_A_CITY = /^(galat|wrong|not|nahi|sahi|correct|change|name|ka|ki|is|hai|and|aur|गलत|सही)\b|^(गलत|सही)/i;

/** "No, city is Thane", "city Thane hai", "शहर ठाणे है". */
export function findCity(text: string): string | undefined {
  const m = text.match(/(?:\bcity|शहर)\s*(?:is|:|-|=)?\s+([\p{L}\p{M}]+(?: [\p{L}\p{M}]+)?)/iu);
  const name = m?.[1].replace(/\s+(hai|है|not|and|please|pls)$/iu, '').trim();
  return name && name.length >= 3 && !NOT_A_CITY.test(name) ? tidy(name) : undefined;
}

/** The answer to "which city is this in?": a short name, with or without words around it. */
export function cityReply(text: string): string | undefined {
  const s = text.replace(/[.!।]+$/, '').replace(/^\s*(it'?s|its|in|yeh?|ye)\s+(in\s+)?/i, '').replace(/\s+(hai|mein|me|है|में)\s*$/iu, '').trim();
  return findCity(text) ?? (/^[\p{L}\p{M} -]{3,30}$/u.test(s) && s.split(/\s+/).length <= 3 ? tidy(s) : undefined);
}

const tidy = (s: string) => s.replace(/(^|[ -])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
