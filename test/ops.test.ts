import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { MemoryRepo } from '../src/db/repo.js';
import { FakeTms } from '../src/eval/fakeTms.js';
import { registerDemoRoutes } from '../src/demo.js';
import { NdrPoller, registerWebhook } from '../src/intake.js';
import { computeMetrics, registerOpsRoutes, signToken, verifyToken } from '../src/ops.js';
import { RescueService } from '../src/service.js';
import { TmsClient } from '../src/tms/client.js';
import type { NdrEvent } from '../src/tms/types.js';

const NOW = new Date('2026-12-22T04:30:00Z'); // Tuesday, 10:00 IST

function ndr(n: number, awb = `AWB${n}`): NdrEvent {
  return {
    ndr_id: `NDR${n}`, awb, brand: 'boAt', reason_code: 'CUSTOMER_NOT_REACHABLE', courier_remark: '', attempt_no: 1,
    attempted_at: NOW.toISOString(), payment_mode: 'COD', cod_amount: 999,
    customer: { name: 'Asha Rao', phone: '9876543210', preferred_language: 'en' },
    address: { line1: '1 Old St', city: 'Mumbai', pincode: '400001' }, items: [],
  };
}

function setup() {
  const fake = new FakeTms({ now: () => NOW });
  const repo = new MemoryRepo();
  // Serve the feed two per page, to exercise pagination.
  const paged = (async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname !== '/v1/ndr' || url.searchParams.has('awb')) return fake.fetch(input, init);
    const all = [...fake.ndrs.values()];
    const page = Number(url.searchParams.get('page'));
    return Response.json({ data: all.slice((page - 1) * 2, page * 2), page, per_page: 2, total: all.length, next_page: page * 2 < all.length ? page + 1 : null });
  }) as typeof fetch;
  const service = new RescueService({
    repo, now: () => NOW, llm: async () => null,
    tmsFactory: (k) => new TmsClient({ baseUrl: 'https://f', apiKey: k, requestsPerMinute: 1e6, fetchImpl: paged, sleep: async () => {} }),
  });
  return { fake, repo, service };
}

describe('intake', () => {
  it('contacts every open NDR on every page exactly once', async () => {
    const { fake, repo, service } = setup();
    for (let i = 1; i <= 5; i++) fake.addNdr(ndr(i));
    const poller = new NdrPoller(service, 'k', 0);
    assert.equal(await poller.sweep(), 5);
    assert.equal(await poller.sweep(), 0);
    assert.equal(repo.messages.length, 5);
    fake.addNdr(ndr(6));
    assert.equal(await poller.sweep(), 1);
  });

  it('never contacts a shipment again after STOP, even for a new NDR', async () => {
    const { fake, repo, service } = setup();
    fake.addNdr(ndr(1));
    const [conv] = await service.startNew([ndr(1)], 'k', 'poller');
    await service.receiveMessage(conv.id, 'STOP');
    assert.equal((await service.startNew([ndr(2, 'AWB1')], 'k', 'poller')).length, 0);
    assert.equal(repo.convs.size, 1);
  });

  it('webhook and poller together open one conversation, and the webhook body is not trusted', async () => {
    const { fake, repo, service } = setup();
    fake.addNdr(ndr(1));
    const app = Fastify();
    registerWebhook(app, service, 'k');
    const hook = (payload: object) => app.inject({ method: 'POST', url: '/webhooks/tms', payload });
    assert.equal((await hook({ event: 'ndr.created', data: { awb: 'AWB1' } })).statusCode, 202);
    await hook({ awb: 'FAKE99', customer: { name: 'Mallory' } });
    assert.equal((await hook({ hello: 1 })).statusCode, 400);
    await new NdrPoller(service, 'k', 0).sweep();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(repo.convs.size, 1);
  });

  it('demo reuses the chat if the poller got to the NDR first', async () => {
    const { service, repo } = setup();
    const [first] = await service.startNew([ndr(1)], 'k', 'poller');
    const { conv, messages } = await service.startDemo(ndr(1), 'k');
    assert.equal(conv.id, first.id);
    assert.equal(messages.length, 1);
    assert.equal((await repo.getConversation(conv.id))!.conv.source, 'sandbox');
    const app = Fastify();
    registerDemoRoutes(app, service);
    await service.setTakeover(conv.id, true);
    await service.humanSend(conv.id, 'Ritu here');
    const seen = await app.inject({ method: 'GET', url: `/api/demo/conversations/${conv.id}/messages` });
    assert.deepEqual(seen.json().messages.at(-1), { role: 'human', text: 'Ritu here' });
    const [other] = await service.startNew([ndr(2)], 'k', 'poller');
    assert.equal((await app.inject({ method: 'GET', url: `/api/demo/conversations/${other.id}/messages` })).statusCode, 404);
  });
});

describe('ops api', () => {
  const auth = { user: 'ops', password: 'test-pass', secret: 'test-secret' };
  async function ops() {
    const s = setup();
    s.fake.addNdr(ndr(1));
    const [conv] = await s.service.startNew([ndr(1)], 'tms-key-value', 'poller');
    const app = Fastify();
    registerOpsRoutes(app, s.service, auth);
    const login = await app.inject({ method: 'POST', url: '/api/ops/login', payload: { user: 'ops', password: 'test-pass' } });
    const headers = { authorization: `Bearer ${login.json().token}` };
    const get = (url: string) => app.inject({ method: 'GET', url, headers });
    const post = (url: string, payload = {}) => app.inject({ method: 'POST', url, headers, payload });
    return { ...s, app, conv, get, post };
  }

  it('needs a valid login', async () => {
    const { app } = await ops();
    const bad = await app.inject({ method: 'POST', url: '/api/ops/login', payload: { user: 'ops', password: 'nope' } });
    assert.equal(bad.statusCode, 401);
    for (const url of ['/api/ops/conversations', '/api/ops/metrics']) assert.equal((await app.inject({ method: 'GET', url })).statusCode, 401);
    const t = signToken('ops', 's');
    assert.equal(verifyToken(t, 's'), 'ops');
    assert.equal(verifyToken(t, 'other'), null);
    assert.equal(verifyToken(t, 's', Date.now() + 13 * 3_600_000), null);
  });

  it('refuses every login when no password is set', async () => {
    const app = Fastify();
    registerOpsRoutes(app, setup().service, { user: '', password: '', secret: '' });
    assert.equal((await app.inject({ method: 'POST', url: '/api/ops/login', payload: { user: '', password: '' } })).statusCode, 503);
    assert.equal((await app.inject({ method: 'GET', url: '/api/ops/metrics', headers: { authorization: `Bearer ${signToken('x', '')}` } })).statusCode, 401);
  });

  it('lists with filters and never returns the TMS key', async () => {
    const { get, conv, service } = await ops();
    const all = await get('/api/ops/conversations');
    assert.equal(all.json().conversations.length, 1);
    assert.equal((await get('/api/ops/conversations?state=resolved')).json().conversations.length, 0);
    assert.equal((await get('/api/ops/conversations?awb=AWB1')).json().conversations.length, 1);
    assert.equal((await get('/api/ops/conversations?awb=NOPE')).json().conversations.length, 0);
    assert.equal((await get('/api/ops/conversations?replied=true')).json().conversations.length, 0);
    await service.receiveMessage(conv.id, 'hello');
    assert.equal((await get('/api/ops/conversations?replied=true')).json().conversations.length, 1);
    const one = await get(`/api/ops/conversations/${conv.id}`);
    assert.equal(one.json().messages[0].role, 'agent');
    assert.equal(one.json().timeline[0].type, 'NDR_RECEIVED');
    assert.doesNotMatch(all.body + one.body, /tms-key-value/);
  });

  it('takeover silences the bot, a person can send, and release hands back', async () => {
    const { service, post, conv } = await ops();
    const base = `/api/ops/conversations/${conv.id}`;
    assert.equal((await post(`${base}/send`, { text: 'hi' })).statusCode, 409);
    await post(`${base}/takeover`);
    assert.deepEqual((await service.receiveMessage(conv.id, 'tomorrow evening'))!.messages, []);
    assert.equal((await post(`${base}/send`, { text: 'This is Ritu' })).statusCode, 200);
    await post(`${base}/release`);
    assert.equal((await service.receiveMessage(conv.id, 'tomorrow evening'))!.conv.state, 'awaiting_confirm');
  });

  it('STOP during a takeover still opts out in the TMS and blocks the desk', async () => {
    const { service, fake, post, conv } = await ops();
    const base = `/api/ops/conversations/${conv.id}`;
    await post(`${base}/takeover`);
    await service.receiveMessage(conv.id, 'STOP');
    assert.equal(fake.shipments.get('AWB1')!.opted_out, true);
    assert.equal((await post(`${base}/send`, { text: 'wait!' })).statusCode, 409);
  });

  it('counts a return as resolved but not rescued', async () => {
    const { service, repo, fake } = setup();
    for (let i = 1; i <= 4; i++) fake.addNdr(ndr(i));
    const [a, b] = await service.startNew([1, 2, 3, 4].map((i) => ndr(i)), 'k', 'poller');
    for (const t of ['tomorrow evening', 'yes']) await service.receiveMessage(a.id, t);
    for (const t of ['I did not order this, cancel it', 'yes']) await service.receiveMessage(b.id, t);
    const m = computeMetrics(await repo.listConversations({}));
    assert.deepEqual([m.contacted, m.replied, m.resolved, m.rescued], [4, 2, 2, 1]);
    assert.equal(m.rescued_pct_of_contacted, 25);
    assert.equal(m.rescued_pct_of_replied, 50);
    assert.equal(m.llm_cost_inr_per_rescue, 0);
  });
});
