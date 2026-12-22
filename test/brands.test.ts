import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseBrands, type BrandsFile } from '../src/agent/brands.js';
import { understandByRules } from '../src/agent/rules.js';
import { MemoryRepo } from '../src/db/repo.js';
import { FakeTms } from '../src/eval/fakeTms.js';
import { RescueService } from '../src/service.js';
import { TmsClient } from '../src/tms/client.js';
import type { NdrEvent, ReasonCode } from '../src/tms/types.js';
import type { EngineDeps } from '../src/agent/engine.js';

const NOW = new Date('2026-12-22T04:30:00Z'); // Tuesday, 10:00 IST
const file: BrandsFile = {
  default: { tone: 'friendly', allowed_actions: ['reattempt', 'address', 'prepaid', 'rto'], languages: ['en', 'hinglish', 'hi', 'ta'] },
  brands: { Strict: { tone: 'formal', allowed_actions: ['reattempt', 'address'], languages: ['en', 'hi'] } },
};

async function chat(brand: string, reason: ReasonCode = 'CUSTOMER_NOT_REACHABLE', llm: EngineDeps['llm'] = async () => null) {
  const fake = new FakeTms({ now: () => NOW });
  const service = new RescueService({
    repo: new MemoryRepo(), now: () => NOW, llm, brand: parseBrands(file),
    tmsFactory: (k) => new TmsClient({ baseUrl: 'https://f', apiKey: k, requestsPerMinute: 1e6, fetchImpl: fake.fetch, sleep: async () => {} }),
  });
  const ndr: NdrEvent = {
    ndr_id: 'N1', awb: 'A1', brand, reason_code: reason, courier_remark: '', attempt_no: 1, attempted_at: NOW.toISOString(), payment_mode: 'COD', cod_amount: 1,
    customer: { name: 'Asha', phone: '9', preferred_language: null }, address: { line1: 'x', city: 'Chennai', pincode: '600001' }, items: [],
  };
  fake.addNdr(ndr);
  const { conv, messages } = await service.startConversation(ndr, 'k', 'eval');
  return { fake, opening: messages[0], say: async (t: string) => (await service.receiveMessage(conv.id, t))! };
}

describe('brand settings', () => {
  it('sends an action the brand has not allowed to the desk, with no write', async () => {
    const { say, fake, opening } = await chat('Strict', 'COD_NOT_READY');
    assert.doesNotMatch(opening, /online/); // must not offer what it can't do
    const r = await say('Can I pay online?');
    assert.equal(r.conv.state, 'handed_off');
    assert.equal(fake.writes.length, 0);
    assert.equal((await say('I never ordered this')).conv.state, 'handed_off');
    assert.equal(fake.writes.length, 0);
  });
  it('still does what the brand allows, in its tone and languages', async () => {
    const { say, fake, opening } = await chat('strict'); // Chennai opens in Tamil unless the brand excludes it
    assert.match(opening, /^Dear Asha/);
    assert.match((await say('tomorrow evening')).messages[0], /^Thank you\. We'll deliver/);
    const done = (await say('yes')).messages[0];
    assert.doesNotMatch(done, /✅/);
    assert.equal(fake.writes[0].kind, 'reattempt');
  });
  it('STOP works for every brand', async () => {
    const { say, fake } = await chat('Strict');
    await say('STOP');
    assert.equal(fake.shipments.get('A1')!.opted_out, true);
  });
  it('unknown brands get the default', async () => {
    const { say } = await chat('Someone New', 'COD_NOT_READY');
    assert.equal((await say('Can I pay online?')).conv.state, 'awaiting_confirm');
  });
  it('rejects a config with a typo', () => {
    assert.throws(() => parseBrands({ ...file, brands: { X: { allowed_actions: ['refund' as never] } } }), /allowed_actions/);
    assert.throws(() => parseBrands({ ...file, brands: { X: { tones: 'formal' } as never } }), /unknown setting/);
  });
});

describe('understanding', () => {
  const read = (t: string) => understandByRules(t, { todayWeekday: 2, today: '2026-12-22', awaitingConfirm: false, awaitingPincode: false });
  it('does not act on a word the customer negated', () => {
    assert.equal(read("Please don't cancel it! Deliver on Friday morning")?.intent, 'reattempt');
    assert.deepEqual([read('Not tomorrow, day after. Morning')?.dayOffset, read('kal nahi parso shaam ko')?.dayOffset], [2, 2]);
    assert.equal(read('I ordered it online, bring it tomorrow evening')?.intent, 'reattempt');
    assert.equal(read("I'll be home 100% tomorrow morning")?.intent, 'reattempt');
  });
  it('reads clock times and dates', () => {
    assert.equal(read('kal 11 baje aa jao')?.slot, 'morning');
    assert.equal(read('tomorrow after 5')?.slot, 'evening');
    assert.equal(read('24th Dec, 2 pm')?.dayOffset, 2);
    assert.equal(read('24th Dec, 2 pm')?.slot, 'afternoon');
  });
  it('a guess from the LLM never replaces a day the customer gave', async () => {
    const wrong: EngineDeps['llm'] = async () => ({ result: { intent: 'reattempt', dayOffset: 0, source: 'llm' }, usage: { inputTokens: 0, outputTokens: 0 } });
    const { say } = await chat('boAt', 'CUSTOMER_NOT_REACHABLE', wrong);
    await say('Tomorrow is fine');
    const r = await say('evening');
    assert.deepEqual(r.conv.pending, { type: 'reattempt', date: '2026-12-23', slot: 'evening' });
  });
  it('"yes, cancel it" confirms a pending return', async () => {
    const { say, fake } = await chat('boAt', 'CUSTOMER_REFUSED');
    await say('No'); // to "Do you still want it?"
    await say('Yes, cancel it');
    assert.equal(fake.writes[0].kind, 'rto');
  });
});
