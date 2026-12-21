import { createHash } from 'node:crypto';
import { RateLimiter } from './rateLimiter.js';
import type { Address, NdrEvent, NdrPage, Pincode, Shipment, Slot } from './types.js';

/** An error the TMS returned on purpose (4xx other than 429). Retrying will not help. */
export class TmsError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(`TMS ${status} ${code}: ${message}`);
  }
}

/** We gave up after retries: the TMS kept failing (5xx, 429 or network). */
export class TmsUnavailableError extends Error {}

export interface TmsClientOptions {
  baseUrl: string;
  apiKey: string;
  requestsPerMinute?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  onRequest?: (info: { method: string; path: string; attempt: number; status?: number; error?: string }) => void;
}

/**
 * Stable Idempotency-Key for one business action on one NDR.
 * Same NDR + same action => same key, so a retry (by us, or after a crash)
 * can never double-book. The TMS replays the first result for a repeated key.
 */
export function idempotencyKey(ndrId: string, action: string): string {
  return createHash('sha256').update(`${ndrId}:${action}`).digest('hex').slice(0, 32);
}

// One limiter per API key, shared by every client using that key.
const limiters = new Map<string, RateLimiter>();

export class TmsClient {
  private readonly limiter: RateLimiter;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: TmsClientOptions) {
    const keyId = createHash('sha256').update(opts.apiKey).digest('hex');
    if (!limiters.has(keyId)) limiters.set(keyId, new RateLimiter(opts.requestsPerMinute ?? 28));
    this.limiter = limiters.get(keyId)!;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  // ---------- reads ----------

  listNdr(params: { status?: 'open' | 'closed'; page?: number; perPage?: number } = {}): Promise<NdrPage> {
    const q = new URLSearchParams({
      page: String(params.page ?? 1),
      per_page: String(params.perPage ?? 50),
    });
    if (params.status) q.set('status', params.status);
    return this.request<NdrPage>('GET', `/v1/ndr?${q}`);
  }

  /** Walks every page until next_page is null. */
  async *iterateNdr(status: 'open' | 'closed' = 'open', perPage = 50): AsyncGenerator<NdrEvent> {
    let page: number | null = 1;
    while (page !== null) {
      const res: NdrPage = await this.listNdr({ status, page, perPage });
      for (const ev of res.data) yield ev;
      page = res.next_page;
    }
  }

  async getNdrByAwb(awb: string): Promise<NdrEvent | null> {
    const res = await this.request<NdrPage>('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`);
    return res.data[0] ?? null;
  }

  getShipment(awb: string): Promise<Shipment> {
    return this.request<Shipment>('GET', `/v1/shipments/${encodeURIComponent(awb)}`);
  }

  checkPincode(pincode: string): Promise<Pincode> {
    return this.request<Pincode>('GET', `/v1/pincodes/${encodeURIComponent(pincode)}`);
  }

  // ---------- writes (always idempotent) ----------

  scheduleReattempt(awb: string, body: { date: string; slot: Slot; note?: string }, key: string) {
    return this.request<Shipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/reattempt`, body, key);
  }

  updateAddress(awb: string, body: Address, key: string) {
    return this.request<Shipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/address`, body, key);
  }

  switchToPrepaid(awb: string, key: string) {
    return this.request<Shipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`, { mode: 'prepaid' }, key);
  }

  confirmRto(awb: string, reason: string, key: string) {
    return this.request<Shipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/rto`, { reason }, key);
  }

  optOut(awb: string, key: string) {
    return this.request<Shipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/opt-out`, {}, key);
  }

  registerWebhook(url: string) {
    return this.request<unknown>('POST', '/v1/webhooks', { url });
  }

  createSandboxNdr(body: { reason_code: string; language: string; customer_name: string }) {
    return this.request<NdrEvent>('POST', '/v1/sandbox/ndr', body);
  }

  // ---------- transport ----------

  /**
   * One HTTP call with: rate limiting, timeout, and retries with exponential
   * backoff + jitter on network errors, 5xx and 429 (honouring Retry-After).
   * 4xx errors are returned at once as TmsError. A write keeps the same
   * Idempotency-Key on every retry, so a lost response cannot double-book.
   */
  async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, idemKey?: string): Promise<T> {
    const maxAttempts = this.opts.maxAttempts ?? 6;
    const base = this.opts.baseDelayMs ?? 500;
    const cap = this.opts.maxDelayMs ?? 8000;
    let lastError = 'unknown';

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await this.limiter.acquire();
      let res: Response;
      try {
        res = await this.fetchImpl(this.opts.baseUrl + path, {
          method,
          headers: {
            Authorization: `Bearer ${this.opts.apiKey}`,
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(idemKey ? { 'Idempotency-Key': idemKey } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000),
        });
      } catch (err) {
        // Network error or timeout. For a write the TMS may still have applied it;
        // retrying with the same Idempotency-Key is safe.
        lastError = (err as Error).message;
        this.opts.onRequest?.({ method, path, attempt, error: lastError });
        await this.sleep(backoff(attempt, base, cap));
        continue;
      }

      this.opts.onRequest?.({ method, path, attempt, status: res.status });

      if (res.ok) return (await res.json()) as T;

      if (res.status === 429) {
        const retryAfterMs = Number(res.headers.get('retry-after') ?? '2') * 1000;
        this.limiter.pause(retryAfterMs);
        lastError = '429 rate limited';
        await this.sleep(retryAfterMs);
        continue;
      }

      if (res.status >= 500) {
        lastError = `${res.status} ${await safeText(res)}`;
        await this.sleep(backoff(attempt, base, cap));
        continue;
      }

      const payload = (await safeJson(res)) as { error?: { code?: string; message?: string } } | null;
      throw new TmsError(res.status, payload?.error?.code ?? 'UNKNOWN', payload?.error?.message ?? res.statusText);
    }

    throw new TmsUnavailableError(`TMS ${method} ${path} failed after ${maxAttempts} attempts: ${lastError}`);
  }
}

function backoff(attempt: number, base: number, cap: number): number {
  const exp = Math.min(cap, base * 2 ** (attempt - 1));
  return Math.round(exp / 2 + Math.random() * (exp / 2)); // "equal jitter"
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 200);
  } catch {
    return '';
  }
}

async function safeJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}
