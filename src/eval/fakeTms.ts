import type { NdrEvent, Shipment } from '../tms/types.js';
import { allowedReattemptDates } from '../lib/time.js';

export interface FakeTmsOptions {
  failRate?: number; // share of requests answered with 500
  lostResponseRate?: number; // share of writes applied, then the response is lost
  now?: () => Date;
  seed?: number;
}

export interface WriteRecord {
  awb: string;
  kind: 'reattempt' | 'address' | 'payment-mode' | 'rto' | 'opt-out';
  body: Record<string, unknown>;
  idempotencyKey: string | null;
}

/**
 * An in-process imitation of the Dellivery TMS sandbox, plugged in as `fetch`.
 * Same routes, same error codes, same Idempotency-Key replay; plus injected
 * 500s and "applied but response lost" writes, to test our resilience.
 */
export class FakeTms {
  ndrs = new Map<string, NdrEvent>();
  shipments = new Map<string, Shipment>();
  writes: WriteRecord[] = []; // only writes that changed state (replays excluded)
  private replay = new Map<string, unknown>();
  private rand: () => number;

  constructor(private readonly opts: FakeTmsOptions = {}) {
    let s = opts.seed ?? 42;
    this.rand = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  }

  addNdr(ndr: NdrEvent) {
    this.ndrs.set(ndr.awb, ndr);
    this.shipments.set(ndr.awb, {
      awb: ndr.awb,
      status: 'NDR',
      payment_mode: ndr.payment_mode,
      address: { ...ndr.address },
      next_attempt: null,
      opted_out: false,
      timeline: [{ at: ndr.attempted_at, event: 'DELIVERY_FAILED', detail: ndr.reason_code }],
    });
  }

  writesFor(awb: string) {
    return this.writes.filter((w) => w.awb === awb);
  }

  fetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const isWrite = method === 'POST';

    if (this.rand() < (this.opts.failRate ?? 0)) return json(500, { error: { code: 'INTERNAL', message: 'Upstream timeout' } });

    const key = headers['Idempotency-Key'] ?? null;
    if (isWrite && key && this.replay.has(key)) return json(200, this.replay.get(key), { 'idempotent-replay': 'true' });

    const res = this.route(method, url, body, key);
    if (isWrite && res.status === 200 && key) this.replay.set(key, res.body);
    if (isWrite && res.status === 200 && this.rand() < (this.opts.lostResponseRate ?? 0)) {
      throw new Error('socket hang up (response lost after write applied)');
    }
    return json(res.status, res.body);
  }) as typeof fetch;

  private route(method: string, url: URL, body: Record<string, unknown>, key: string | null): { status: number; body: unknown } {
    const p = url.pathname;
    if (method === 'GET' && p === '/v1/ndr') {
      const awb = url.searchParams.get('awb');
      const data = awb ? [this.ndrs.get(awb)].filter(Boolean) : [...this.ndrs.values()];
      return { status: 200, body: { data, page: 1, per_page: 50, total: data.length, next_page: null } };
    }
    const pin = p.match(/^\/v1\/pincodes\/(\w+)$/);
    if (method === 'GET' && pin) {
      const valid = /^[1-9]\d{5}$/.test(pin[1]);
      return { status: 200, body: { pincode: pin[1], valid, serviceable: valid && !pin[1].startsWith('99') } };
    }
    const m = p.match(/^\/v1\/shipments\/([^/]+)(?:\/([a-z-]+))?$/);
    if (!m) return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'No such route' } } };
    const s = this.shipments.get(m[1]);
    if (!s) return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'No such shipment' } } };
    if (method === 'GET' && !m[2]) return { status: 200, body: s };

    const kind = m[2] as WriteRecord['kind'];
    const now = this.opts.now?.() ?? new Date();
    switch (kind) {
      case 'reattempt': {
        const allowed = allowedReattemptDates(now);
        if (!allowed.includes(String(body.date))) return { status: 422, body: { error: { code: 'BAD_DATE', message: 'bad date' } } };
        s.status = 'REATTEMPT_SCHEDULED';
        s.next_attempt = { date: String(body.date), slot: body.slot as 'morning' };
        break;
      }
      case 'address': {
        const pc = String(body.pincode);
        if (!/^[1-9]\d{5}$/.test(pc) || pc.startsWith('99')) return { status: 422, body: { error: { code: 'NOT_SERVICEABLE', message: 'We do not deliver to this pincode' } } };
        s.address = { line1: String(body.line1), landmark: String(body.landmark ?? ''), city: String(body.city), pincode: pc };
        break;
      }
      case 'payment-mode':
        s.payment_mode = 'PREPAID_PENDING';
        s.payment_link = `https://pay.example/${s.awb}`;
        break;
      case 'rto':
        s.status = 'RTO_CONFIRMED';
        break;
      case 'opt-out':
        s.opted_out = true;
        break;
      default:
        return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'No such route' } } };
    }
    this.writes.push({ awb: s.awb, kind, body, idempotencyKey: key });
    return { status: 200, body: s };
  }
}

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}
