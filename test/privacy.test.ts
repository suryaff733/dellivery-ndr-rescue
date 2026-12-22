import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { MemoryRepo } from '../src/db/repo.js';
import { RescueService } from '../src/service.js';
import { registerOpsRoutes } from '../src/ops.js';
import { buildServer } from '../src/server.js';
import { TmsClient } from '../src/tms/client.js';
import type { NdrEvent, ReasonCode } from '../src/tms/types.js';
import { FakeTms } from '../src/eval/fakeTms.js';
import { hideContacts, messagesForDesk, redactSecrets } from '../src/privacy.js';
import { MSG } from '../src/agent/messages.js';
import { understandByRules } from '../src/agent/rules.js';

let n = 0;
async function chat(reason: ReasonCode = 'CUSTOMER_NOT_REACHABLE', at = '2026-12-22T04:30:00Z') {
  const now = () => new Date(at);
  const fake = new FakeTms({ now });
  const seenByLlm: string[] = [];
  const service = new RescueService({
    repo: new MemoryRepo(),
    now,
    tmsFactory: (key) => new TmsClient({ baseUrl: 'https://fake', apiKey: key, requestsPerMinute: 1e6, fetchImpl: fake.fetch, sleep: async () => {} }),
    llm: async (t) => (seenByLlm.push(t), null),
  });
  const awb = `PAWB${++n}`;
  const ndr: NdrEvent = {
    ndr_id: `P${n}`, awb, brand: 'boAt', reason_code: reason, courier_remark: '', attempt_no: 1, attempted_at: now().toISOString(),
    payment_mode: 'COD', cod_amount: 499, customer: { name: 'Asha Rao', phone: '9876543210', preferred_language: null },
    address: { line1: '1 Old St', city: 'Pune', pincode: '411001' }, items: [],
  };
  fake.addNdr(ndr);
  const { conv } = await service.startConversation(ndr, 'k', 'eval');
  const say = async (t: string) => (await service.receiveMessage(conv.id, t))!.messages.join('\n');
  return { fake, service, conv, awb, say, seenByLlm, writes: () => fake.writesFor(awb), state: async () => (await service.repo.getConversation(conv.id))!.conv.state };
}

describe('secrets', () => {
  const SECRETS: Array<[string, RegExp]> = [
    ['my card number is 4111 1111 1111 1111 cvv 123 exp 12/28', /4111|1111|123|12\/28/],
    ['4111111111111111', /4111/],
    ['my otp is 482913', /482913/],
    ['482913 is my otp', /482913/],
    ['ओटीपी ४८२९१३', /482913|४८२९१३/],
    ['my aadhaar is 2345 6789 0123', /2345|6789|0123/],
    ['my pan is ABCPE1234F', /ABCPE1234F/],
    ['my password is hunter2', /hunter2/],
    ['upi pin 123456', /123456/],
    ['account number 123456789012', /123456789012/],
  ];
  it('are never stored or sent to the LLM, and the customer is told', async () => {
    for (const [text, secret] of SECRETS) {
      const c = await chat();
      const reply = await c.say(text);
      assert.match(reply, /never need them|ज़रूरत नहीं/, text);
      const saved = JSON.stringify([await c.service.repo.getMessages(c.conv.id), await c.service.repo.getTimeline(c.awb), await c.service.repo.getConversation(c.conv.id)]);
      assert.doesNotMatch(saved.replace(/"(id|conversationId|at|\w+At)":"[^"]*"/g, ''), secret, text);
      assert.deepEqual(c.seenByLlm, [], text);
    }
  });

  it('leave ordinary messages alone', () => {
    for (const t of ['Flat 302, Shanti Apartments, Sector 21, pincode 560038', 'pin 411045', 'pin code 411045', '25 dec evening', 'call me on 9876543210', '9876543210 411045', 'DLVS68BED5F0', 'i will pay by upi, pincode 411045', 'forgot my password', '10/12 MG Road, Pune, 411001', '+91 98765 43210', '919876543210'])
      assert.equal(redactSecrets(t).found, false, t);
  });

  it('do not lose the rest of the message', async () => {
    const c = await chat();
    assert.match(await c.say('tomorrow evening, my otp is 482913'), /never need them[\s\S]*23 Dec/);
    await c.say('yes');
    assert.equal(c.writes().length, 1);
  });
});

describe('ops console privacy', () => {
  it('hides phones, e-mails and addresses in every language', async () => {
    assert.doesNotMatch(hideContacts('98765 43210, +91 9876543210, asha@example.com, asha@okaxis'), /98765|asha/);
    for (const lang of ['en', 'hinglish', 'hi', 'ta'] as const) {
      const agent = MSG[lang].confirmAddress({ line1: 'Flat 4, Rose Villa', landmark: 'SBI', city: 'Pune', pincode: '411045' });
      const out = JSON.stringify(messagesForDesk([{ role: 'customer', text: 'Rose Villa mein flat 4' }, { role: 'agent', text: agent }]));
      assert.doesNotMatch(out, /Rose|SBI/, lang);
      assert.match(out, /411045/, lang);
    }
  });

  it('hides the address in the API, while the TMS gets it in full without the phone number', async () => {
    const c = await chat('ADDRESS_ISSUE');
    await c.say('Flat 4, Rose Villa, Baner Road, 411045, phone 9876543210');
    await c.say('yes');
    assert.equal(c.writes()[0].body.line1, 'Flat 4, Rose Villa, Baner Road');
    const app = Fastify();
    registerOpsRoutes(app, c.service, { user: 'a', password: 'b', secret: 's' });
    const { token } = (await app.inject({ method: 'POST', url: '/api/ops/login', payload: { user: 'a', password: 'b' } })).json();
    for (const url of ['/api/ops/conversations', `/api/ops/conversations/${c.conv.id}`]) {
      const body = (await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } })).body;
      assert.doesNotMatch(body, /Rose Villa|Baner|9876543210/, url);
    }
  });

  it('gives no database details in /health', async () => {
    const app = await buildServer((await chat()).service, { db: 'memory', dbHost: 'secret-host', dbError: 'password failed for user x' });
    const res = await app.inject({ method: 'GET', url: '/health' });
    assert.doesNotMatch(res.body, /secret-host|user x/);
  });
});

describe('edge cases', () => {
  it('takes a thumbs up as yes and a thumbs down as no', async () => {
    for (const [reply, writes] of [['👍', 1], ['👍🏽', 1], ['🙏 ok', 1], ['👎', 0], ['🙏', 0], ['🙂', 0]] as const) {
      const c = await chat();
      await c.say('tomorrow evening');
      await c.say(reply);
      assert.equal(c.writes().length, writes, reply);
    }
  });

  it('asks the same question again when the reply is unclear', async () => {
    const c = await chat();
    await c.say('tomorrow evening');
    assert.match(await c.say('asdfgh'), /didn't get that[\s\S]*23 Dec.*yes\/no/);
    await c.say('yes');
    assert.equal(c.writes().length, 1);
  });

  it('does not claim to have changed a settled booking', async () => {
    for (const t of ['cancel it', 'change to friday morning', 'no']) {
      const c = await chat();
      await c.say('tomorrow evening');
      await c.say('yes');
      const reply = await c.say(t);
      assert.match(reply, /can't change it in this chat/, t);
      assert.doesNotMatch(reply, /Done/, t);
      assert.equal(c.writes().length, 1);
    }
  });

  it('does not offer a time that is already over today', async () => {
    const late = '2026-12-22T15:30:00Z'; // 21:00 IST
    const c = await chat('CUSTOMER_NOT_REACHABLE', late);
    assert.match(await c.say('today evening'), /already passed.*23 Dec or .*24 Dec/);
    assert.match(await c.say('tomorrow'), /23 Dec, evening.*yes\/no/);
  });

  it('sends "already received" and damaged goods to a person', async () => {
    for (const t of ['i already received it', 'the product is damaged']) {
      const c = await chat();
      assert.match(await c.say(t), /team/, t);
      assert.equal(await c.state(), 'handed_off');
    }
  });

  it('"yes" to a wrong-address chat asks for the address', async () => {
    assert.match(await (await chat('ADDRESS_ISSUE')).say('yes'), /full address/);
  });

  it('reads hostile text quickly', () => {
    const texts = ['hii'.repeat(330) + 'x', 'hi '.repeat(330) + 'x', 'a, '.repeat(330), '1'.repeat(1000), ' '.repeat(999) + 'x', 'a.'.repeat(500), 'card '.repeat(200), '👍'.repeat(400) + 'x', '4111 '.repeat(200)];
    for (const t of texts) {
      const start = performance.now();
      understandByRules(redactSecrets(t).text, { todayWeekday: 2, today: '2026-12-22', awaitingConfirm: false, awaitingPincode: false });
      hideContacts(t);
      assert.ok(performance.now() - start < 250, t.slice(0, 12));
    }
  });
});
