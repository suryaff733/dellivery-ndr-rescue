import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { costInr } from './agent/llm.js';
import type { Conversation } from './agent/conversation.js';
import { config } from './config.js';
import { IpLimiter } from './demo.js';
import { actionForDesk, detailForDesk, messagesForDesk } from './privacy.js';
import type { RescueService } from './service.js';

export interface OpsAuth {
  user: string;
  password: string;
  secret: string;
}

const TOKEN_HOURS = 12;

/** Token = payload.signature. Sent as a Bearer header: the console and the API are different sites, so cookies would be blocked. */
export function signToken(user: string, secret: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ u: user, exp: now + TOKEN_HOURS * 3_600_000 })).toString('base64url');
  return `${payload}.${mac(payload, secret)}`;
}

export function verifyToken(token: string, secret: string, now = Date.now()): string | null {
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !same(sig, mac(payload, secret))) return null;
  try {
    const { u, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { u: string; exp: number };
    return exp > now ? u : null;
  } catch {
    return null;
  }
}

const mac = (s: string, secret: string) => createHmac('sha256', secret).update(s).digest('base64url');
/** Constant-time compare; hashing first makes the lengths equal. */
const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/** Rescued = the order will still be delivered. A confirmed return is resolved, but not rescued. */
export function computeMetrics(convs: Conversation[]) {
  const resolved = convs.filter((c) => c.state === 'resolved');
  const rescued = resolved.filter((c) => c.outcome && c.outcome.type !== 'rto');
  const replied = convs.filter((c) => c.lastCustomerAt);
  const minutes = resolved
    .filter((c) => c.resolvedAt)
    .map((c) => (Date.parse(c.resolvedAt!) - Date.parse(c.createdAt)) / 60_000)
    .sort((a, b) => a - b);
  const mid = Math.floor(minutes.length / 2);
  const median = !minutes.length ? null : minutes.length % 2 ? minutes[mid] : (minutes[mid - 1] + minutes[mid]) / 2;
  const llmInr = convs.reduce((sum, c) => sum + costInr({ inputTokens: c.llmInputTokens, outputTokens: c.llmOutputTokens }), 0);
  const pct = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 10 : null);
  const count = (key: (c: Conversation) => string | undefined) =>
    convs.reduce<Record<string, number>>((acc, c) => {
      const k = key(c);
      if (k) acc[k] = (acc[k] ?? 0) + 1;
      return acc;
    }, {});
  return {
    contacted: convs.length,
    replied: replied.length,
    resolved: resolved.length,
    rescued: rescued.length,
    rescued_pct_of_contacted: pct(rescued.length, convs.length),
    rescued_pct_of_replied: pct(rescued.length, replied.length),
    median_minutes_to_resolve: median === null ? null : Math.round(median * 10) / 10,
    llm_cost_inr: Math.round(llmInr * 10_000) / 10_000,
    llm_cost_inr_per_rescue: rescued.length ? Math.round((llmInr / rescued.length) * 10_000) / 10_000 : null,
    by_state: count((c) => c.state),
    by_outcome: count((c) => (c.state === 'resolved' ? c.outcome?.type : undefined)),
  };
}

const summary = (c: Conversation) => ({
  id: c.id,
  awb: c.awb,
  brand: c.brand,
  city: c.city,
  customer: c.customerName,
  reason: c.reason,
  language: c.language,
  state: c.state,
  source: c.source,
  human_takeover: c.humanTakeover,
  pending: config.opsShowPrivate ? c.pending : actionForDesk(c.pending),
  outcome: config.opsShowPrivate ? c.outcome : actionForDesk(c.outcome),
  created_at: c.createdAt,
  last_customer_at: c.lastCustomerAt,
  last_agent_at: c.lastAgentAt,
  resolved_at: c.resolvedAt,
});

type ListQuery = { state?: string; reason?: string; brand?: string; language?: string; source?: string; awb?: string; replied?: string; limit?: string };

export function registerOpsRoutes(
  app: FastifyInstance,
  service: RescueService,
  auth: OpsAuth = { user: config.opsUser, password: config.opsPassword, secret: config.opsSecret },
) {
  const configured = Boolean(auth.user && auth.password && auth.secret);
  const logins = new IpLimiter(20, 15 * 60_000);
  // Metrics read every conversation; the console refreshes every few seconds, so reuse the result briefly.
  let cached: { key: string; at: number; value: ReturnType<typeof computeMetrics> } | null = null;

  app.post<{ Body: { user?: string; password?: string } }>('/api/ops/login', async (req, reply) => {
    if (!configured) return reply.code(503).send({ error: 'Ops login is not configured on the server' });
    if (!logins.allow(req.ip)) return reply.code(429).send({ error: 'Too many login attempts. Try again in 15 minutes.' });
    const okUser = same(String(req.body?.user ?? ''), auth.user);
    const okPass = same(String(req.body?.password ?? ''), auth.password);
    if (!okUser || !okPass) return reply.code(401).send({ error: 'Wrong user or password' });
    return { token: signToken(auth.user, auth.secret), expires_in: TOKEN_HOURS * 3600 };
  });

  // Everything registered inside this block needs a valid token.
  app.register(async (ops) => {
    ops.addHook('preHandler', async (req, reply) => {
      const token = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
      if (!configured || !verifyToken(token, auth.secret)) return reply.code(401).send({ error: 'Please log in' });
    });

    ops.get<{ Querystring: ListQuery }>('/api/ops/conversations', async (req) => {
      const { state, reason, brand, language, source, awb } = req.query;
      const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit)) || 100, 1), 500);
      const list = await service.repo.listConversations({ state, reason, brand, language, source, awb, replied: req.query.replied === 'true', limit });
      return { conversations: list.map(summary) };
    });

    ops.get<{ Params: { id: string } }>('/api/ops/conversations/:id', async (req, reply) => {
      const s = await service.repo.getConversation(req.params.id);
      if (!s) return reply.code(404).send({ error: 'conversation not found' });
      const [messages, timeline] = await Promise.all([service.repo.getMessages(s.conv.id), service.repo.getTimeline(s.conv.awb)]);
      return {
        conversation: summary(s.conv),
        messages: (config.opsShowPrivate ? messages : messagesForDesk(messages)).map(({ role, text, at }) => ({ role, text, at })),
        timeline: timeline.map(({ type, detail, at }) => ({ type, detail: config.opsShowPrivate ? detail : detailForDesk(detail), at })),
      };
    });

    for (const [path, on] of [['takeover', true], ['release', false]] as const) {
      ops.post<{ Params: { id: string } }>(`/api/ops/conversations/:id/${path}`, async (req, reply) => {
        const conv = await service.setTakeover(req.params.id, on, auth.user);
        return conv ? { conversation: summary(conv) } : reply.code(404).send({ error: 'conversation not found' });
      });
    }

    ops.post<{ Params: { id: string }; Body: { text?: string } }>('/api/ops/conversations/:id/send', async (req, reply) => {
      const text = req.body?.text;
      if (typeof text !== 'string' || !text.trim() || text.length > 1000) return reply.code(400).send({ error: 'text (1-1000 chars) is required' });
      const res = await service.humanSend(req.params.id, text.trim());
      if (!res) return reply.code(404).send({ error: 'conversation not found' });
      return 'error' in res ? reply.code(409).send(res) : res;
    });

    ops.get<{ Querystring: ListQuery }>('/api/ops/metrics', async (req) => {
      const { reason, brand, language, source } = req.query;
      const key = JSON.stringify([reason, brand, language, source]);
      if (!cached || cached.key !== key || Date.now() - cached.at > 20_000) {
        const convs = await service.repo.listConversations({ reason, brand, language, source, limit: 50_000 });
        cached = { key, at: Date.now(), value: computeMetrics(convs) };
      }
      return cached.value;
    });
  });
}
