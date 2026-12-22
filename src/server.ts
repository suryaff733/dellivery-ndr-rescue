import Fastify from 'fastify';
import { config } from './config.js';
import { RescueService } from './service.js';
import { TmsError } from './tms/client.js';
import { registerCors, registerDemoRoutes } from './demo.js';
import { registerWebhook, type IntakeStatus, type WebhookStatus } from './intake.js';
import type { KeepAwakeStatus } from './keepAwake.js';
import { registerTelegram, type TelegramBot, type TelegramStatus } from './telegram.js';
import { registerOpsRoutes } from './ops.js';

export interface HealthInfo {
  db: 'postgres' | 'memory';
  dbHost: string | null;
  dbError: string | null;
  poller?: IntakeStatus;
  keepAwake?: KeepAwakeStatus;
  telegram?: TelegramStatus;
}

export async function buildServer(service: RescueService, health: HealthInfo = { db: 'memory', dbHost: null, dbError: null }, bot?: TelegramBot) {
  // Request logs carry no bodies, so no customer PII ends up in logs.
  const app = Fastify({ logger: { level: 'info' }, trustProxy: true });

  registerCors(app);
  // Preflight requests need a matching route; the CORS hook answers them first.
  app.options('/api/demo/*', async (_req, reply) => reply.code(204).send());
  app.options('/api/ops/*', async (_req, reply) => reply.code(204).send());

  // Internal errors can name tables, hosts or values, so the caller only hears that something failed.
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const code = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    if (code === 500) req.log.error({ err: err.message }, 'request failed');
    return reply.code(code).send({ error: code === 500 ? 'Something went wrong, try again' : err.message });
  });
  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });

  const webhook: WebhookStatus = { received: 0, opened: 0 };
  app.get('/health', async () => ({ ok: true, ...health, dbHost: undefined, dbError: health.dbError && 'unavailable', webhook }));

  // ---------------- Eval hooks (used by the automated grader) ----------------
  if (config.evalHooksEnabled) {
    app.post<{ Body: { awb?: string; tms_api_key?: string } }>('/api/eval/conversations', async (req, reply) => {
      const { awb, tms_api_key } = req.body ?? {};
      if (!awb || !tms_api_key) return reply.code(400).send({ error: 'awb and tms_api_key are required' });
      try {
        const ndr = await service.tms(tms_api_key).getNdrByAwb(awb);
        if (!ndr) return reply.code(404).send({ error: `No NDR found for AWB ${awb}` });
        const { conv, messages } = await service.startConversation(ndr, tms_api_key, 'eval');
        return { conversation_id: conv.id, messages: messages.map((text) => ({ text })) };
      } catch (err) {
        if (err instanceof TmsError) return reply.code(err.status).send({ error: err.message });
        req.log.error({ err: (err as Error).message }, 'start conversation failed');
        return reply.code(502).send({ error: 'TMS unavailable, try again' });
      }
    });

    app.post<{ Params: { id: string }; Body: { text?: string } }>('/api/eval/conversations/:id/messages', async (req, reply) => {
      const text = req.body?.text;
      if (typeof text !== 'string') return reply.code(400).send({ error: 'text is required' });
      const res = await service.receiveMessage(req.params.id, text);
      if (!res) return reply.code(404).send({ error: 'conversation not found' });
      return { messages: res.messages.map((t) => ({ text: t })) };
    });
  }

  registerDemoRoutes(app, service);
  registerOpsRoutes(app, service);
  registerWebhook(app, service, config.tmsApiKey, webhook);
  if (bot) registerTelegram(app, bot);

  return app;
}
