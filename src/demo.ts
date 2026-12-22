import type { FastifyInstance } from 'fastify';
import { config } from './config.js';
import type { RescueService } from './service.js';
import { TmsError } from './tms/client.js';

const REASONS = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];
const LANGS = ['en', 'hinglish', 'hi', 'ta'];
const DEMO_NAMES = ['Asha Verma', 'Ravi Kumar', 'Meena Iyer', 'Arjun Singh', 'Priya Nair'];

/** Small per-IP limit so the public demo can't flood the TMS sandbox. */
export class IpLimiter {
  private hits = new Map<string, number[]>();
  constructor(private readonly max: number, private readonly windowMs: number) {}
  allow(ip: string) {
    const now = Date.now();
    const list = (this.hits.get(ip) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length >= this.max) return false;
    list.push(now);
    this.hits.set(ip, list);
    return true;
  }
}

/** Creates a made-up customer with a failed delivery in the TMS sandbox and opens the chat. Used by the web page and Telegram. */
export async function startSandboxChat(service: RescueService, tmsKey: string, reason: string, language: string) {
  const ndr = await service.tms(tmsKey).createSandboxNdr({ reason_code: reason, language, customer_name: DEMO_NAMES[Math.floor(Math.random() * DEMO_NAMES.length)] });
  const { conv, messages } = await service.startDemo(ndr, tmsKey);
  // Shown so the visitor knows who they are playing. The customer is made up, so the name is not personal data.
  const customer = { name: ndr.customer.name, brand: conv.brand, items: conv.items ?? [], cod_amount: conv.paymentMode === 'COD' ? (conv.codAmount ?? null) : null };
  return { conv, messages, customer };
}

/**
 * Public demo API for the web frontend. Uses the server's own sandbox TMS key, so no key
 * ever reaches the browser, and only touches conversations it started itself (source "sandbox").
 */
export function registerDemoRoutes(app: FastifyInstance, service: RescueService) {
  const starts = new IpLimiter(20, 60 * 60_000);
  const msgs = new IpLimiter(120, 60 * 60_000);

  const sandboxConv = async (id: string) => {
    const s = await service.repo.getConversation(id);
    return s && s.conv.source === 'sandbox' ? s : null;
  };

  app.post<{ Body: { reason?: string; language?: string } }>('/api/demo/start', async (req, reply) => {
    if (!config.tmsApiKey) return reply.code(503).send({ error: 'Demo is not configured (no TMS key on the server)' });
    if (!starts.allow(req.ip)) return reply.code(429).send({ error: 'Too many demo chats from your network. Try again later.' });
    const reason = REASONS.includes(req.body?.reason ?? '') ? req.body!.reason! : 'CUSTOMER_NOT_REACHABLE';
    const language = LANGS.includes(req.body?.language ?? '') ? req.body!.language! : 'en';
    try {
      const { conv, messages, customer } = await startSandboxChat(service, config.tmsApiKey, reason, language);
      return { conversation_id: conv.id, awb: conv.awb, reason: conv.reason, language: conv.language, customer, messages: messages.map((text) => ({ text })) };
    } catch (err) {
      if (err instanceof TmsError) return reply.code(err.status).send({ error: err.message });
      req.log.error({ err: (err as Error).message }, 'demo start failed');
      return reply.code(502).send({ error: 'TMS unavailable, try again' });
    }
  });

  app.post<{ Params: { id: string }; Body: { text?: string } }>('/api/demo/conversations/:id/messages', async (req, reply) => {
    const text = req.body?.text;
    if (typeof text !== 'string' || !text.trim() || text.length > 1000) return reply.code(400).send({ error: 'text (1-1000 chars) is required' });
    if (!msgs.allow(req.ip)) return reply.code(429).send({ error: 'Too many messages. Slow down a little.' });
    if (!(await sandboxConv(req.params.id))) return reply.code(404).send({ error: 'conversation not found' });
    const res = await service.receiveMessage(req.params.id, text);
    if (!res) return reply.code(404).send({ error: 'conversation not found' });
    return { messages: res.messages.map((t) => ({ text: t })), state: res.conv.state, ...(res.saved !== text && { saved: res.saved }) };
  });

  /** The chat so far. The page polls this to show messages from the desk; it reads only our database, not the TMS. */
  app.get<{ Params: { id: string } }>('/api/demo/conversations/:id/messages', async (req, reply) => {
    if (!(await sandboxConv(req.params.id))) return reply.code(404).send({ error: 'conversation not found' });
    return { messages: (await service.repo.getMessages(req.params.id)).map(({ role, text }) => ({ role, text })) };
  });

  /** Conversation state plus what the TMS now shows for the shipment (no address lines, no name). */
  app.get<{ Params: { id: string } }>('/api/demo/conversations/:id', async (req, reply) => {
    const s = await sandboxConv(req.params.id);
    if (!s) return reply.code(404).send({ error: 'conversation not found' });
    const { conv, tmsKey } = s;
    let shipment = null;
    try {
      const sh = await service.tms(tmsKey).getShipment(conv.awb);
      shipment = {
        status: sh.status,
        payment_mode: sh.payment_mode,
        next_attempt: sh.next_attempt,
        opted_out: sh.opted_out,
        pincode: sh.address?.pincode ?? null,
        timeline: (sh.timeline ?? []).map((t) => ({ at: t.at, event: t.event })),
      };
    } catch {
      // TMS hiccup: show the conversation anyway.
    }
    return {
      conversation_id: conv.id,
      awb: conv.awb,
      reason: conv.reason,
      language: conv.language,
      state: conv.state,
      outcome: conv.outcome ? { type: conv.outcome.type } : null,
      llm_tokens: conv.llmInputTokens + conv.llmOutputTokens,
      shipment,
    };
  });
}

/** CORS for the separately hosted frontend. Origins come from CORS_ORIGINS (comma list); *.vercel.app previews are allowed too. */
export function registerCors(app: FastifyInstance) {
  const allowed = (process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = (origin: string) => allowed.includes(origin) || /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    if (!origin || !ok(origin) || !(req.url.startsWith('/api/demo') || req.url.startsWith('/api/ops') || req.url === '/health')) return;
    reply.header('Access-Control-Allow-Origin', origin);
    reply.header('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      reply.header('Access-Control-Allow-Headers', 'content-type, authorization');
      reply.header('Access-Control-Max-Age', '86400');
      return reply.code(204).send();
    }
  });
}
