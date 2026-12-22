import type { TmsClient } from '../tms/client.js';
import type { NdrEvent } from '../tms/types.js';
import { checkReattemptDate, nextDates, slotIsOver, soonestSlot, todayIST, addDays } from '../lib/time.js';
import type { Conversation, EventType, PendingAction } from './conversation.js';
import { detectLanguage, openingLanguage, type Lang } from './lang.js';
import type { LlmContext, LlmUsage } from './llm.js';
import { redactSecrets } from '../privacy.js';
import { applyTone, formatDate, MSG, openingFor } from './messages.js';
import { brandConfig, brandLanguage, type ActionType, type BrandConfig } from './brands.js';
import { cityForPincode, cityReply, findCity } from './city.js';
import { asciiDigits } from './pii.js';
import { changeHouseNumber, courierNote, EXTRA, isLocation, wantsLanguage } from './extras.js';
import { answer, NEXT, SHORT } from './questions.js';
import { endsWithYes, isValidPincodeFormat, parseAddress, readEmoji, stillWants, startsWithNo, startsWithYes, understandByRules, type Understanding } from './rules.js';
import { writeOptOut, writeOutcome } from './writeback.js';

export interface EngineDeps {
  tms: TmsClient;
  llm: (text: string, ctx: LlmContext) => Promise<{ result: Understanding; usage: LlmUsage } | null>;
  opsContact: string;
  brand?: (name: string) => BrandConfig; // defaults to config/brands.json
  now?: () => Date;
}

export interface Step {
  replies: string[];
  events: Array<{ type: EventType; detail: Record<string, unknown> }>;
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Longer than any real reply; keeps a pasted wall of text cheap to read. */
export const MAX_CHARS = 1000;
const FINAL_STATES = new Set(['opted_out', 'resolved']);

export function newConversation(id: string, ndr: NdrEvent, source: Conversation['source'], now = new Date(), brand = brandConfig): Conversation {
  return {
    id,
    awb: ndr.awb,
    ndrId: ndr.ndr_id,
    brand: ndr.brand,
    city: ndr.address.city,
    pincode: ndr.address.pincode,
    paymentMode: ndr.payment_mode,
    codAmount: ndr.cod_amount,
    items: (ndr.items ?? []).map((i) => (i.qty > 1 ? `${i.name} x${i.qty}` : i.name)),
    reason: ndr.reason_code,
    customerName: ndr.customer.name.split(' ')[0] ?? 'there',
    language: brandLanguage(brand(ndr.brand), openingLanguage(ndr.customer.preferred_language, ndr.address.city)),
    state: 'awaiting_reply',
    draft: {},
    pending: null,
    outcome: null,
    lastQuestion: 'opening',
    unclearCount: 0,
    remindersSent: 0,
    humanTakeover: false,
    llmInputTokens: 0,
    llmOutputTokens: 0,
    createdAt: now.toISOString(),
    lastCustomerAt: null,
    lastAgentAt: null,
    resolvedAt: null,
    source,
  };
}

export function openingMessage(conv: Conversation, brand = brandConfig): string {
  const cfg = brand(conv.brand);
  const text = openingFor(conv.language, conv.reason, { name: conv.customerName, brand: conv.brand }, cfg.allowed_actions.includes('prepaid'));
  return applyTone(text, conv.language, cfg.tone);
}

/**
 * Handles one customer message: understand it, apply the rules of the brief,
 * write to the TMS when the customer has confirmed, and return the replies.
 * The LLM only classifies; every decision and every reply is made here, in code.
 */
export async function handleCustomerMessage(conv: Conversation, rawText: string, deps: EngineDeps): Promise<Step> {
  // Secrets go first, so nothing after this line (rules, LLM, TMS) can see them.
  const { text: noSecrets, found: hadSecret } = redactSecrets(rawText.slice(0, MAX_CHARS));
  const text = readEmoji(asciiDigits(noSecrets));
  const now = deps.now?.() ?? new Date();
  const step: Step = { replies: [], events: [] };
  const cfg = (deps.brand ?? brandConfig)(conv.brand);
  const say = (msg: string, question: string) => {
    step.replies.push(applyTone(msg, conv.language, cfg.tone));
    conv.lastQuestion = question;
  };
  const ev = (type: EventType, detail: Record<string, unknown> = {}) => step.events.push({ type, detail });

  conv.lastCustomerAt = now.toISOString();

  // Legal: after STOP we never send anything again. A desk takeover silences the bot.
  // STOP still counts while a person has the chat, so the opt-out always reaches the TMS.
  if (conv.state === 'opted_out') return step;
  if (conv.humanTakeover && understandByRules(text, { todayWeekday: 0, awaitingConfirm: false, awaitingPincode: false })?.intent !== 'stop') return step;

  // A bare city name ("Nagpur") says nothing about the language.
  const detected = conv.lastQuestion === 'ask_city' || isLocation(text) ? null : detectLanguage(text);
  // A customer who asked for a language keeps it, unless they switch to the Hindi or Tamil script themselves.
  if (detected && (!conv.languageFixed || detected === 'hi' || detected === 'ta')) conv.language = brandLanguage(cfg, detected);
  const asked = wantsLanguage(text);
  if (asked) {
    conv.language = brandLanguage(cfg, asked);
    conv.languageFixed = true;
  }
  const L: Lang = conv.language;
  const m = MSG[L];

  const todayWeekday = new Date(`${todayIST(now)}T00:00:00Z`).getUTCDay();
  let u = understandByRules(text, {
    todayWeekday,
    today: todayIST(now),
    awaitingConfirm: conv.state === 'awaiting_confirm',
    awaitingPincode: conv.lastQuestion === 'ask_pincode',
    awaitingDay: conv.lastQuestion === 'ask_date' || (conv.lastQuestion === 'opening' && conv.reason !== 'ADDRESS_ISSUE'),
    awaitingAddress: waitsForAddress(conv),
  });
  // "Change flat to 5" keeps the rest of the address we already have.
  const line1 = conv.state === 'resolved' ? undefined : changeHouseNumber(text, conv.draft.line1);
  if (line1) u = { intent: 'address', line1, source: 'rules' };
  if (!u && waitsForAddress(conv) && /^\s*(near|opp(osite)?|behind|next to)\b|\bke paas\s*$|के पास\s*$|அருகில்\s*$/i.test(text)) u = { intent: 'address', landmark: parseAddress(text).landmark, source: 'rules' };
  // "Call before coming" goes to the courier with the booking.
  const note = u?.intent === 'address' || u?.intent === 'stop' || u?.intent === 'abuse' ? undefined : courierNote(text);
  if (note && conv.state !== 'resolved') {
    conv.draft.note = note;
    ev('COURIER_NOTE', { note });
    if (conv.pending?.type === 'reattempt') {
      conv.pending.note = note;
      if (startsWithYes(text) && u?.intent !== 'reattempt') u = { intent: 'yes', source: 'rules' };
    }
  }
  if (note && (!u || u.intent === 'question')) u = { intent: 'question', topic: 'note', source: 'rules' };
  // "Any time is fine" about our offer accepts it.
  if (u?.soonest && conv.pending?.type === 'reattempt' && u.dayOffset === undefined && !u.slot && (startsWithYes(text) || /\b(fine|ok|okay|good|works|chalega)\b/i.test(text))) u = { intent: 'yes', source: 'rules' };
  // "Cash is ready", "no, I want it": drops the offer to pay online or cancel.
  if ((!u || u.intent === 'no') && (conv.pending?.type === 'prepaid' || conv.pending?.type === 'rto') && stillWants(text)) {
    conv.pending = null;
    conv.state = 'collecting';
    conv.lastQuestion = 'ask_date';
    u = { intent: 'yes', source: 'rules' };
  }
  // "Wrong flat" after we read the address back, without the right one.
  if (u?.intent === 'address' && conv.pending?.type === 'address' && !u.line1 && !u.pincode && !u.landmark) u = { intent: 'no', source: 'rules' };
  // "No evening" when evening is what we offered: that is a plain no.
  if (u?.intent === 'reattempt' && conv.pending?.type === 'reattempt' && startsWithNo(text) && sameRequest(conv.pending, u, now)) u = { intent: 'no', source: 'rules' };
  if (u?.dayRefused && conv.state !== 'resolved') {
    conv.draft.dayOffset = undefined;
    conv.pending = null;
    conv.state = 'collecting';
  }
  if (u?.soonest) {
    const free = soonestSlot(now, u.dayOffset === undefined ? undefined : addDays(todayIST(now), u.dayOffset), u.slot);
    if (free) u = { ...u, dayOffset: (Date.parse(free.date) - Date.parse(todayIST(now))) / 86_400_000, slot: free.slot };
  }
  if (hadSecret && !u) u = { intent: 'question', topic: 'secret', source: 'rules' };
  // The city: the answer to our question, or a correction of the address we read back.
  if (conv.draft.line1 && conv.draft.pincode && (!u || u.intent === 'no' || (u.intent === 'address' && !u.pincode))) {
    const city = conv.lastQuestion === 'ask_city' && !u ? cityReply(text) : ['ask_city', 'confirm_address', 'ask_change'].includes(conv.lastQuestion) ? findCity(text) : undefined;
    if (city) {
      conv.draft.city = city;
      u = { intent: 'address', source: 'rules' };
    }
  }
  // Day or time still missing, counting what the customer already told us ("tomorrow", then "evening").
  const day = u?.dayOffset ?? conv.draft.dayOffset;
  const slot = u?.slot ?? conv.draft.slot;
  const partial = u?.intent === 'reattempt' && (day === undefined || slot === undefined);
  if (!u || partial) {
    const llm = await deps.llm(text, {
      reason: conv.reason,
      pendingAction: conv.pending?.type ?? null,
      lastQuestion: conv.lastQuestion,
      todayWeekday: WEEKDAY_NAMES[todayWeekday],
    });
    if (llm) {
      conv.llmInputTokens += llm.usage.inputTokens;
      conv.llmOutputTokens += llm.usage.outputTokens;
      if (partial && u && llm.result.intent === 'reattempt') {
        // Keep what the rules were sure of; let the LLM fill the gaps.
        u = { ...u, dayOffset: day ?? llm.result.dayOffset, slot: slot ?? llm.result.slot, source: 'llm' };
      } else if (!partial) {
        u = llm.result;
      }
    }
    u ??= { intent: 'unclear', source: 'rules' };
  }
  ev('UNDERSTOOD', { intent: u.intent, topic: u.topic, source: u.source, language: L, dayOffset: u.dayOffset, slot: u.slot });

  if (conv.state === 'awaiting_reply') conv.state = 'collecting';
  if (u.intent !== 'unclear') conv.unclearCount = 0; // three in a row, not three in a whole chat
  if (hadSecret && u.topic !== 'secret' && !['stop', 'abuse'].includes(u.intent)) say(answer('secret', L, conv, { contact: deps.opsContact, onlineAllowed: false }), conv.lastQuestion);
  if (conv.state === 'resolved' && !['stop', 'abuse'].includes(u.intent)) {
    // Already done: do not write again. Repeat the confirmation of what we did.
    // A question still gets its answer, unless what we booked is the answer.
    const wants = ['reattempt', 'address', 'prepaid', 'rto', 'no'].includes(u.intent) || u.topic === 'note';
    if (wants && !(!u.dayRefused && conv.outcome?.type === u.intent && sameRequest(conv.outcome, u, now))) {
      ev('HANDED_OFF', { reason: 'change_after_booking', wants: u.intent });
      say(SHORT[L].settled(deps.opsContact), 'done');
    } else if (u.intent === 'question' && !['where', 'why', 'when', 'amount', 'how_to_pay', 'my_address'].includes(u.topic ?? 'other')) say(answerFor(u, conv, cfg, deps), 'done');
    else if (conv.outcome) say(doneMessage(conv.outcome, L, conv.paymentMode), 'done');
    return step;
  }

  // "Yes, cancel it" after "shall we cancel?" is the answer, not a new request to confirm again.
  // So is "around 6 pm ok" after "tomorrow evening (4-8pm)?".
  const agrees = startsWithYes(text) || (u.intent === 'reattempt' && endsWithYes(text));
  if (conv.pending?.type === u.intent && u.intent !== 'address' && agrees && sameRequest(conv.pending, u, now)) u = { ...u, intent: 'yes' };

  // The brand has not cleared the agent to do this, so a person decides.
  const deskOnly = (action: ActionType) => {
    if (cfg.allowed_actions.includes(action)) return false;
    conv.state = 'handed_off';
    conv.pending = null;
    ev('HANDED_OFF', { reason: 'not_allowed_for_brand', action });
    say(m.deskWillHelp(deps.opsContact), 'none');
    return true;
  };
  if ((u.intent === 'reattempt' || u.intent === 'address' || u.intent === 'prepaid' || u.intent === 'rto') && deskOnly(u.intent)) return step;

  switch (u.intent) {
    case 'stop': {
      const ok = await writeOptOut(deps.tms, conv.ndrId, conv.awb);
      conv.state = 'opted_out';
      conv.pending = null;
      ev('OPTED_OUT', { tmsConfirmed: ok });
      say(m.optOut, 'none');
      return step;
    }
    case 'abuse':
      conv.state = 'closed';
      conv.pending = null;
      ev('CLOSED', { reason: 'abuse' });
      say(m.abuseClose(deps.opsContact), 'none');
      return step;
    case 'discount':
      say(m.noPromise, 'no_promise');
      return step;
    case 'off_topic':
      say(m.redirect, 'redirect');
      return step;
    case 'rto':
      return propose(conv, { type: 'rto', reason: rtoReason(text) }, m.confirmRto, step, say);
    case 'prepaid':
      return propose(conv, { type: 'prepaid' }, m.confirmPrepaid, step, say);
    case 'yes':
      if (conv.pending) return execute(conv, deps, step, say, ev);
      if (conv.lastQuestion === 'ask_city') {
        say(m.askCity(conv.draft.pincode ?? ''), 'ask_city');
        return step;
      }
      // We are waiting for an address or pincode: "yes" doesn't answer that, so ask again.
      if (conv.lastQuestion === 'ask_pincode' || conv.lastQuestion === 'ask_address') {
        say(nextQuestion(conv, now), conv.lastQuestion);
        return step;
      }
      if (conv.lastQuestion === 'opening' && conv.reason === 'ADDRESS_ISSUE') {
        say(m.askAddress, 'ask_address');
        return step;
      }
      // "Yes" to the opening of a refused/COD case means "I still want it".
      say(m.askDate, 'ask_date');
      return step;
    case 'no':
      if (conv.pending) {
        conv.pending = null;
        conv.state = 'collecting';
        say(m.askChange, 'ask_change');
        return step;
      }
      // "Do you still want it?" - "No"
      if (conv.reason === 'CUSTOMER_REFUSED' && conv.lastQuestion === 'opening') {
        if (deskOnly('rto')) return step;
        return propose(conv, { type: 'rto', reason: 'Customer does not want the order' }, m.confirmRto, step, say);
      }
      say(m.unclear, 'unclear');
      return step;
    case 'question': {
      // Answer, then ask again whatever we were waiting for. lastQuestion stays, so the next reply is read correctly.
      const waiting = conv.lastQuestion;
      if (u.topic === 'team') {
        conv.pending = null;
        conv.state = 'handed_off';
        ev('HANDED_OFF', { reason: 'needs_a_person' });
        say(answerFor(u, conv, cfg, deps), waiting);
        return step;
      }
      if (u.topic === 'later') {
        say(answerFor(u, conv, cfg, deps), waiting);
        return step;
      }
      if (u.topic === 'location') {
        const address = conv.pending === null || conv.pending.type === 'address';
        if (address) conv.pending = null;
        if (address) conv.state = 'collecting';
        say(answerFor(u, conv, cfg, deps), address ? 'ask_address' : waiting);
        return step;
      }
      if (u.topic === 'same_address' && (conv.pending === null || conv.pending.type === 'address')) {
        conv.pending = null;
        conv.state = 'collecting';
        conv.draft = { dayOffset: conv.draft.dayOffset, slot: conv.draft.slot, note: conv.draft.note };
        say(`${EXTRA[L].same_address} ${m.askDate}`, 'ask_date');
        return step;
      }
      const reply = u.topic === 'note' ? (conv.pending?.type === 'address' || conv.pending?.type === 'prepaid' || waitsForAddress(conv) ? EXTRA[L].noted : EXTRA[L].note[note!]) : answerFor(u, conv, cfg, deps);
      if (conv.pending) {
        say(reply, waiting);
        say(confirmQuestion(conv.pending, L), waiting);
      } else {
        const next = conv.state === 'handed_off' || conv.state === 'closed' ? '' : nextQuestion(conv, now);
        // Some answers already ask for the next step themselves.
        const done = !next || (u.topic === 'my_address' && next === m.askAddress);
        say(done ? reply : `${reply} ${next}`, waiting);
      }
      return step;
    }
    case 'address':
      // "Can I change my address?": whatever we asked before no longer waits for a yes.
      if (!u.line1 && !u.pincode && !conv.draft.line1) {
        conv.pending = null;
        conv.state = 'collecting';
      }
      return handleAddress(conv, u, deps, step, say, ev);
    case 'reattempt':
      return handleReattempt(conv, u, now, step, say);
    case 'unclear':
    default:
      conv.unclearCount += 1;
      if (conv.unclearCount >= 3) {
        conv.state = 'handed_off';
        ev('HANDED_OFF', { reason: 'repeated_unclear' });
        say(m.deskWillHelp(deps.opsContact), 'none');
        return step;
      }
      // Something exact is waiting: ask that again, instead of starting over.
      if (conv.pending) {
        const waiting = conv.lastQuestion;
        say(SHORT[L].retry, waiting);
        say(confirmQuestion(conv.pending, L), waiting);
      } else if (['ask_slot', 'ask_address', 'ask_pincode', 'ask_city'].includes(conv.lastQuestion)) {
        say(`${SHORT[L].retry} ${nextQuestion(conv, now)}`, conv.lastQuestion);
      } else say(m.unclear, 'unclear');
      return step;
  }
}

/** Does this message ask for exactly what is waiting to be confirmed? */
function sameRequest(pending: PendingAction, u: Understanding, now: Date): boolean {
  if (pending.type !== 'reattempt') return true;
  const day = u.dayOffset === undefined ? null : checkReattemptDate(u.dayOffset, now);
  return (!day || (day.ok && day.date === pending.date)) && (!u.slot || u.slot === pending.slot);
}

function answerFor(u: Understanding, conv: Conversation, cfg: BrandConfig, deps: EngineDeps): string {
  return answer(u.topic ?? 'other', conv.language, conv, { contact: deps.opsContact, onlineAllowed: cfg.allowed_actions.includes('prepaid') });
}

function confirmQuestion(p: PendingAction, lang: Lang): string {
  const m = MSG[lang];
  switch (p.type) {
    case 'reattempt':
      return m.confirmReattempt(p.date, p.slot);
    case 'address':
      return m.confirmAddress({ ...p.address, landmark: p.address.landmark ?? '' });
    case 'prepaid':
      return m.confirmPrepaid;
    case 'rto':
      return m.confirmRto;
  }
}

/** What we still need from the customer, asked again after answering their question. */
function nextQuestion(conv: Conversation, now: Date): string {
  const m = MSG[conv.language];
  const q = conv.lastQuestion;
  if (q === 'ask_slot') return m.askSlot(addDaysSafe(conv, now));
  if (q === 'ask_city') return m.askCity(conv.draft.pincode ?? '');
  if (q === 'ask_pincode' && conv.draft.line1) return EXTRA[conv.language].askPincode;
  if (q === 'ask_address' || q === 'ask_pincode' || (q === 'opening' && conv.reason === 'ADDRESS_ISSUE')) return m.askAddress;
  if (q === 'opening' && conv.reason === 'CUSTOMER_REFUSED') return NEXT[conv.language].wanted;
  return NEXT[conv.language].again;
}

const waitsForAddress = (conv: Conversation) =>
  ['ask_address', 'ask_pincode'].includes(conv.lastQuestion) || (conv.lastQuestion === 'opening' && conv.reason === 'ADDRESS_ISSUE');

function addDaysSafe(conv: Conversation, now: Date): string {
  const c = checkReattemptDate(conv.draft.dayOffset ?? 1, now);
  return c.date;
}

function rtoReason(text: string): string {
  return /order|ordered|ऑर्डर|ஆர்டர்/i.test(text) ? 'Customer says not ordered' : 'Customer does not want the order';
}

function propose(conv: Conversation, action: PendingAction, question: string, step: Step, say: (m: string, q: string) => void): Step {
  conv.pending = action;
  conv.state = 'awaiting_confirm';
  say(question, `confirm_${action.type}`);
  return step;
}

function handleReattempt(conv: Conversation, u: Understanding, now: Date, step: Step, say: (m: string, q: string) => void): Step {
  const m = MSG[conv.language];
  if (u.dayOffset !== undefined) conv.draft.dayOffset = u.dayOffset;
  if (u.slot) conv.draft.slot = u.slot;

  if (conv.draft.dayOffset === undefined) {
    say(m.askDate, 'ask_date');
    return step;
  }
  const check = checkReattemptDate(conv.draft.dayOffset, now);
  if (!check.ok) {
    conv.draft.dayOffset = undefined;
    say(m.dateNotAllowed(check.date, check.reason === 'sunday', check.alternatives), 'ask_date');
    return step;
  }
  if (!conv.draft.slot) {
    say(m.askSlot(check.date), 'ask_slot');
    return step;
  }
  if (slotIsOver(check.date, conv.draft.slot, now)) {
    conv.draft.dayOffset = undefined;
    conv.pending = null;
    conv.state = 'collecting';
    const or = { en: ' or ', hinglish: ' ya ', hi: ' या ', ta: ' அல்லது ' }[conv.language];
    say(SHORT[conv.language].timePassed(nextDates(now).map((d) => formatDate(d, conv.language)).join(or)), 'ask_date');
    return step;
  }
  const note = conv.draft.note;
  const question = m.confirmReattempt(check.date, conv.draft.slot);
  return propose(conv, { type: 'reattempt', date: check.date, slot: conv.draft.slot, ...(note && { note }) }, note ? `${EXTRA[conv.language].note[note]} ${question}` : question, step, say);
}

async function handleAddress(
  conv: Conversation,
  u: Understanding,
  deps: EngineDeps,
  step: Step,
  say: (m: string, q: string) => void,
  ev: (t: EventType, d?: Record<string, unknown>) => void,
): Promise<Step> {
  const m = MSG[conv.language];
  // A bare pincode reply corrects the address we are already building.
  if (u.line1) conv.draft.line1 = u.line1;
  if (u.landmark) conv.draft.landmark = u.landmark;
  if (u.pincode) {
    if (u.pincode !== conv.draft.pincode) conv.draft.city = undefined;
    conv.draft.pincode = u.pincode;
  }
  if (conv.pending?.type === 'address' && !u.line1) {
    conv.draft.line1 ??= conv.pending.address.line1;
    conv.draft.landmark ??= conv.pending.address.landmark;
  }

  if (!conv.draft.line1) {
    say(m.askAddress, 'ask_address');
    return step;
  }
  const pin = conv.draft.pincode;
  if (!pin || !isValidPincodeFormat(pin)) {
    conv.state = 'collecting';
    conv.pending = null;
    if (pin) say(m.pincodeInvalid(pin), 'ask_pincode');
    else say(EXTRA[conv.language].askPincode, 'ask_pincode');
    conv.draft.pincode = undefined;
    return step;
  }
  try {
    const res = await deps.tms.checkPincode(pin);
    ev('PINCODE_CHECKED', { pincode: pin, serviceable: res.serviceable });
    if (!res.valid || !res.serviceable) {
      conv.state = 'collecting';
      conv.pending = null;
      conv.draft.pincode = undefined;
      say(m.pincodeNotServiceable(pin), 'ask_pincode');
      return step;
    }
  } catch {
    // Could not check right now; the TMS will still reject an unserviceable pincode on write.
    ev('PINCODE_CHECKED', { pincode: pin, error: true });
  }
  const city = conv.draft.city ?? cityForPincode(pin, conv);
  if (!city) {
    conv.state = 'collecting';
    conv.pending = null;
    say(m.askCity(pin), 'ask_city');
    return step;
  }
  const address = { line1: conv.draft.line1, landmark: conv.draft.landmark ?? '', city, pincode: pin };
  return propose(conv, { type: 'address', address }, m.confirmAddress(address), step, say);
}

async function execute(
  conv: Conversation,
  deps: EngineDeps,
  step: Step,
  say: (m: string, q: string) => void,
  ev: (t: EventType, d?: Record<string, unknown>) => void,
): Promise<Step> {
  const m = MSG[conv.language];
  const action = conv.pending!;
  ev('TMS_WRITE_ATTEMPT', { action: action.type });
  const res = await writeOutcome(deps.tms, conv.ndrId, conv.awb, action);

  if (res.ok) {
    ev(res.reconciled ? 'TMS_WRITE_RECONCILED' : 'TMS_WRITE_OK', { action: action.type, idempotencyKey: res.key, status: res.shipment?.status });
    conv.outcome = action;
    conv.pending = null;
    conv.state = 'resolved';
    conv.resolvedAt = (deps.now?.() ?? new Date()).toISOString();
    ev('RESOLVED', { outcome: action.type });
    say(doneMessage(action, conv.language, conv.paymentMode), 'done');
    return step;
  }

  if (res.kind === 'rejected') {
    ev('TMS_WRITE_REJECTED', { action: action.type, code: res.code });
    conv.pending = null;
    conv.state = 'collecting';
    if (res.code === 'NOT_SERVICEABLE' && action.type === 'address') {
      conv.draft.pincode = undefined;
      say(m.pincodeNotServiceable(action.address.pincode), 'ask_pincode');
      return step;
    }
    if (res.code === 'BAD_DATE' && action.type === 'reattempt') {
      conv.draft.dayOffset = undefined;
      say(m.askDate, 'ask_date');
      return step;
    }
  } else {
    ev('TMS_WRITE_FAILED', { action: action.type, message: res.message });
  }
  // TMS down or an unexpected rejection: hand to the desk with the outcome kept for them.
  conv.state = 'handed_off';
  ev('HANDED_OFF', { reason: 'tms_write_failed', action });
  say(m.writeFailed(deps.opsContact), 'none');
  return step;
}

export function doneMessage(action: PendingAction, lang: Lang, paymentMode = 'COD'): string {
  const m = MSG[lang];
  switch (action.type) {
    case 'reattempt':
      // Nothing to pay the courier on a prepaid order.
      return m.doneReattempt(action.date, action.slot).replace(EXTRA[lang].cashLine, (line) => (paymentMode === 'COD' ? line : ''));
    case 'address':
      return m.doneAddress;
    case 'prepaid':
      return m.donePrepaid;
    case 'rto':
      return m.doneRto;
  }
}

export const isFinal = (conv: Conversation) => FINAL_STATES.has(conv.state);
