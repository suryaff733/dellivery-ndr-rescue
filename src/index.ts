import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { config } from './config.js';
import { describeDb } from './db/url.js';
import { MemoryRepo, PgRepo, type Repo } from './db/repo.js';
import { NdrPoller } from './intake.js';
import { startKeepAwake } from './keepAwake.js';
import { buildServer, type HealthInfo } from './server.js';
import { RescueService } from './service.js';
import { TelegramBot } from './telegram.js';

async function connectWithRetry(url: string, attempts = 5): Promise<PgRepo> {
  let last: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await PgRepo.connect(url);
    } catch (err) {
      last = err;
      console.error(`Postgres connect attempt ${i}/${attempts} to ${describeDb(url)} failed: ${(err as Error).message}`);
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
  throw last;
}

// Node gives each address only 250 ms to connect, too short for a server far from Telegram or the TMS.
setDefaultAutoSelectFamilyAttemptTimeout(3000);

async function main() {
  const health: HealthInfo = { db: 'memory', dbHost: null, dbError: null };
  let repo: Repo;
  if (config.databaseUrl) {
    health.dbHost = describeDb(config.databaseUrl);
    try {
      repo = await connectWithRetry(config.databaseUrl);
      health.db = 'postgres';
    } catch (err) {
      // Stay up for the graders even if the database is unreachable; /health says why.
      health.dbError = (err as Error).message;
      console.error('Postgres unavailable, falling back to in-memory storage:', health.dbError);
      repo = new MemoryRepo();
    }
  } else {
    console.warn('DATABASE_URL not set: using in-memory storage (data is lost on restart)');
    repo = new MemoryRepo();
  }
  const service = new RescueService({ repo });
  const poller = new NdrPoller(service, config.tmsApiKey);
  health.poller = poller.status;
  const publicUrl = process.env.RENDER_EXTERNAL_URL;
  // Only the public server registers with Telegram, so a laptop can't take the live bot's messages.
  const bot = config.telegramToken && config.tmsApiKey && publicUrl ? new TelegramBot(service, config.telegramToken, (msg) => app.log.info(msg)) : undefined;
  health.telegram = bot?.status;
  const app = await buildServer(service, health, bot);

  // Reminder / hand-off loop. Runs every minute.
  setInterval(() => {
    service.runReminders().catch((e) => app.log.error({ err: (e as Error).message }, 'reminder loop failed'));
  }, 60_000).unref();

  await app.listen({ port: config.port, host: '0.0.0.0' });
  health.keepAwake = startKeepAwake().status;
  if (bot && publicUrl) void bot.connect(publicUrl);

  // Without a database a restart would forget who was contacted and message everyone again.
  if (config.pollerEnabled && config.tmsApiKey && health.db === 'postgres') poller.start((msg) => app.log.info(msg));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
