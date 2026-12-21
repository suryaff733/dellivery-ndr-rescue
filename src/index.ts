import { config } from './config.js';
import { MemoryRepo, PgRepo, type Repo } from './db/repo.js';
import { buildServer } from './server.js';
import { RescueService } from './service.js';

async function main() {
  let repo: Repo;
  if (config.databaseUrl) {
    repo = await PgRepo.connect(config.databaseUrl);
  } else {
    console.warn('DATABASE_URL not set: using in-memory storage (data is lost on restart)');
    repo = new MemoryRepo();
  }
  const service = new RescueService({ repo });
  const app = await buildServer(service);

  // Reminder / hand-off loop. Runs every minute.
  setInterval(() => {
    service.runReminders().catch((e) => app.log.error({ err: (e as Error).message }, 'reminder loop failed'));
  }, 60_000).unref();

  await app.listen({ port: config.port, host: '0.0.0.0' });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
