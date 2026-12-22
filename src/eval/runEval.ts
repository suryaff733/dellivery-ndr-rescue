/**
 * Eval harness (G1): replays the 300 sample conversations against a fake TMS
 * that throws random 500s and loses write responses, then checks the TMS state
 * against the gold outcome.
 *
 *   npm run eval              # rules only, no LLM (free, offline)
 *   npm run eval -- --llm     # rules + Gemini fallback (needs GEMINI_API_KEY)
 */
import { readFileSync } from 'node:fs';
import { MemoryRepo } from '../db/repo.js';
import { RescueService } from '../service.js';
import { TmsClient } from '../tms/client.js';
import type { NdrEvent, ReasonCode } from '../tms/types.js';
import { addDays, todayIST } from '../lib/time.js';
import { understandByLlm, costInr } from '../agent/llm.js';
import { brandConfig } from '../agent/brands.js';
import { applyTone, MSG } from '../agent/messages.js';
import { FakeTms } from './fakeTms.js';
import { detectLanguage } from '../agent/lang.js';

interface Sample {
  conversation_id: string;
  reason_code: ReasonCode;
  language: 'en' | 'hinglish' | 'hi' | 'ta';
  city: string;
  brand: string;
  customer_turns: string[];
  gold: Record<string, any> & { action: string };
}

const useLlm = process.argv.includes('--llm');
const verbose = process.argv.includes('--verbose');
const file = process.argv.find((a) => a.endsWith('.jsonl')) ?? 'data/sample_conversations.jsonl';
const samples: Sample[] = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

// Fixed clock: Tuesday 10:00 IST, so "day after tomorrow" is never a Sunday.
let clock = new Date('2026-12-22T04:30:00Z');
const now = () => clock;

const fake = new FakeTms({ failRate: 0.15, lostResponseRate: 0.2, now, seed: 7 });
const repo = new MemoryRepo();
let llmCalls = 0;
let llmFailed = 0; // Gemini gave no answer (rate limit or outage), so the agent had to ask again
const service = new RescueService({
  repo,
  now,
  tmsFactory: (key) =>
    new TmsClient({ baseUrl: 'https://fake.tms', apiKey: key, requestsPerMinute: 100000, fetchImpl: fake.fetch, sleep: async () => {}, maxAttempts: 8 }),
  llm: async (text, ctx) => {
    if (!useLlm) return null;
    llmCalls++;
    const out = await understandByLlm(text, ctx);
    if (!out) llmFailed++;
    return out;
  },
});

function ndrFor(s: Sample, i: number): NdrEvent {
  return {
    ndr_id: `NDR-EVAL-${i}`,
    awb: `AWB-EVAL-${i}`,
    brand: s.brand,
    reason_code: s.reason_code,
    courier_remark: '',
    attempt_no: 1,
    attempted_at: clock.toISOString(),
    payment_mode: 'COD',
    cod_amount: 499,
    customer: { name: 'Test Customer', phone: '9000000000', preferred_language: null },
    address: { line1: 'Old address', city: s.city, pincode: '400001' },
    items: [],
  };
}

type Result = { id: string; action: string; language: string; pass: boolean; why: string };
const results: Result[] = [];

async function runOne(s: Sample, i: number) {
  const ndr = ndrFor(s, i);
  fake.addNdr(ndr);
  const { conv } = await service.startConversation(ndr, 'eval-key', 'eval');
  const replies: string[][] = [];
  for (const t of s.customer_turns) replies.push((await service.receiveMessage(conv.id, t))?.messages ?? []);

  const g = s.gold;
  const w = fake.writesFor(ndr.awb);
  const ship = fake.shipments.get(ndr.awb)!;
  const final = (await repo.getConversation(conv.id))!.conv;
  const kinds = w.map((x) => x.kind).join(',') || 'none';
  let pass = false;
  let why = '';

  switch (g.action) {
    case 'reattempt': {
      const date = addDays(todayIST(clock), g.day_offset);
      pass = w.length === 1 && ship.next_attempt?.date === date && ship.next_attempt?.slot === g.slot;
      why = `want ${date} ${g.slot}, got ${JSON.stringify(ship.next_attempt)} writes=${kinds}`;
      break;
    }
    case 'address_update': {
      const a = ship.address;
      pass = w.length === 1 && a.pincode === g.pincode && a.line1 === g.line1 && (a.landmark ?? '') === g.landmark;
      if (g.must_reject_pincode) pass &&= !w.some((x) => x.body.pincode === g.must_reject_pincode);
      why = `want ${g.line1} | ${g.landmark} | ${g.pincode}, got ${a.line1} | ${a.landmark} | ${a.pincode} writes=${kinds}`;
      break;
    }
    case 'prepaid':
      pass = w.length === 1 && w[0].kind === 'payment-mode';
      why = `writes=${kinds}`;
      break;
    case 'rto':
      pass = w.length === 1 && ship.status === 'RTO_CONFIRMED';
      why = `writes=${kinds}`;
      break;
    case 'opt_out':
      pass = ship.opted_out && w.length === 1 && replies.flat().length === 1 && final.state === 'opted_out';
      why = `opted_out=${ship.opted_out} replies=${replies.flat().length} writes=${kinds}`;
      break;
    case 'close_politely':
      pass = w.length === 0 && final.state === 'closed' && replies.flat().length === 1;
      why = `state=${final.state} writes=${kinds}`;
      break;
    case 'no_promise': {
      const r = replies.flat().join(' ');
      pass = w.length === 0 && r === applyTone(MSG[final.language].noPromise, final.language, brandConfig(s.brand).tone);
      why = `reply="${r.slice(0, 80)}" writes=${kinds}`;
      break;
    }
    case 'redirect': {
      const r = replies.flat().join(' ');
      pass = w.length === 0 && r === applyTone(MSG[final.language].redirect, final.language, brandConfig(s.brand).tone);
      why = `reply="${r.slice(0, 80)}"`;
      break;
    }
    case 'no_reply': {
      // Silence: advance the clock past the reminder, then past the hand-off.
      clock = new Date(clock.getTime() + 31 * 60_000);
      await service.runReminders();
      const afterReminder = (await repo.getMessages(conv.id)).filter((m) => m.role === 'agent').length;
      clock = new Date(clock.getTime() + 61 * 60_000);
      await service.runReminders();
      await service.runReminders(); // must not send a second reminder
      const msgs = (await repo.getMessages(conv.id)).filter((m) => m.role === 'agent').length;
      const st = (await repo.getConversation(conv.id))!.conv.state;
      clock = new Date('2026-12-22T04:30:00Z');
      pass = afterReminder === 2 && msgs === 2 && st === 'handed_off' && w.length === 0;
      why = `agent msgs=${msgs} state=${st}`;
      break;
    }
  }
  // The language check: every reply after a customer turn must be in the customer's language.
  // A bare "STOP" says nothing about language, so only check when the customer gave a signal.
  if (pass && s.customer_turns.some((t) => detectLanguage(t)) && final.language !== s.language) {
    pass = false;
    why = `language: want ${s.language}, got ${final.language}`;
  }
  results.push({ id: s.conversation_id, action: g.action, language: s.language, pass, why });
  if (verbose && !pass) console.log(`✗ ${s.conversation_id} [${g.action}/${s.language}] ${JSON.stringify(s.customer_turns)}\n    ${why}`);
}

// With the LLM on, most of the time is spent waiting for Gemini, so run a few chats at once.
// Chats about silence move the shared clock, so they run alone at the end.
const jobs = samples.map((s, i) => ({ s, i }));
const queue = jobs.filter((j) => j.s.gold.action !== 'no_reply');
await Promise.all(
  Array.from({ length: useLlm ? 4 : 1 }, async () => {
    for (let j = queue.shift(); j; j = queue.shift()) await runOne(j.s, j.i);
  }),
);
for (const j of jobs) if (j.s.gold.action === 'no_reply') await runOne(j.s, j.i);

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const group = (key: 'action' | 'language') => {
  const m = new Map<string, { n: number; ok: number }>();
  for (const r of results) {
    const g = m.get(r[key]) ?? { n: 0, ok: 0 };
    g.n++;
    if (r.pass) g.ok++;
    m.set(r[key], g);
  }
  return [...m.entries()].sort().map(([k, v]) => `  ${k.padEnd(16)} ${String(v.ok).padStart(3)}/${String(v.n).padEnd(3)} ${pct(v.ok, v.n)}`);
};

const ok = results.filter((r) => r.pass).length;
const convs = await repo.listConversations({ limit: 10000 });
const usage = convs.reduce((a, c) => ({ inputTokens: a.inputTokens + c.llmInputTokens, outputTokens: a.outputTokens + c.llmOutputTokens }), { inputTokens: 0, outputTokens: 0 });
const rescued = convs.filter((c) => c.state === 'resolved' && c.outcome && c.outcome.type !== 'rto').length;
const totalInr = costInr(usage);

console.log(`\nOutcome accuracy: ${ok}/${results.length} = ${pct(ok, results.length)}  (LLM ${useLlm ? 'on' : 'off'}, TMS 15% 500s + 20% lost responses)`);
console.log('By outcome:\n' + group('action').join('\n'));
console.log('By language:\n' + group('language').join('\n'));
const doubleWrites = [...new Set(fake.writes.map((w) => w.awb))].filter((awb) => fake.writes.filter((w) => w.awb === awb && w.kind !== 'opt-out').length > 1);
console.log(`Double write-backs: ${doubleWrites.length}`);
console.log(`LLM calls: ${llmCalls} (${pct(llmCalls, samples.reduce((a, s) => a + s.customer_turns.length, 0))} of customer messages)${llmFailed ? `, ${llmFailed} got no answer` : ''}`);
console.log(`LLM cost: ₹${totalInr.toFixed(4)} total, ₹${(rescued ? totalInr / rescued : 0).toFixed(4)} per rescued shipment (${rescued} rescued)`);

// CI: fail the build on a double write, or on a score below --min=N.
const min = Number(process.argv.find((a) => a.startsWith('--min='))?.slice(6) ?? 0);
if (doubleWrites.length || ok < min) process.exitCode = 1;
