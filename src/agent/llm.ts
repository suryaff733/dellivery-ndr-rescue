import { config } from '../config.js';
import { maskPii, unmask } from './pii.js';
import { TOPICS, type Topic } from './questions.js';
import type { Intent, Understanding } from './rules.js';
import type { ReasonCode, Slot } from '../tms/types.js';

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface LlmContext {
  reason: ReasonCode;
  pendingAction: string | null; // what we last asked the customer to confirm, if anything
  lastQuestion: string; // a label like 'ask_slot', never the message text (it can contain PII)
  todayWeekday: string; // e.g. "Tuesday"
}

const LLM_TOPICS: readonly string[] = [...TOPICS, 'help', 'later', 'sorry'];
const INTENTS: Intent[] = ['stop', 'abuse', 'discount', 'off_topic', 'rto', 'prepaid', 'address', 'reattempt', 'question', 'yes', 'no', 'unclear'];

const SYSTEM = `You classify ONE customer chat message for an Indian courier's failed-delivery desk.
The customer may write English, Hinglish (Hindi in Roman script), Hindi (Devanagari) or Tamil.
Numbers are masked as [N1], [N2]...; copy placeholders exactly, never invent digits.

Return JSON only. Intents:
- stop: asks to stop messages / unsubscribe / opt out
- abuse: insults, swearing, angry abuse
- discount: asks for discount, refund, cashback, free delivery, any price change
- off_topic: unrelated to the delivery (cricket, politics, restaurants, shopping advice, jokes...)
- rto: did not order it, does not want it, wants it returned or cancelled
- prepaid: wants to pay online / UPI / card instead of cash, or asks if they can pay some way other than cash
- address: gives a new or corrected address or pincode
- reattempt: gives a day and/or time for delivery
- question: asks about their order, the delivery, the courier, or who/what is chatting with them, without giving a day, address or decision. Set topic: greeting, thanks, identity (who are you), safe (is this genuine), order (which order, which product), amount (how much to pay), fee (extra or return charges), how_to_pay, where (where is it, status), why (why it failed), when (when can you come, which times), my_address (which address you have), call (wants a call, a phone number or a human), team (already received it, already paid, damaged or wrong product, wants to collect it from the hub), sorry (complains that nobody came or called, or shares bad personal news), later (busy now, will answer later), help (asks what they can do, or did not understand), other (any other delivery question, such as ID proof, change for cash or being away from home)
- yes: agrees / confirms what the agent asked
- no: disagrees / says it is wrong
- unclear: anything else
Fields: day_offset = days from today (0 today, 1 tomorrow, 2 day after tomorrow); for a weekday name compute it from today's weekday.
slot: morning (before 12), afternoon (12-4), evening (after 4). For address: line1 = house/flat, street, area (no landmark, no pincode); landmark = the "near X" place without the word near; pincode = the placeholder holding the pincode.`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    intent: { type: 'STRING', enum: INTENTS },
    topic: { type: 'STRING', enum: LLM_TOPICS, nullable: true },
    day_offset: { type: 'INTEGER', nullable: true },
    slot: { type: 'STRING', enum: ['morning', 'afternoon', 'evening'], nullable: true },
    line1: { type: 'STRING', nullable: true },
    landmark: { type: 'STRING', nullable: true },
    pincode: { type: 'STRING', nullable: true },
  },
  required: ['intent'],
};

/**
 * Asks Gemini to understand a message the rules could not. Only masked text and
 * non-personal context are sent. Returns null if the LLM is unavailable,
 * so the caller can fall back to "unclear" instead of failing the conversation.
 */
export async function understandByLlm(
  text: string,
  ctx: LlmContext,
  fetchImpl: typeof fetch = fetch,
): Promise<{ result: Understanding; usage: LlmUsage } | null> {
  if (!config.geminiApiKey) return null;
  const masked = maskPii(text);

  const prompt = `Failed-delivery reason: ${ctx.reason}
Agent is waiting for confirmation of: ${ctx.pendingAction ?? 'nothing'}
Agent last asked: ${ctx.lastQuestion}
Today is ${ctx.todayWeekday}.
Customer message: "${masked.text}"`;

  // Rate limited (429) or "high demand" (503): waiting would keep the customer hanging, so ask the backup model at once.
  for (const model of new Set([config.geminiModel, config.geminiFallbackModel].filter(Boolean))) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const out = await callOnce(url, prompt, masked.tokens, fetchImpl);
    if (out !== 'retry') return out;
  }
  return null;
}

async function callOnce(
  url: string,
  prompt: string,
  tokens: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<{ result: Understanding; usage: LlmUsage } | null | 'retry'> {
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.geminiApiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: SCHEMA,
          thinkingConfig: { thinkingLevel: 'minimal' },
        },
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (res.status === 429 || res.status >= 500) return 'retry';
    if (!res.ok) return 'retry'; // e.g. 404 when a model is retired
    const body = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const raw = body.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!raw) return null;
    const out = JSON.parse(raw) as {
      intent: Intent;
      topic?: Topic | null;
      day_offset?: number | null;
      slot?: Slot | null;
      line1?: string | null;
      landmark?: string | null;
      pincode?: string | null;
    };
    const intent = INTENTS.includes(out.intent) ? out.intent : 'unclear';
    return {
      result: {
        intent,
        source: 'llm',
        topic: intent === 'question' ? (out.topic && LLM_TOPICS.includes(out.topic) ? out.topic : 'other') : undefined,
        dayOffset: typeof out.day_offset === 'number' ? out.day_offset : undefined,
        slot: out.slot ?? undefined,
        line1: unmask(out.line1, tokens),
        landmark: unmask(out.landmark, tokens),
        pincode: unmask(out.pincode, tokens)?.replace(/\D/g, '') || undefined,
      },
      usage: {
        inputTokens: body.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: body.usageMetadata?.candidatesTokenCount ?? 0,
      },
    };
  } catch {
    return 'retry';
  }
}

export function costInr(usage: LlmUsage): number {
  const usd = (usage.inputTokens * config.llmInputUsdPerM + usage.outputTokens * config.llmOutputUsdPerM) / 1_000_000;
  return usd * config.usdToInr;
}
