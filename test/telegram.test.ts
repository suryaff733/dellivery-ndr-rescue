import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRepo } from '../src/db/repo.js';
import { RescueService } from '../src/service.js';
import { buildServer } from '../src/server.js';
import { TelegramBot } from '../src/telegram.js';
import { TmsClient } from '../src/tms/client.js';
import type { NdrEvent } from '../src/tms/types.js';
import { FakeTms } from '../src/eval/fakeTms.js';

const TOKEN = '123456:TEST-token';
let n = 0;
function setup(opts: { startFails?: boolean; telegramDown?: boolean } = {}) {
  let clock = new Date('2026-12-22T04:30:00Z');
  const now = () => clock;
  const fake = new FakeTms({ now });
  const repo = new MemoryRepo();
  const service = new RescueService({
    repo, now, llm: async () => null,
    tmsFactory: (key) => new TmsClient({ baseUrl: 'https://fake', apiKey: key, requestsPerMinute: 1e6, fetchImpl: fake.fetch, sleep: async () => {} }),
  });
  const calls: Array<{ method: string; body: any }> = [];
  const logs: string[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    if (opts.telegramDown) throw new Error(`cannot reach ${url}`);
    const method = String(url).split('/').pop()!;
    calls.push({ method, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ ok: true, result: method === 'getMe' ? { username: 'rescue_bot' } : true }));
  }) as unknown as typeof fetch;
  let awb = '';
  const bot = new TelegramBot(service, TOKEN, (m) => logs.push(m), fetchImpl, async (reason, language) => {
    if (opts.startFails) throw new Error('TMS down');
    awb = `TG${++n}`;
    const ndr: NdrEvent = {
      ndr_id: `NTG${n}`, awb, brand: 'boAt', reason_code: reason, courier_remark: '', attempt_no: 1, attempted_at: now().toISOString(), payment_mode: 'COD', cod_amount: 499,
      customer: { name: 'Asha Verma', phone: '9876543210', preferred_language: language }, address: { line1: '1 Old St', city: 'Pune', pincode: '411001' }, items: [],
    };
    fake.addNdr(ndr);
    const { conv, messages } = await service.startDemo(ndr, 'k');
    return { conv, messages, customer: { name: ndr.customer.name, brand: 'boAt', items: [], cod_amount: 499 } };
  });
  let update = 100;
  const chat = { id: 777, type: 'private' };
  const text = (t: string | undefined, id = ++update) => bot.handle({ update_id: id, message: { message_id: id, text: t, chat } });
  const tap = (data: string, messageId = 5) => bot.handle({ update_id: ++update, callback_query: { id: 'q', data, message: { message_id: messageId, chat } } });
  const sent = () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.body);
  const last = () => sent()[sent().length - 1];
  const begin = async (lang = 'en', reason = 'CUSTOMER_NOT_REACHABLE') => { await text('/start'); await tap(`lang:${lang}`); await tap(`go:${reason}`); };
  return { bot, service, repo, calls, logs, text, tap, sent, last, begin, writes: () => fake.writesFor(awb), convId: () => repo.links.get('777')!.conversationId!, tick: (min: number) => (clock = new Date(clock.getTime() + min * 60_000)) };
}

describe('telegram', () => {
  it('goes from /start to a booked delivery with buttons', async () => {
    const t = setup();
    await t.text('/start');
    assert.equal(t.last().reply_markup.inline_keyboard.flat().length, 4);
    await t.tap('lang:hinglish');
    assert.equal(t.last().reply_markup.inline_keyboard.length, 5);
    await t.tap('go:CUSTOMER_NOT_REACHABLE');
    assert.match(t.last().text, /Namaste Asha/);
    await t.text('kal shaam ko bhej do');
    const yes = t.last().reply_markup.inline_keyboard[0][0];
    assert.equal(yes.text, 'Haan');
    assert.equal(t.writes().length, 0);
    await t.tap(yes.callback_data);
    assert.match(t.last().text, /Ho gaya/);
    await t.tap(yes.callback_data);
    assert.equal(t.writes().length, 1);
  });

  it('an old Yes button cannot confirm a newer offer', async () => {
    const t = setup();
    await t.begin();
    await t.text('tomorrow evening');
    const old = t.last().reply_markup.inline_keyboard[0][0].callback_data;
    await t.text('cancel the order');
    await t.tap(old);
    assert.equal(t.writes().length, 0);
  });

  it('ignores an update delivered twice', async () => {
    const t = setup();
    await t.begin();
    await t.text('tomorrow evening', 500);
    const count = t.sent().length;
    await t.text('tomorrow evening', 500);
    assert.equal(t.sent().length, count);
  });

  it('deletes a card number from the chat and does not store it', async () => {
    const t = setup();
    await t.begin();
    await t.text('my card is 4111 1111 1111 1111');
    assert.equal(t.calls.filter((c) => c.method === 'deleteMessage').length, 1);
    assert.doesNotMatch(JSON.stringify(t.repo.messages), /4111/);
  });

  it('stays silent after STOP, also for the desk and reminders', async () => {
    const t = setup();
    await t.begin();
    await t.text('/stop');
    const count = t.sent().length;
    await t.text('hello');
    await t.service.humanSend(t.convId(), 'hi');
    assert.equal(t.sent().length, count);
    assert.equal(t.writes()[0].kind, 'opt-out');
  });

  it('delivers desk messages and the reminder', async () => {
    const t = setup();
    await t.begin();
    t.tick(31);
    await t.service.runReminders();
    await new Promise((r) => setTimeout(r, 5));
    assert.match(t.last().text, /Reminder/);
    await t.service.setTakeover(t.convId(), true);
    await t.service.humanSend(t.convId(), 'This is Ravi from the desk');
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(t.last().text, 'This is Ravi from the desk');
  });

  it('books with taps alone, in every language', async () => {
    for (const [lang, done] of [['en', /Done/], ['hinglish', /Ho gaya/], ['hi', /हो गया/], ['ta', /முடிந்தது/]] as const) {
      for (const i of [0, 1, 2, 3]) {
        const t = setup();
        await t.begin(lang);
        const day = t.last().reply_markup.inline_keyboard.flat()[i];
        await t.tap(day.callback_data);
        const slots = t.last().reply_markup.inline_keyboard.flat();
        await t.tap(slots[slots.length - 1].callback_data);
        const yes = t.last().reply_markup.inline_keyboard[0][0];
        await t.tap(yes.callback_data);
        assert.match(t.last().text, done, `${lang} day ${i}`);
        assert.equal(t.writes().length, 1);
        assert.equal((t.writes()[0].body as { date: string }).date, day.callback_data.split(':')[1]);
        await t.tap(day.callback_data); // an old button after booking changes nothing
        assert.match(t.last().text, done);
      }
    }
  });

  it('a day button from yesterday, or from another chat, does nothing', async () => {
    const t = setup();
    await t.begin();
    const today = t.last().reply_markup.inline_keyboard.flat()[0].callback_data;
    t.tick(24 * 60);
    const count = t.sent().length;
    await t.tap(today);
    assert.equal(t.sent().length, count);
    await t.text('/new');
    await t.tap('go:CUSTOMER_NOT_REACHABLE', 9);
    const after = t.sent().length;
    await t.tap(today.replace(/^day:[^:]+/, 'day:2026-12-24'));
    assert.equal(t.sent().length, after);
  });

  it('keeps working when Telegram restarts its update numbers', async () => {
    const t = setup();
    await t.text('/start', 900_000_000);
    const count = t.sent().length;
    await t.text('/start', 5_000);
    assert.equal(t.sent().length, count + 1);
  });

  it('answers a map location without keeping it, reads captions, and /help keeps the chat', async () => {
    const t = setup();
    await t.begin('hi', 'ADDRESS_ISSUE');
    await t.bot.handle({ update_id: 5000, message: { message_id: 1, location: { latitude: 18.52, longitude: 73.85 }, chat: { id: 777, type: 'private' } } });
    assert.match(t.last().text, /मैप लोकेशन/);
    assert.doesNotMatch(JSON.stringify(t.repo.messages), /18\.52/);
    const id = t.convId();
    await t.text('/help', 5001);
    assert.equal(t.convId(), id);
    await t.bot.handle({ update_id: 5002, message: { message_id: 2, caption: 'kal shaam', chat: { id: 777, type: 'private' } } });
    assert.match(t.last().text, /shaam \(4-8\)/);
  });

  it('tapping a problem twice opens one chat, and a flood gets one warning', async () => {
    const t = setup();
    await t.begin();
    const id = t.convId();
    await t.tap('go:CUSTOMER_NOT_REACHABLE');
    assert.equal(t.convId(), id);
    for (let i = 0; i < 130; i++) await t.text('hello');
    assert.equal(t.sent().filter((m) => /lot of messages/.test(m.text)).length, 1);
  });

  it('handles photos, groups, a missing chat and a TMS failure', async () => {
    const t = setup();
    await t.text('hello');
    assert.match(t.last().text, /Choose a language/);
    await t.text(undefined);
    assert.match(t.last().text, /only read text/);
    const count = t.sent().length;
    await t.bot.handle({ update_id: 999, message: { message_id: 1, text: '/start', chat: { id: -5, type: 'group' } } });
    await t.bot.handle({} as never);
    assert.equal(t.sent().length, count);
    const f = setup({ startFails: true });
    await f.begin();
    assert.match(f.last().text, /try again/);
  });

  it('accepts only calls with the secret, and never logs the token', async () => {
    const t = setup();
    const app = await buildServer(t.service, { db: 'memory', dbHost: null, dbError: null }, t.bot);
    const payload = { update_id: 1, message: { message_id: 1, text: '/start', chat: { id: 777, type: 'private' } } };
    const post = (secret?: string) => app.inject({ method: 'POST', url: '/webhooks/telegram', payload, headers: secret ? { 'x-telegram-bot-api-secret-token': secret } : {} });
    assert.equal((await post()).statusCode, 401);
    assert.equal((await post('wrong')).statusCode, 401);
    assert.equal(t.calls.length, 0);
    assert.equal((await post(t.bot.secret)).statusCode, 200);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(t.sent().length, 1);

    const down = setup({ telegramDown: true });
    await down.bot.connect('https://x.test', 2, 1);
    await down.text('/start');
    assert.equal(down.bot.status.ready, false);
    assert.ok(down.logs.length > 0);
    assert.doesNotMatch(down.logs.join(), /TEST-token/);
  });

  it('registers its address once connected', async () => {
    const t = setup();
    await t.bot.connect('https://x.test');
    const hook = t.calls.find((c) => c.method === 'setWebhook')!.body;
    assert.equal(hook.url, 'https://x.test/webhooks/telegram');
    assert.equal(hook.secret_token, t.bot.secret);
    assert.deepEqual(t.bot.status, { username: 'rescue_bot', ready: true, lastError: null });
  });

  it('keeps trying to connect, and resends only when the connection never opened', async () => {
    let n = 0;
    const fail = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } });
    const make = (f: () => Response) => new TelegramBot({ repo: {} } as never, TOKEN, () => {}, (async () => (n++, f())) as unknown as typeof fetch);
    const late = make(() => {
      if (n <= 20) throw fail('ETIMEDOUT');
      return new Response(JSON.stringify({ ok: true, result: { username: 'rescue_bot' } }));
    });
    await late.connect('https://x.test', Infinity, 0);
    assert.deepEqual(late.status, { username: 'rescue_bot', ready: true, lastError: null });

    n = 0;
    const reset = make(() => { throw fail('ECONNRESET'); });
    await reset.connect('https://x.test', 1);
    assert.equal(n, 1);
    assert.equal(reset.status.lastError, 'getMe failed (ECONNRESET)');
  });
});
