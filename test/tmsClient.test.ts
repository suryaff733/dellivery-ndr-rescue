import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TmsClient, TmsError, TmsUnavailableError, idempotencyKey } from '../src/tms/client.js';
import { RateLimiter } from '../src/tms/rateLimiter.js';

type Call = { url: string; init: RequestInit };

function fakeFetch(responses: Array<Response | Error>) {
  const calls: Call[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('no more fake responses');
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

let keyCounter = 0;
function client(responses: Array<Response | Error>, extra: Partial<ConstructorParameters<typeof TmsClient>[0]> = {}) {
  const f = fakeFetch(responses);
  const sleeps: number[] = [];
  const c = new TmsClient({
    baseUrl: 'https://tms.test',
    apiKey: `test-key-${keyCounter++}`, // fresh limiter per test
    requestsPerMinute: 1000,
    fetchImpl: f.impl,
    sleep: async (ms) => void sleeps.push(ms),
    ...extra,
  });
  return { c, calls: f.calls, sleeps };
}

describe('TmsClient retries', () => {
  it('retries 5xx and then succeeds', async () => {
    const { c, calls } = client([json(500, {}), json(503, {}), json(200, { awb: 'A1', status: 'NDR' })]);
    const s = await c.getShipment('A1');
    assert.equal(s.awb, 'A1');
    assert.equal(calls.length, 3);
  });

  it('retries network errors', async () => {
    const { c, calls } = client([new Error('ECONNRESET'), json(200, { pincode: '560038', valid: true, serviceable: true })]);
    assert.equal((await c.checkPincode('560038')).serviceable, true);
    assert.equal(calls.length, 2);
  });

  it('honours Retry-After on 429', async () => {
    const { c, sleeps } = client([json(429, {}, { 'retry-after': '7' }), json(200, { awb: 'A1' })]);
    await c.getShipment('A1');
    assert.ok(sleeps.includes(7000));
  });

  it('does not retry 4xx and exposes the TMS error code', async () => {
    const { c, calls } = client([json(422, { error: { code: 'NOT_SERVICEABLE', message: 'We do not deliver' } })]);
    const err = await c.updateAddress('A1', { line1: 'x', city: 'y', pincode: '999999' }, 'k').catch((e) => e);
    assert.ok(err instanceof TmsError);
    assert.equal(err.code, 'NOT_SERVICEABLE');
    assert.equal(calls.length, 1);
  });

  it('gives up after maxAttempts with TmsUnavailableError', async () => {
    const { c, calls } = client([json(500, {}), json(500, {}), json(500, {})], { maxAttempts: 3 });
    await assert.rejects(c.getShipment('A1'), TmsUnavailableError);
    assert.equal(calls.length, 3);
  });
});

describe('idempotent writes', () => {
  it('sends the same Idempotency-Key on every retry of a write (lost response case)', async () => {
    const key = idempotencyKey('NDR1', 'reattempt');
    const { c, calls } = client([
      new Error('socket hang up'), // write applied but response lost
      json(200, { awb: 'A1', status: 'REATTEMPT_SCHEDULED' }, { 'idempotent-replay': 'true' }),
    ]);
    await c.scheduleReattempt('A1', { date: '2026-12-23', slot: 'morning' }, key);
    const keys = calls.map((x) => (x.init.headers as Record<string, string>)['Idempotency-Key']);
    assert.deepEqual(keys, [key, key]);
  });

  it('derives a stable key per NDR and action', () => {
    assert.equal(idempotencyKey('NDR1', 'reattempt'), idempotencyKey('NDR1', 'reattempt'));
    assert.notEqual(idempotencyKey('NDR1', 'reattempt'), idempotencyKey('NDR2', 'reattempt'));
    assert.notEqual(idempotencyKey('NDR1', 'reattempt'), idempotencyKey('NDR1', 'rto'));
  });
});

describe('pagination', () => {
  it('walks pages until next_page is null', async () => {
    const ev = (id: string) => ({ ndr_id: id, awb: id });
    const { c, calls } = client([
      json(200, { data: [ev('1'), ev('2')], page: 1, per_page: 2, total: 3, next_page: 2 }),
      json(200, { data: [ev('3')], page: 2, per_page: 2, total: 3, next_page: null }),
    ]);
    const ids: string[] = [];
    for await (const e of c.iterateNdr('open', 2)) ids.push(e.ndr_id);
    assert.deepEqual(ids, ['1', '2', '3']);
    assert.ok(calls[1].url.includes('page=2'));
  });
});

describe('RateLimiter', () => {
  it('never lets more than `limit` calls through in one window', async () => {
    let t = 0;
    const waits: number[] = [];
    const rl = new RateLimiter(3, 60_000, () => t, async (ms) => {
      waits.push(ms);
      t += ms;
    });
    for (let i = 0; i < 4; i++) await rl.acquire();
    assert.deepEqual(waits, [60_000]); // the 4th call waited for the window
  });
});
