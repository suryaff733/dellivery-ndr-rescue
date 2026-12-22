import { it } from 'node:test';
import assert from 'node:assert/strict';
import { startKeepAwake } from '../src/keepAwake.js';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

it('keep-awake pings its own /health, survives a failed ping, and does nothing without a public address', async () => {
  const urls: string[] = [];
  const flaky = (async (u: string) => {
    urls.push(u);
    if (urls.length === 1) throw new Error('network');
    return new Response('{}');
  }) as unknown as typeof fetch;
  const on = startKeepAwake('https://app.example', 5, flaky);
  await wait(60);
  on.stop();
  assert.ok(urls.length >= 2);
  assert.equal(urls[0], 'https://app.example/health');
  assert.equal(on.status.lastPingOk, true);

  const before = urls.length;
  startKeepAwake('', 5, flaky);
  await wait(20);
  assert.equal(urls.length, before);
});
