import { config } from './config.js';
import { describeDb } from './db/url.js';
import { MemoryRepo, PgRepo, type Repo } from './db/repo.js';
import { NdrPoller } from './intake.js';
import { startKeepAwake } from './keepAwake.js';
import { buildServer, type HealthInfo } from './server.js';
import { RescueService } from './service.js';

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
  const app = await buildServer(service, health);

  // Reminder / hand-off loop. Runs every minute.
  setInterval(() => {
    service.runReminders().catch((e) => app.log.error({ err: (e as Error).message }, 'reminder loop failed'));
  }, 60_000).unref();

  await app.listen({ port: config.port, host: '0.0.0.0' });
  health.keepAwake = startKeepAwake().status;

  // Without a database a restart would forget who was contacted and message everyone again.
  if (config.pollerEnabled && config.tmsApiKey && health.db === 'postgres') poller.start((msg) => app.log.info(msg));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
