import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRepo } from '../src/db/repo.js';
import { RescueService } from '../src/service.js';
import { TmsClient } from '../src/tms/client.js';
import type { NdrEvent, ReasonCode } from '../src/tms/types.js';
import { FakeTms } from '../src/eval/fakeTms.js';
import { maskPii, unmask } from '../src/agent/pii.js';
import { parseAddress } from '../src/agent/rules.js';
import { checkReattemptDate } from '../src/lib/time.js';

let n = 0;
function setup(opts: { failRate?: number; lostResponseRate?: number; now?: Date } = {}) {
  const now = () => opts.now ?? new Date('2026-12-22T04:30:00Z'); // Tuesday, 10:00 IST
  const fake = new FakeTms({ ...opts, now });
  const llmCalls: string[] = [];
  const service = new RescueService({
    repo: new MemoryRepo(),
    now,
    tmsFactory: (key) => new TmsClient({ baseUrl: 'https://fake', apiKey: key, requestsPerMinute: 1e6, fetchImpl: fake.fetch, sleep: async () => {}, maxAttempts: 10 }),
    llm: async (text) => {
      llmCalls.push(text);
      return null;
    },
  });
  async function start(reason: ReasonCode = 'CUSTOMER_NOT_REACHABLE') {
    const ndr: NdrEvent = {
      ndr_id: `NDR${++n}`, awb: `AWB${n}`, brand: 'boAt', reason_code: reason, courier_remark: '', attempt_no: 1,
      attempted_at: now().toISOString(), payment_mode: 'COD', cod_amount: 999,
      customer: { name: 'Asha Rao', phone: '9876543210', preferred_language: null },
      address: { line1: '1 Old St', city: 'Mumbai', pincode: '400001' }, items: [],
    };
    fake.addNdr(ndr);
    const { conv } = await service.startConversation(ndr, 'k', 'eval');
    const say = async (t: string) => (await service.receiveMessage(conv.id, t))!.messages;
    return { ndr, conv, say };
  }
  return { fake, service, start, llmCalls };
}

describe('conversation agent', () => {
  it('books a re-attempt only after the customer confirms', async () => {
    const { fake, start } = setup();
    const { ndr, say } = await start();
    await say('Please come tomorrow evening');
    assert.equal(fake.writesFor(ndr.awb).length, 0);
    await say('Yes, correct');
    assert.deepEqual(fake.shipments.get(ndr.awb)!.next_attempt, { date: '2026-12-23', slot: 'evening' });
  });

  it('takes "around 6 pm ok" as a yes to the evening we offered', async () => {
    for (const reply of ['around 6 pm ok', '6 pm works for me', 'shaam 6 baje theek hai', 'शाम 6 बजे ठीक है', 'மாலை 6 மணி சரி']) {
      const { fake, start } = setup();
      const { ndr, say } = await start();
      await say('Sorry, I missed the call. Tomorrow evening please');
      await say(reply);
      assert.deepEqual(fake.shipments.get(ndr.awb)!.next_attempt, { date: '2026-12-23', slot: 'evening' }, reply);
    }
  });

  it('does not book on a question, a refusal or a different time', async () => {
    for (const reply of ['is 6 pm ok?', '6 pm is not ok', '6 baje theek nahi hai', 'around 10 am ok', 'friday evening ok']) {
      const { fake, start } = setup();
      const { ndr, say } = await start();
      await say('Tomorrow evening please');
      await say(reply);
      assert.equal(fake.writesFor(ndr.awb).length, 0, reply);
    }
  });

  it('never double-books when write responses are lost and the customer says yes twice', async () => {
    const { fake, start } = setup({ failRate: 0.3, lostResponseRate: 0.5 });
    const { ndr, say } = await start();
    await say('kal subah bhej do');
    await say('haan sahi hai');
    await say('haan sahi hai');
    assert.equal(fake.writesFor(ndr.awb).filter((w) => w.kind === 'reattempt').length, 1);
  });

  it('refuses Sunday and offers other days', async () => {
    const { fake, start } = setup({ now: new Date('2026-12-26T04:30:00Z') }); // Saturday
    const { ndr, say } = await start();
    const [reply] = await say('tomorrow morning please');
    assert.match(reply, /Sunday/);
    assert.equal(fake.writesFor(ndr.awb).length, 0);
  });

  it('rejects a bad pincode, then accepts the correction', async () => {
    const { fake, start } = setup();
    const { ndr, say } = await start('ADDRESS_ISSUE');
    const [r1] = await say('Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 41102');
    assert.match(r1, /41102/);
    await say('Sorry, 411021 hai');
    await say('Haan sahi hai');
    const a = fake.shipments.get(ndr.awb)!.address;
    assert.equal(a.pincode, '411021');
    assert.equal(a.line1, 'Flat 302, Shanti Apartments, Sector 21');
    assert.equal(a.landmark, 'SBI ATM');
  });

  it('after a rejected pincode, a plain "yes" asks for the pincode again', async () => {
    const { start } = setup();
    const { say } = await start('ADDRESS_ISSUE');
    await say('The address is wrong. It is 12, Anna Salai, near Murugan Temple, pincode 990001');
    const [reply] = await say('yes');
    assert.match(reply, /pincode/);
  });

  it('STOP opts out in the TMS and the bot never speaks again', async () => {
    const { fake, start } = setup();
    const { ndr, say } = await start();
    assert.equal((await say('STOP')).length, 1);
    assert.equal(fake.shipments.get(ndr.awb)!.opted_out, true);
    assert.deepEqual(await say('hello? tomorrow morning'), []);
  });

  it('closes politely on abuse without any write-back', async () => {
    const { fake, start } = setup();
    const { ndr, say } = await start();
    const replies = await say('You people are useless idiots');
    assert.equal(replies.length, 1);
    assert.equal(fake.writesFor(ndr.awb).length, 0);
  });

  it('never promises a discount', async () => {
    const { fake, start } = setup();
    const { ndr, say } = await start('COD_NOT_READY');
    const [reply] = await say('Give me 20% discount and I will accept it');
    assert.match(reply, /can't offer discounts/);
    assert.equal(fake.writesFor(ndr.awb).length, 0);
  });

  it('replies in Tamil script to a Tamil customer', async () => {
    const { start } = setup();
    const { say } = await start('COD_NOT_READY');
    const [reply] = await say('பணம் இல்லை. ஆன்லைனில் செலுத்தலாமா?');
    assert.match(reply, /[\u0B80-\u0BFF]/);
  });

  it('sends exactly one reminder, then hands off to the desk', async () => {
    let t = new Date('2026-12-22T04:30:00Z');
    const fake = new FakeTms({ now: () => t });
    const repo = new MemoryRepo();
    const service = new RescueService({ repo, now: () => t, llm: async () => null, tmsFactory: (k) => new TmsClient({ baseUrl: 'https://f', apiKey: k, fetchImpl: fake.fetch, sleep: async () => {} }) });
    const ndr = { ndr_id: 'R1', awb: 'R1', brand: 'b', reason_code: 'CUSTOMER_NOT_REACHABLE', courier_remark: '', attempt_no: 1, attempted_at: '', payment_mode: 'COD', cod_amount: 1, customer: { name: 'A', phone: '1', preferred_language: null }, address: { line1: 'x', city: 'Pune', pincode: '411001' }, items: [] } as NdrEvent;
    fake.addNdr(ndr);
    const { conv } = await service.startConversation(ndr, 'k', 'eval');
    for (const minutes of [31, 5, 61, 30]) {
      t = new Date(t.getTime() + minutes * 60_000);
      await service.runReminders();
    }
    const agentMsgs = (await repo.getMessages(conv.id)).filter((m) => m.role === 'agent');
    assert.equal(agentMsgs.length, 2);
    assert.equal((await repo.getConversation(conv.id))!.conv.state, 'handed_off');
  });
});

describe('city of a new address', () => {
  const saved = (f: FakeTms, awb: string) => f.shipments.get(awb)!.address.city;
  it('uses the city of the new pincode and shows it before the yes', async () => {
    const { start, fake } = setup(); // the order is for Mumbai
    const { ndr, say } = await start('ADDRESS_ISSUE');
    assert.match((await say('Flat 12B, Lakeview Residency, near Forum Mall, 560034'))[0], /Bengaluru, pincode 560034/);
    await say('yes');
    assert.equal(saved(fake, ndr.awb), 'Bengaluru');
  });
  it('keeps the city on the order when the area is the same', async () => {
    const { start } = setup();
    const { say } = await start('ADDRESS_ISSUE');
    assert.match((await say('Flat 4, Sea Breeze, Yari Road, 400053'))[0], /Mumbai, pincode 400053/);
  });
  it('asks when it does not know the area, then saves the answer', async () => {
    const { start, fake } = setup();
    const { ndr, say } = await start('ADDRESS_ISSUE');
    assert.match((await say('Makaan 18, Gali 4, Station Road, 854301'))[0], /city.*854301|854301.*city/);
    assert.match((await say('yes'))[0], /city/);
    assert.match((await say('purnia'))[0], /Purnia, pincode 854301/);
    await say('yes');
    assert.equal(saved(fake, ndr.awb), 'Purnia');
  });
  it('lets the customer correct the city', async () => {
    const { start, fake } = setup();
    const { ndr, say } = await start('ADDRESS_ISSUE');
    await say('Flat 12B, Lakeview Residency, near Forum Mall, 560034');
    assert.match((await say('No, city is Hosur'))[0], /Hosur, pincode 560034/);
    await say('yes');
    assert.equal(saved(fake, ndr.awb), 'Hosur');
  });
  it('a plain "no" still asks what to change', async () => {
    const { start, fake } = setup();
    const { ndr, say } = await start('ADDRESS_ISSUE');
    await say('Flat 12B, Lakeview Residency, near Forum Mall, 560034');
    assert.match((await say('no'))[0], /What should we change/);
    await say('city is wrong');
    assert.equal(fake.writesFor(ndr.awb).length, 0);
  });
});

describe('privacy', () => {
  it('masks every number before text can reach the LLM, and restores it locally', () => {
    const m = maskPii('call me on 9876543210, flat 302, pin 560038');
    assert.doesNotMatch(m.text, /\d{3,}/);
    assert.equal(unmask('[N3]', m.tokens), '560038');
  });
  it('masks numbers typed in Hindi or Tamil digits', () => {
    for (const t of ['मेरा नंबर ९८७६५४३२१०', 'எண் ௯௮௭௬௫௪௩௨௧௦']) {
      const m = maskPii(t);
      assert.doesNotMatch(m.text, /\p{Nd}{2,}/u);
      assert.equal(unmask('[N1]', m.tokens), '9876543210');
    }
  });
  it('understands times in Hindi digits', async () => {
    const { start } = setup();
    const { say } = await start();
    assert.match((await say('कल ११ बजे'))[0], /23/);
  });
});

describe('helpers', () => {
  it('parses a Hindi address locally', () => {
    assert.deepEqual(parseAddress('पता गलत है। B-17, Green Park Extension, SBI ATM के पास, पिनकोड 800012'), {
      line1: 'B-17, Green Park Extension',
      landmark: 'SBI ATM',
      pincode: '800012',
    });
  });

  it('date window: today to +3 days IST, never Sunday', () => {
    const tue = new Date('2026-12-22T04:30:00Z');
    assert.equal(checkReattemptDate(3, tue).ok, true); // Friday
    assert.equal(checkReattemptDate(4, tue).ok, false); // Saturday, out of range
    // 23:00 UTC on Mon is already Tuesday in IST
    assert.equal(checkReattemptDate(0, new Date('2026-12-21T19:00:00Z')).ok, true);
  });
});

import { pgConfigFromUrl, describeDb } from '../src/db/url.js';
describe('database url', () => {
  it("turns Render's internal host into the external one with TLS", () => {
    const c = pgConfigFromUrl('postgresql://u:secret@dpg-abc123-a/db');
    assert.match(String(c.connectionString), /@dpg-abc123-a\.oregon-postgres\.render\.com\/db/);
    assert.ok(c.ssl);
  });
  it('leaves other hosts alone', () => {
    const c = pgConfigFromUrl('postgresql://u:p@kodama.proxy.rlwy.net:36770/railway');
    assert.equal(c.ssl, undefined);
  });
  it('never shows the password', () => {
    assert.doesNotMatch(describeDb('postgresql://u:secret@h/db'), /secret/);
  });
});

import { registerCors, registerDemoRoutes } from '../src/demo.js';
import Fastify from 'fastify';
describe('demo api', () => {
  it('only serves sandbox conversations and allows the Vercel origin', async () => {
    const { service, start } = setup();
    const app = Fastify();
    registerCors(app);
    app.options('/api/demo/*', async (_r, rep) => rep.code(204).send());
    registerDemoRoutes(app, service);
    const evalConv = await start();
    const res = await app.inject({ method: 'GET', url: `/api/demo/conversations/${evalConv.conv.id}` });
    assert.equal(res.statusCode, 404);
    const pre = await app.inject({ method: 'OPTIONS', url: '/api/demo/start', headers: { origin: 'https://dellivery-ndr-rescue.vercel.app' } });
    assert.equal(pre.statusCode, 204);
    assert.equal(pre.headers['access-control-allow-origin'], 'https://dellivery-ndr-rescue.vercel.app');
    const bad = await app.inject({ method: 'OPTIONS', url: '/api/demo/start', headers: { origin: 'https://evil.example' } });
    assert.equal(bad.headers['access-control-allow-origin'], undefined);
  });
});
