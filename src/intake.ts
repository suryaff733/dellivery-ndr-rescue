import type { FastifyInstance } from 'fastify';
import { config } from './config.js';
import type { RescueService } from './service.js';

export interface IntakeStatus {
  running: boolean;
  lastSweepAt: string | null; // last time the whole feed was read
  lastSweepSeen: number;
  started: number; // conversations opened since the server started
  lastError: string | null;
}

export interface WebhookStatus {
  received: number;
  opened: number; // conversations the webhook opened before the poller did
}

/**
 * Reads every page of the open NDR feed and opens a conversation for each NDR we have not
 * contacted. This is the source of truth: the TMS webhook is faster but drops events.
 */
export class NdrPoller {
  readonly status: IntakeStatus = { running: false, lastSweepAt: null, lastSweepSeen: 0, started: 0, lastError: null };
  constructor(
    private readonly service: RescueService,
    private readonly tmsKey: string,
    private readonly pageGapMs = config.pollPageGapMs,
  ) {}

  /** One pass over the feed. Each page is saved before the next is read, so a failure loses nothing. */
  async sweep(): Promise<number> {
    let page: number | null = 1;
    let seen = 0;
    let started = 0;
    while (page !== null) {
      const res = await this.service.tms(this.tmsKey).listNdr({ status: 'open', page });
      const created = await this.service.startNew(res.data, this.tmsKey, 'poller');
      seen += res.data.length;
      started += created.length;
      this.status.started += created.length;
      page = res.next_page;
      if (page !== null) await wait(this.pageGapMs);
    }
    this.status.lastSweepAt = new Date().toISOString();
    this.status.lastSweepSeen = seen;
    return started;
  }

  /** Sweeps forever. The pause starts when a sweep ends, so sweeps never overlap. */
  start(log: (msg: string) => void) {
    if (this.status.running) return;
    this.status.running = true;
    void (async () => {
      for (;;) {
        try {
          const n = await this.sweep();
          this.status.lastError = null;
          if (n) log(`poller: opened ${n} conversations`);
        } catch (err) {
          this.status.lastError = 'sweep failed, will retry';
          log(`poller: sweep failed, will retry: ${(err as Error).message}`);
        }
        await wait(config.pollEveryMs);
      }
    })();
  }
}

/**
 * Fast path: the TMS posts ndr.created here. The caller is not authenticated, so nothing in the
 * body is trusted except the AWB, and the NDR itself is read back from the TMS.
 */
export function registerWebhook(app: FastifyInstance, service: RescueService, tmsKey = config.tmsApiKey, status: WebhookStatus = { received: 0, opened: 0 }) {
  let recent: number[] = [];
  app.post('/webhooks/tms', async (req, reply) => {
    status.received += 1;
    const awb = findAwb(req.body);
    if (!awb) return reply.code(400).send({ error: 'awb is required' });
    if (!tmsKey) return reply.code(503).send({ error: 'intake is not configured' });
    // Cap look-ups so a flood can't use up the TMS rate limit. The poller picks up anything skipped.
    recent = recent.filter((t) => Date.now() - t < 60_000);
    if (recent.length >= 8) return reply.code(202).send({ accepted: false });
    recent.push(Date.now());
    // Answer at once; a slow webhook reply could make the TMS give up on us.
    void (async () => {
      const ndr = await service.tms(tmsKey).getNdrByAwb(awb);
      if (ndr) status.opened += (await service.startNew([ndr], tmsKey, 'poller')).length;
    })().catch((err) => req.log.error({ err: (err as Error).message }, 'webhook intake failed; the poller will retry'));
    return reply.code(202).send({ accepted: true });
  });
}

/** The payload shape is undocumented: accept the AWB at the top level or one level down. */
function findAwb(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  for (const o of [body, ...Object.values(body)]) {
    const awb = o && typeof o === 'object' ? (o as { awb?: unknown }).awb : null;
    if (typeof awb === 'string' && /^[A-Za-z0-9-]{4,40}$/.test(awb)) return awb;
  }
  return null;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
