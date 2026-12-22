import type { ReasonCode, Slot } from '../tms/types.js';
import type { Lang } from './lang.js';

/**
 * Every customer-facing sentence lives here, written and reviewed per language.
 * The LLM never writes text the customer sees, so it cannot promise a refund,
 * a discount or free delivery.
 */

const LOCALE: Record<Lang, string> = { en: 'en-IN', hinglish: 'en-IN', hi: 'hi-IN', ta: 'ta-IN' };

export function formatDate(isoDate: string, lang: Lang): string {
  return new Intl.DateTimeFormat(LOCALE[lang], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${isoDate}T00:00:00Z`));
}

const SLOT_NAME: Record<Lang, Record<Slot, string>> = {
  en: { morning: 'morning (9am-12pm)', afternoon: 'afternoon (12-4pm)', evening: 'evening (4-8pm)' },
  hinglish: { morning: 'subah (9-12)', afternoon: 'dopahar (12-4)', evening: 'shaam (4-8)' },
  hi: { morning: 'सुबह (9-12)', afternoon: 'दोपहर (12-4)', evening: 'शाम (4-8)' },
  ta: { morning: 'காலை (9-12)', afternoon: 'மதியம் (12-4)', evening: 'மாலை (4-8)' },
};

export const slotName = (slot: Slot, lang: Lang) => SLOT_NAME[lang][slot];

type Ctx = { name: string; brand: string };

const OPENING: Record<Lang, Record<ReasonCode, (c: Ctx) => string>> = {
  en: {
    CUSTOMER_NOT_REACHABLE: (c) => `Hi ${c.name}, this is Dellivery. We tried to deliver your ${c.brand} order today but couldn't reach you. When should we come again? (e.g. "tomorrow evening")`,
    ADDRESS_ISSUE: (c) => `Hi ${c.name}, this is Dellivery. Our courier couldn't find your address for your ${c.brand} order. Please send the full address with house number, a landmark and the pincode.`,
    FUTURE_DELIVERY_REQUESTED: (c) => `Hi ${c.name}, this is Dellivery. You asked us to deliver your ${c.brand} order later. Which day and time suits you? (morning, afternoon or evening)`,
    CUSTOMER_REFUSED: (c) => `Hi ${c.name}, this is Dellivery. Your ${c.brand} order was not accepted today. Do you still want it? We can come again, or return it to the seller.`,
    COD_NOT_READY: (c) => `Hi ${c.name}, this is Dellivery. Cash wasn't ready for your ${c.brand} order today. You can pay online instead, or tell us a time to come again.`,
  },
  hinglish: {
    CUSTOMER_NOT_REACHABLE: (c) => `Namaste ${c.name}, Dellivery se. Aaj aapka ${c.brand} order deliver karne aaye the par aap se baat nahi ho payi. Kab dobara aayein? (jaise "kal shaam")`,
    ADDRESS_ISSUE: (c) => `Namaste ${c.name}, Dellivery se. Courier ko aapke ${c.brand} order ka address nahi mila. Kripya poora address bhejiye: ghar number, landmark aur pincode.`,
    FUTURE_DELIVERY_REQUESTED: (c) => `Namaste ${c.name}, Dellivery se. Aapne ${c.brand} order baad mein mangwaya tha. Kaun sa din aur time theek rahega? (subah, dopahar ya shaam)`,
    CUSTOMER_REFUSED: (c) => `Namaste ${c.name}, Dellivery se. Aaj aapka ${c.brand} order liya nahi gaya. Kya aapko abhi bhi chahiye? Hum dobara aa sakte hain, ya seller ko wapas bhej sakte hain.`,
    COD_NOT_READY: (c) => `Namaste ${c.name}, Dellivery se. Aaj aapke ${c.brand} order ke liye cash ready nahi tha. Aap online pay kar sakte hain, ya batayein kab dobara aayein.`,
  },
  hi: {
    CUSTOMER_NOT_REACHABLE: (c) => `नमस्ते ${c.name}, Dellivery से। आज आपका ${c.brand} ऑर्डर देने आए थे पर आपसे संपर्क नहीं हो पाया। हम दोबारा कब आएँ? (जैसे "कल शाम")`,
    ADDRESS_ISSUE: (c) => `नमस्ते ${c.name}, Dellivery से। कूरियर को आपके ${c.brand} ऑर्डर का पता नहीं मिला। कृपया पूरा पता भेजें: मकान नंबर, लैंडमार्क और पिनकोड।`,
    FUTURE_DELIVERY_REQUESTED: (c) => `नमस्ते ${c.name}, Dellivery से। आपने ${c.brand} ऑर्डर बाद में मँगवाया था। कौन सा दिन और समय ठीक रहेगा? (सुबह, दोपहर या शाम)`,
    CUSTOMER_REFUSED: (c) => `नमस्ते ${c.name}, Dellivery से। आज आपका ${c.brand} ऑर्डर लिया नहीं गया। क्या आपको अभी भी चाहिए? हम दोबारा आ सकते हैं, या इसे विक्रेता को वापस भेज सकते हैं।`,
    COD_NOT_READY: (c) => `नमस्ते ${c.name}, Dellivery से। आज आपके ${c.brand} ऑर्डर के लिए नकद तैयार नहीं था। आप ऑनलाइन भुगतान कर सकते हैं, या बताएँ कि हम दोबारा कब आएँ।`,
  },
  ta: {
    CUSTOMER_NOT_REACHABLE: (c) => `வணக்கம் ${c.name}, Dellivery-யிலிருந்து. இன்று உங்கள் ${c.brand} ஆர்டரை டெலிவரி செய்ய வந்தோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. மீண்டும் எப்போது வரலாம்? (உதா: "நாளை மாலை")`,
    ADDRESS_ISSUE: (c) => `வணக்கம் ${c.name}, Dellivery-யிலிருந்து. உங்கள் ${c.brand} ஆர்டருக்கான முகவரியை கூரியரால் கண்டுபிடிக்க முடியவில்லை. வீட்டு எண், அடையாளம் (landmark) மற்றும் பின்கோடுடன் முழு முகவரியை அனுப்புங்கள்.`,
    FUTURE_DELIVERY_REQUESTED: (c) => `வணக்கம் ${c.name}, Dellivery-யிலிருந்து. உங்கள் ${c.brand} ஆர்டரை பின்னர் டெலிவரி செய்யக் கேட்டிருந்தீர்கள். எந்த நாள், எந்த நேரம் வசதி? (காலை, மதியம் அல்லது மாலை)`,
    CUSTOMER_REFUSED: (c) => `வணக்கம் ${c.name}, Dellivery-யிலிருந்து. இன்று உங்கள் ${c.brand} ஆர்டர் பெறப்படவில்லை. இன்னும் வேண்டுமா? மீண்டும் வரலாம், அல்லது விற்பனையாளருக்குத் திருப்பி அனுப்பலாம்.`,
    COD_NOT_READY: (c) => `வணக்கம் ${c.name}, Dellivery-யிலிருந்து. இன்று உங்கள் ${c.brand} ஆர்டருக்கு பணம் தயாராக இல்லை. ஆன்லைனில் செலுத்தலாம், அல்லது மீண்டும் எப்போது வரலாம் என்று சொல்லுங்கள்.`,
  },
};

export const opening = (lang: Lang, reason: ReasonCode, ctx: Ctx) => OPENING[lang][reason](ctx);

type Msgs = {
  askDate: string;
  askSlot: (date: string) => string;
  dateNotAllowed: (date: string, sunday: boolean, alternatives: string[]) => string;
  confirmReattempt: (date: string, slot: Slot) => string;
  doneReattempt: (date: string, slot: Slot) => string;
  askAddress: string;
  askLandmark: string;
  pincodeInvalid: (pin: string) => string;
  pincodeNotServiceable: (pin: string) => string;
  askCity: (pin: string) => string;
  confirmAddress: (a: { line1: string; landmark?: string; city: string; pincode: string }) => string;
  doneAddress: string;
  confirmPrepaid: string;
  donePrepaid: string;
  confirmRto: string;
  doneRto: string;
  optOut: string;
  abuseClose: (contact: string) => string;
  noPromise: string;
  redirect: string;
  unclear: string;
  askChange: string;
  reminder: string;
  writeFailed: (contact: string) => string;
  deskWillHelp: (contact: string) => string;
};

const join = (xs: string[], or: string) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${or} ${xs[xs.length - 1]}`);

export const MSG: Record<Lang, Msgs> = {
  en: {
    askDate: 'Which day should we come? We can deliver from today up to 3 days ahead (not Sunday).',
    askSlot: (d) => `Sure, ${formatDate(d, 'en')}. Which time: morning (9am-12pm), afternoon (12-4pm) or evening (4-8pm)?`,
    dateNotAllowed: (d, sun, alt) =>
      `Sorry, we can't deliver on ${formatDate(d, 'en')}${sun ? ' (no deliveries on Sunday)' : ' (we can book up to 3 days ahead)'}. Would ${join(alt.map((x) => formatDate(x, 'en')), 'or')} work?`,
    confirmReattempt: (d, s) => `Got it: we'll deliver on ${formatDate(d, 'en')}, ${slotName(s, 'en')}. Is that correct? (yes/no)`,
    doneReattempt: (d, s) => `Done ✅ Your delivery is booked for ${formatDate(d, 'en')}, ${slotName(s, 'en')}. Please keep the cash ready. Thank you!`,
    askAddress: 'Please send the full address: house/flat number, street, a landmark and the 6-digit pincode.',
    askLandmark: 'Thanks. Is there a landmark near you (a shop, temple, ATM)? It helps the courier find you.',
    pincodeInvalid: (p) => `"${p}" doesn't look like a valid pincode. Please send the correct 6-digit pincode.`,
    pincodeNotServiceable: (p) => `Sorry, we don't deliver to pincode ${p}. Could you check it and send the correct pincode?`,
    askCity: (p) => `Which city is pincode ${p} in?`,
    confirmAddress: (a) => `Let me confirm the new address: ${a.line1}${a.landmark ? `, near ${a.landmark}` : ''}${cityPart(a)}, pincode ${a.pincode}. Is that correct? (yes/no)`,
    doneAddress: "Done ✅ The address is updated and the courier will come again on the next run. Thank you!",
    confirmPrepaid: "You'd like to pay online instead of cash. Shall we switch your order to online payment? You'll get a payment link by SMS. (yes/no)",
    donePrepaid: "Done ✅ Your order is switched to online payment. You'll receive the payment link by SMS shortly. Once paid, we'll deliver on the next run.",
    confirmRto: "Understood. Shall we cancel this delivery and return the order to the seller? (yes/no)",
    doneRto: 'Done. The order will be returned to the seller. Sorry for the trouble, and thank you for letting us know.',
    optOut: "You're unsubscribed. We won't message you again about this order.",
    abuseClose: (c) => `Sorry for the trouble. We won't bother you further on this chat. If you need help with your delivery, please contact our team: ${c}.`,
    noPromise: "Sorry, I can't offer discounts or refunds. I can arrange a new delivery at a time that suits you, or return the order to the seller. Which would you like?",
    redirect: "I can only help with your delivery. When should we come again, or is there anything to fix with the address or payment?",
    unclear: "Sorry, I didn't get that. Should we deliver again (tell me the day and time), update your address, switch to online payment, or return the order?",
    askChange: 'No problem. What should we change?',
    reminder: "Reminder from Dellivery: your order is waiting. Reply with a day and time for delivery, or let us know if anything needs fixing. Reply STOP to opt out.",
    writeFailed: (c) => `Sorry, our system is busy and I couldn't save this right now. Our team will follow up with you shortly. You can also reach them at ${c}.`,
    deskWillHelp: (c) => `Our team will help you with this and contact you shortly. You can also reach them at ${c}.`,
  },
  hinglish: {
    askDate: 'Kaun se din aayein? Aaj se 3 din tak deliver kar sakte hain (Sunday nahi).',
    askSlot: (d) => `Theek hai, ${formatDate(d, 'hinglish')}. Kaun sa time: subah (9-12), dopahar (12-4) ya shaam (4-8)?`,
    dateNotAllowed: (d, sun, alt) =>
      `Sorry, ${formatDate(d, 'hinglish')} ko delivery nahi ho sakti${sun ? ' (Sunday ko delivery nahi hoti)' : ' (sirf 3 din aage tak book kar sakte hain)'}. Kya ${join(alt.map((x) => formatDate(x, 'hinglish')), 'ya')} chalega?`,
    confirmReattempt: (d, s) => `Theek hai: ${formatDate(d, 'hinglish')}, ${slotName(s, 'hinglish')} ko delivery karenge. Sahi hai? (haan/nahi)`,
    doneReattempt: (d, s) => `Ho gaya ✅ Aapki delivery ${formatDate(d, 'hinglish')}, ${slotName(s, 'hinglish')} ke liye book hai. Cash ready rakhiye. Dhanyavaad!`,
    askAddress: 'Kripya poora address bhejiye: ghar/flat number, gali, landmark aur 6 digit pincode.',
    askLandmark: 'Shukriya. Paas mein koi landmark hai (dukaan, mandir, ATM)? Courier ko aasaani hogi.',
    pincodeInvalid: (p) => `"${p}" sahi pincode nahi lag raha. Kripya sahi 6 digit pincode bhejiye.`,
    pincodeNotServiceable: (p) => `Sorry, pincode ${p} par hum deliver nahi karte. Ek baar check karke sahi pincode bhejiye.`,
    askCity: (p) => `Pincode ${p} kaun se city mein hai?`,
    confirmAddress: (a) => `Naya address confirm kar lein: ${a.line1}${a.landmark ? `, ${a.landmark} ke paas` : ''}${cityPart(a)}, pincode ${a.pincode}. Sahi hai? (haan/nahi)`,
    doneAddress: 'Ho gaya ✅ Address update ho gaya, courier agle round mein phir aayega. Dhanyavaad!',
    confirmPrepaid: 'Aap cash ki jagah online pay karna chahte hain. Order ko online payment par kar dein? Payment link SMS par aayega. (haan/nahi)',
    donePrepaid: 'Ho gaya ✅ Order online payment par switch ho gaya. Payment link SMS par thodi der mein aayega. Pay karne ke baad agle round mein delivery hogi.',
    confirmRto: 'Samajh gaye. Kya delivery cancel karke order seller ko wapas bhej dein? (haan/nahi)',
    doneRto: 'Ho gaya. Order seller ko wapas bhej diya jayega. Takleef ke liye maafi, batane ke liye shukriya.',
    optOut: 'Aapko unsubscribe kar diya gaya hai. Is order ke baare mein ab aapko message nahi aayega.',
    abuseClose: (c) => `Takleef ke liye maafi. Is chat par ab aapko pareshan nahi karenge. Delivery mein madad chahiye to hamari team se sampark karein: ${c}.`,
    noPromise: 'Sorry, main discount ya refund nahi de sakta. Main aapke time par nayi delivery kara sakta hoon, ya order seller ko wapas bhej sakta hoon. Aap kya chahenge?',
    redirect: 'Main sirf aapki delivery mein madad kar sakta hoon. Kab dobara aayein, ya address ya payment mein kuch badalna hai?',
    unclear: 'Sorry, samajh nahi aaya. Kya dobara deliver karein (din aur time batayein), address badlein, online payment karein, ya order wapas bhej dein?',
    askChange: 'Koi baat nahi. Kya badalna hai?',
    reminder: 'Dellivery reminder: aapka order intezaar kar raha hai. Delivery ka din aur time batayein, ya kuch theek karna ho to bataiye. Band karne ke liye STOP likhein.',
    writeFailed: (c) => `Sorry, abhi system busy hai, yeh save nahi ho paya. Hamari team aapse jaldi sampark karegi. Aap ${c} par bhi baat kar sakte hain.`,
    deskWillHelp: (c) => `Ismein hamari team aapki madad karegi aur jaldi sampark karegi. Aap ${c} par bhi baat kar sakte hain.`,
  },
  hi: {
    askDate: 'हम किस दिन आएँ? आज से 3 दिन आगे तक डिलीवरी हो सकती है (रविवार नहीं)।',
    askSlot: (d) => `ठीक है, ${formatDate(d, 'hi')}। कौन सा समय: सुबह (9-12), दोपहर (12-4) या शाम (4-8)?`,
    dateNotAllowed: (d, sun, alt) =>
      `माफ़ कीजिए, ${formatDate(d, 'hi')} को डिलीवरी नहीं हो सकती${sun ? ' (रविवार को डिलीवरी नहीं होती)' : ' (केवल 3 दिन आगे तक बुक हो सकती है)'}। क्या ${join(alt.map((x) => formatDate(x, 'hi')), 'या')} ठीक रहेगा?`,
    confirmReattempt: (d, s) => `ठीक है: ${formatDate(d, 'hi')}, ${slotName(s, 'hi')} में डिलीवरी करेंगे। क्या यह सही है? (हाँ/नहीं)`,
    doneReattempt: (d, s) => `हो गया ✅ आपकी डिलीवरी ${formatDate(d, 'hi')}, ${slotName(s, 'hi')} के लिए बुक है। कृपया नकद तैयार रखें। धन्यवाद!`,
    askAddress: 'कृपया पूरा पता भेजें: मकान/फ्लैट नंबर, गली, लैंडमार्क और 6 अंकों का पिनकोड।',
    askLandmark: 'धन्यवाद। आपके पास कोई लैंडमार्क है (दुकान, मंदिर, ATM)? इससे कूरियर को आसानी होगी।',
    pincodeInvalid: (p) => `"${p}" सही पिनकोड नहीं लगता। कृपया सही 6 अंकों का पिनकोड भेजें।`,
    pincodeNotServiceable: (p) => `माफ़ कीजिए, पिनकोड ${p} पर हम डिलीवरी नहीं करते। कृपया जाँच कर सही पिनकोड भेजें।`,
    askCity: (p) => `पिनकोड ${p} किस शहर में है?`,
    confirmAddress: (a) => `नया पता पुष्टि करें: ${a.line1}${a.landmark ? `, ${a.landmark} के पास` : ''}${cityPart(a)}, पिनकोड ${a.pincode}। क्या यह सही है? (हाँ/नहीं)`,
    doneAddress: 'हो गया ✅ पता अपडेट हो गया है, कूरियर अगले राउंड में फिर आएगा। धन्यवाद!',
    confirmPrepaid: 'आप नकद की जगह ऑनलाइन भुगतान करना चाहते हैं। क्या ऑर्डर को ऑनलाइन भुगतान पर कर दें? भुगतान लिंक SMS पर आएगा। (हाँ/नहीं)',
    donePrepaid: 'हो गया ✅ ऑर्डर ऑनलाइन भुगतान पर बदल दिया गया है। भुगतान लिंक जल्द ही SMS पर आएगा। भुगतान के बाद अगले राउंड में डिलीवरी होगी।',
    confirmRto: 'समझ गए। क्या डिलीवरी रद्द करके ऑर्डर विक्रेता को वापस भेज दें? (हाँ/नहीं)',
    doneRto: 'हो गया। ऑर्डर विक्रेता को वापस भेज दिया जाएगा। असुविधा के लिए खेद है, बताने के लिए धन्यवाद।',
    optOut: 'आपको अनसब्सक्राइब कर दिया गया है। इस ऑर्डर के बारे में अब आपको संदेश नहीं भेजा जाएगा।',
    abuseClose: (c) => `असुविधा के लिए खेद है। इस चैट पर अब आपको परेशान नहीं करेंगे। डिलीवरी में मदद चाहिए तो हमारी टीम से संपर्क करें: ${c}।`,
    noPromise: 'माफ़ कीजिए, मैं छूट या रिफंड नहीं दे सकता। मैं आपके समय पर नई डिलीवरी करवा सकता हूँ, या ऑर्डर विक्रेता को वापस भेज सकता हूँ। आप क्या चाहेंगे?',
    redirect: 'मैं केवल आपकी डिलीवरी में मदद कर सकता हूँ। हम दोबारा कब आएँ, या पते या भुगतान में कुछ बदलना है?',
    unclear: 'माफ़ कीजिए, समझ नहीं आया। क्या दोबारा डिलीवरी करें (दिन और समय बताएँ), पता बदलें, ऑनलाइन भुगतान करें, या ऑर्डर वापस भेज दें?',
    askChange: 'कोई बात नहीं। क्या बदलना है?',
    reminder: 'Dellivery रिमाइंडर: आपका ऑर्डर इंतज़ार कर रहा है। डिलीवरी का दिन और समय बताएँ, या कुछ ठीक करना हो तो बताएँ। बंद करने के लिए STOP लिखें।',
    writeFailed: (c) => `माफ़ कीजिए, अभी सिस्टम व्यस्त है और यह सेव नहीं हो पाया। हमारी टीम जल्द आपसे संपर्क करेगी। आप ${c} पर भी बात कर सकते हैं।`,
    deskWillHelp: (c) => `इसमें हमारी टीम आपकी मदद करेगी और जल्द संपर्क करेगी। आप ${c} पर भी बात कर सकते हैं।`,
  },
  ta: {
    askDate: 'எந்த நாள் வரலாம்? இன்று முதல் 3 நாட்கள் வரை டெலிவரி செய்யலாம் (ஞாயிறு தவிர).',
    askSlot: (d) => `சரி, ${formatDate(d, 'ta')}. எந்த நேரம்: காலை (9-12), மதியம் (12-4) அல்லது மாலை (4-8)?`,
    dateNotAllowed: (d, sun, alt) =>
      `மன்னிக்கவும், ${formatDate(d, 'ta')} அன்று டெலிவரி செய்ய முடியாது${sun ? ' (ஞாயிறு டெலிவரி இல்லை)' : ' (3 நாட்கள் வரை மட்டுமே பதிவு செய்யலாம்)'}. ${join(alt.map((x) => formatDate(x, 'ta')), 'அல்லது')} சரியா?`,
    confirmReattempt: (d, s) => `சரி: ${formatDate(d, 'ta')}, ${slotName(s, 'ta')} டெலிவரி செய்கிறோம். இது சரியா? (ஆம்/இல்லை)`,
    doneReattempt: (d, s) => `முடிந்தது ✅ உங்கள் டெலிவரி ${formatDate(d, 'ta')}, ${slotName(s, 'ta')} பதிவு செய்யப்பட்டது. பணத்தைத் தயாராக வைத்திருங்கள். நன்றி!`,
    askAddress: 'முழு முகவரியை அனுப்புங்கள்: வீடு/பிளாட் எண், தெரு, அடையாளம் (landmark) மற்றும் 6 இலக்க பின்கோடு.',
    askLandmark: 'நன்றி. அருகில் ஏதேனும் அடையாளம் உள்ளதா (கடை, கோவில், ATM)? கூரியருக்கு உதவும்.',
    pincodeInvalid: (p) => `"${p}" சரியான பின்கோடு போல் இல்லை. சரியான 6 இலக்க பின்கோடை அனுப்புங்கள்.`,
    pincodeNotServiceable: (p) => `மன்னிக்கவும், ${p} பின்கோடுக்கு நாங்கள் டெலிவரி செய்வதில்லை. சரிபார்த்து சரியான பின்கோடை அனுப்புங்கள்.`,
    askCity: (p) => `பின்கோடு ${p} எந்த நகரத்தில் உள்ளது?`,
    confirmAddress: (a) => `புதிய முகவரியை உறுதிப்படுத்துகிறேன்: ${a.line1}${a.landmark ? `, ${a.landmark} அருகில்` : ''}${cityPart(a)}, பின்கோடு ${a.pincode}. இது சரியா? (ஆம்/இல்லை)`,
    doneAddress: 'முடிந்தது ✅ முகவரி புதுப்பிக்கப்பட்டது, அடுத்த சுற்றில் கூரியர் மீண்டும் வருவார். நன்றி!',
    confirmPrepaid: 'பணத்திற்குப் பதிலாக ஆன்லைனில் செலுத்த விரும்புகிறீர்கள். ஆர்டரை ஆன்லைன் கட்டணத்திற்கு மாற்றலாமா? கட்டண இணைப்பு SMS-ல் வரும். (ஆம்/இல்லை)',
    donePrepaid: 'முடிந்தது ✅ ஆர்டர் ஆன்லைன் கட்டணத்திற்கு மாற்றப்பட்டது. கட்டண இணைப்பு விரைவில் SMS-ல் வரும். செலுத்திய பின் அடுத்த சுற்றில் டெலிவரி.',
    confirmRto: 'புரிந்தது. டெலிவரியை ரத்து செய்து ஆர்டரை விற்பனையாளருக்குத் திருப்பி அனுப்பலாமா? (ஆம்/இல்லை)',
    doneRto: 'முடிந்தது. ஆர்டர் விற்பனையாளருக்குத் திருப்பி அனுப்பப்படும். சிரமத்திற்கு மன்னிக்கவும், தெரிவித்ததற்கு நன்றி.',
    optOut: 'நீங்கள் விலக்கப்பட்டீர்கள். இந்த ஆர்டர் பற்றி இனி உங்களுக்கு செய்தி அனுப்ப மாட்டோம்.',
    abuseClose: (c) => `சிரமத்திற்கு மன்னிக்கவும். இந்த அரட்டையில் இனி உங்களைத் தொந்தரவு செய்ய மாட்டோம். டெலிவரிக்கு உதவி தேவைப்பட்டால் எங்கள் குழுவைத் தொடர்பு கொள்ளுங்கள்: ${c}.`,
    noPromise: 'மன்னிக்கவும், தள்ளுபடி அல்லது பணத்திருப்பம் வழங்க முடியாது. உங்களுக்கு வசதியான நேரத்தில் மீண்டும் டெலிவரி செய்யலாம், அல்லது ஆர்டரை விற்பனையாளருக்குத் திருப்பி அனுப்பலாம். எது வேண்டும்?',
    redirect: 'உங்கள் டெலிவரிக்கு மட்டுமே என்னால் உதவ முடியும். மீண்டும் எப்போது வரலாம், அல்லது முகவரி அல்லது கட்டணத்தில் ஏதேனும் மாற்றம் உள்ளதா?',
    unclear: 'மன்னிக்கவும், புரியவில்லை. மீண்டும் டெலிவரி செய்யலாமா (நாள், நேரம் சொல்லுங்கள்), முகவரியை மாற்றலாமா, ஆன்லைனில் செலுத்தலாமா, அல்லது ஆர்டரைத் திருப்பி அனுப்பலாமா?',
    askChange: 'பரவாயில்லை. எதை மாற்ற வேண்டும்?',
    reminder: 'Dellivery நினைவூட்டல்: உங்கள் ஆர்டர் காத்திருக்கிறது. டெலிவரிக்கான நாள், நேரத்தைச் சொல்லுங்கள், அல்லது ஏதேனும் சரிசெய்ய வேண்டுமா என்று சொல்லுங்கள். நிறுத்த STOP என அனுப்புங்கள்.',
    writeFailed: (c) => `மன்னிக்கவும், இப்போது அமைப்பு பிஸியாக உள்ளது, இதைச் சேமிக்க முடியவில்லை. எங்கள் குழு விரைவில் உங்களைத் தொடர்பு கொள்ளும். ${c} என்ற எண்ணிலும் தொடர்பு கொள்ளலாம்.`,
    deskWillHelp: (c) => `இதில் எங்கள் குழு உங்களுக்கு உதவும், விரைவில் தொடர்பு கொள்ளும். ${c} மூலமும் தொடர்பு கொள்ளலாம்.`,
  },
};

/** Opening for "cash not ready" when the brand does not let the agent move orders to online payment. */
const OPENING_COD_NO_PREPAID: Record<Lang, (c: Ctx) => string> = {
  en: (c) => `Hi ${c.name}, this is Dellivery. Cash wasn't ready for your ${c.brand} order today. When should we come again? (e.g. "tomorrow evening")`,
  hinglish: (c) => `Namaste ${c.name}, Dellivery se. Aaj aapke ${c.brand} order ke liye cash ready nahi tha. Kab dobara aayein? (jaise "kal shaam")`,
  hi: (c) => `नमस्ते ${c.name}, Dellivery से। आज आपके ${c.brand} ऑर्डर के लिए नकद तैयार नहीं था। हम दोबारा कब आएँ? (जैसे "कल शाम")`,
  ta: (c) => `வணக்கம் ${c.name}, Dellivery-யிலிருந்து. இன்று உங்கள் ${c.brand} ஆர்டருக்கு பணம் தயாராக இல்லை. மீண்டும் எப்போது வரலாம்? (எ.கா. "நாளை மாலை")`,
};

export function openingFor(lang: Lang, reason: ReasonCode, c: Ctx, prepaidAllowed: boolean): string {
  return reason === 'COD_NOT_READY' && !prepaidAllowed ? OPENING_COD_NO_PREPAID[lang](c) : opening(lang, reason, c);
}

/** The templates are friendly. A formal brand gets these swaps and no emoji. Hindi and Tamil already use the respectful forms. */
const FORMAL: Record<Lang, Array<[RegExp, string]>> = {
  en: [[/^Hi /, 'Dear '], [/^Got it: /, 'Thank you. '], [/^No problem\. /, 'Certainly. '], [/^Sorry, I didn't get that\./, 'We apologise, that was not clear.'], [/^Sorry, I can't/, 'We regret that we cannot'], [/\bI can arrange\b/, 'We can arrange']],
  hinglish: [[/^Theek hai: /, 'Dhanyavaad. '], [/^Sorry, /, 'Kshama karein, '], [/^Koi baat nahi\. /, 'Ji, zaroor. ']],
  hi: [[/^कोई बात नहीं। /, 'जी, ज़रूर। ']],
  ta: [[/^பரவாயில்லை\. /, 'நிச்சயமாக. ']],
};

export function applyTone(text: string, lang: Lang, tone: 'friendly' | 'formal'): string {
  if (tone === 'friendly') return text;
  const out = FORMAL[lang].reduce((t, [from, to]) => t.replace(from, to), text.replace(/ ?✅/g, lang === 'hi' ? '।' : '.'));
  // "Got it: we'll ..." became "Thank you. we'll ...": the new sentence needs a capital.
  return out.replace(/^((?:Thank you|Certainly|Dhanyavaad|Ji, zaroor)\. )([a-z])/, (_, start: string, c: string) => start + c.toUpperCase());
}

/** ", Pune", unless the customer already typed the city as part of the address. */
function cityPart(a: { line1: string; city: string }): string {
  return a.line1.toLowerCase().includes(a.city.toLowerCase()) ? '' : `, ${a.city}`;
}
