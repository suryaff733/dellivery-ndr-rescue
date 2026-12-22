import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRepo } from '../src/db/repo.js';
import { RescueService } from '../src/service.js';
import { TmsClient } from '../src/tms/client.js';
import type { NdrEvent, ReasonCode } from '../src/tms/types.js';
import { FakeTms } from '../src/eval/fakeTms.js';

let n = 0;
async function chat(reason: ReasonCode = 'CUSTOMER_NOT_REACHABLE', ndrChange: Partial<NdrEvent> = {}) {
  const now = () => new Date('2026-12-22T04:30:00Z'); // Tuesday
  const fake = new FakeTms({ now });
  const service = new RescueService({
    repo: new MemoryRepo(),
    now,
    tmsFactory: (key) => new TmsClient({ baseUrl: 'https://fake', apiKey: key, requestsPerMinute: 1e6, fetchImpl: fake.fetch, sleep: async () => {} }),
    llm: async () => null,
  });
  const awb = `QAWB${++n}`;
  const ndr: NdrEvent = {
    ndr_id: `Q${n}`, awb, brand: 'boAt', reason_code: reason, courier_remark: '', attempt_no: 1, attempted_at: now().toISOString(),
    payment_mode: 'COD', cod_amount: 1499, customer: { name: 'Asha Rao', phone: '9876543210', preferred_language: null },
    address: { line1: '1 Old St', city: 'Mumbai', pincode: '400001' }, items: [{ sku: 'x', name: 'Airdopes 141', qty: 1 }], ...ndrChange,
  };
  fake.addNdr(ndr);
  const { conv } = await service.startConversation(ndr, 'k', 'eval');
  return { awb, writes: () => fake.writesFor(awb), ship: () => fake.shipments.get(awb)!, say: async (t: string) => (await service.receiveMessage(conv.id, t))!.messages.join('\n') };
}

describe('customer questions', () => {
  it('answers from the order, then goes back to the delivery', async () => {
    const cases: Array<[string, RegExp]> = [
      ['whats your name', /automated assistant/],
      ['what did i order', /Airdopes 141/],
      ['how much do i have to pay', /₹1,499/],
      ['where is my parcel', /not been delivered yet.*couldn't reach you/],
      ['what is my address', /Mumbai, pincode 400001/],
      ['can you call me', /can't make calls/],
      ['is there any extra charge', /can't confirm/],
      ['aap kaun ho', /Main Dellivery ka.*Hum dobara kab aayein/],
      ['कितने पैसे देने हैं', /₹1,499 नकद/],
      ['நீங்கள் யார்', /தானியங்கி உதவியாளர்.*எப்போது வரலாம்/],
    ];
    for (const [q, want] of cases) {
      const c = await chat();
      const reply = await c.say(q);
      assert.match(reply, want, q);
      assert.equal(c.writes().length, 0, q);
    }
  });

  it('never reads out the street address or the phone number', async () => {
    for (const q of ['what is my address', 'give me courier number', 'who are you']) {
      assert.doesNotMatch(await (await chat()).say(q), /1 Old St|9876543210/, q);
    }
  });

  it('keeps the booking waiting while it answers, then books once on yes', async () => {
    const c = await chat();
    await c.say('tomorrow evening');
    assert.match(await c.say('how much do i pay'), /₹1,499[\s\S]*yes\/no/);
    assert.match(await c.say('thank you'), /welcome[\s\S]*yes\/no/);
    assert.equal(c.writes().length, 0);
    await c.say('yes');
    assert.equal(c.writes().length, 1);
    assert.deepEqual(c.ship().next_attempt, { date: '2026-12-23', slot: 'evening' });
  });

  it('still reads "no" as "do not want it" after a question on a refused order', async () => {
    const c = await chat('CUSTOMER_REFUSED');
    assert.match(await c.say('whats your name'), /still want the order/);
    assert.match(await c.say('no'), /return the order/);
  });

  it('"can I change my address" drops the old question and asks for the new address', async () => {
    const c = await chat();
    await c.say('tomorrow evening');
    assert.match(await c.say('can i change my address'), /full address/);
    await c.say('yes');
    assert.equal(c.writes().length, 0);
  });

  it('treats a question with a day and time as an answer, and small talk about cricket as off topic', async () => {
    assert.match(await (await chat()).say('can you come tomorrow evening?'), /yes\/no/);
    assert.match(await (await chat()).say('who won the cricket match'), /only help with your delivery/);
  });

  it('does not ask for cash on a prepaid order', async () => {
    assert.match(await (await chat('CUSTOMER_NOT_REACHABLE', { payment_mode: 'PREPAID', cod_amount: 0 })).say('how much do i pay'), /nothing to pay/);
  });

  it('answers after the order is settled without writing again', async () => {
    const c = await chat();
    await c.say('tomorrow evening');
    await c.say('yes');
    assert.match(await c.say('thanks'), /welcome/);
    assert.match(await c.say('when will it come'), /23 Dec/);
    assert.equal(c.writes().length, 1);
  });
});
