import type { ClientConfig } from 'pg';

/**
 * Turns DATABASE_URL into a pg config that works from a Render web service.
 *
 * Render gives two addresses for a database: an internal one (host "dpg-xxxx-a")
 * that only resolves inside the same region, and an external one
 * ("dpg-xxxx-a.<region>-postgres.render.com") that needs TLS. If we get the
 * internal form we switch to the external host, so a region mismatch between
 * the app and the database cannot take the app down.
 */
export function pgConfigFromUrl(raw: string, renderHostSuffix = process.env.PG_RENDER_HOST_SUFFIX ?? '.oregon-postgres.render.com'): ClientConfig {
  const url = new URL(raw);
  if (/^dpg-[a-z0-9]+-a$/.test(url.hostname)) url.hostname += renderHostSuffix;
  const needsTls = url.hostname.endsWith('.render.com') || url.hostname.endsWith('.neon.tech');
  if (needsTls) url.searchParams.delete('sslmode');
  return {
    connectionString: url.toString(),
    ...(needsTls ? { ssl: { rejectUnauthorized: true } } : {}),
  };
}

/** Host and database only, for logs and /health. Never the password. */
export function describeDb(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.hostname}${u.port ? `:${u.port}` : ''}${u.pathname}`;
  } catch {
    return 'unparseable DATABASE_URL';
  }
}
