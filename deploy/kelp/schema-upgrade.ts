import { mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import postgres from '#postgres';
import { LATEST_VERSION } from './src/core/migrate.ts';

const backupRoot = '/upgrade-backups';
const snapshotFiles = ['gbrain.dump', 'config.tar.gz', 'brain.tar.gz'];
const deploymentLock = 719638296;

function run(cmd: string[], options: { cwd?: string; env?: Record<string, string | undefined>; capture?: boolean } = {}) {
  const result = Bun.spawnSync({
    cmd,
    cwd: options.cwd,
    env: options.env,
    stdout: options.capture ? 'pipe' : 'inherit',
    stderr: 'inherit',
  });
  if (result.exitCode !== 0) throw new Error(`${cmd[0]} failed with exit code ${result.exitCode}`);
  return result.stdout;
}

function snapshot(database: URL, current: number) {
  const prefix = `schema-${current}-to-${LATEST_VERSION}-`;
  const directory = mkdtempSync(join(backupRoot, `.${prefix}`));
  try {
    run(['pg_dump', '--format=custom', '--no-password', '--file=gbrain.dump'], {
      cwd: directory,
      env: {
        ...process.env,
        PGHOST: database.hostname,
        PGPORT: database.port || '5432',
        PGUSER: decodeURIComponent(database.username),
        PGPASSWORD: decodeURIComponent(database.password),
        PGDATABASE: decodeURIComponent(database.pathname.slice(1)),
        PGSSLMODE: database.searchParams.get('sslmode') ?? 'prefer',
      },
    });
    run(['pg_restore', '--list', '--file=/dev/null', 'gbrain.dump'], { cwd: directory });
    run(['tar', '-C', '/root/.gbrain', '-czf', 'config.tar.gz', '.'], { cwd: directory });
    run(['tar', '-C', '/brain', '-czf', 'brain.tar.gz', '.'], { cwd: directory });
    const checksums = run(['sha256sum', ...snapshotFiles], { cwd: directory, capture: true });
    if (!checksums?.length) throw new Error('GBrain upgrade backup checksums are empty');
    writeFileSync(join(directory, 'SHA256SUMS'), checksums, { mode: 0o600 });
    run(['sha256sum', '-c', 'SHA256SUMS'], { cwd: directory });
    const completed = join(backupRoot, basename(directory).slice(1));
    renameSync(directory, completed);
    run(['sync', '-f', backupRoot]);
    console.log(`Verified GBrain upgrade backup at ${completed}`);
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

async function main() {
  if (!statSync('/root/.gbrain/config.json').size || !statSync('/brain/.git').isDirectory()
      || !statSync('/root/.gbrain/.migration-ready').isFile()) {
    throw new Error('Restore the GBrain configuration and Markdown checkout before starting MCP');
  }
  const connection = process.env.DATABASE_URL;
  if (!connection) throw new Error('DATABASE_URL is required');
  const sql = postgres(connection, { max: 1 });

  async function schemaVersion() {
    const [row] = await sql`SELECT value FROM public.config WHERE key = 'version'`;
    const version = Number(row?.value);
    if (!Number.isSafeInteger(version) || version <= 0) throw new Error('Restore an existing GBrain database before starting MCP');
    return version;
  }

  try {
    const [lock] = await sql`SELECT pg_try_advisory_lock(${deploymentLock}::bigint) AS locked`;
    if (!lock.locked) throw new Error('Another GBrain deployment is checking the schema');
    const [database] = await sql`SELECT to_regclass('public.pages') IS NOT NULL AS restored`;
    if (!database.restored) throw new Error('Restore an existing GBrain database before starting MCP');
    const current = await schemaVersion();
    if (current === LATEST_VERSION) {
      console.log(`GBrain schema ${current} is current`);
      return;
    }
    if (current > LATEST_VERSION) {
      throw new Error(`Database schema ${current} is newer than this GBrain build (schema ${LATEST_VERSION})`);
    }

    const [connections] = await sql`
      SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
          AND backend_type = 'client backend'
      ) AS active
    `;
    if (connections.active) throw new Error('Stop all other GBrain database clients before migrating the schema');

    snapshot(new URL(connection), current);
    run(['gbrain', 'init', '--migrate-only', '--non-interactive', '--json']);
    if (await schemaVersion() !== LATEST_VERSION) throw new Error('GBrain migration did not reach the expected schema');
    console.log(`GBrain schema upgraded from ${current} to ${LATEST_VERSION}`);
  } finally {
    await sql.end();
  }
}

try {
  process.umask(0o077);
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'GBrain schema upgrade failed');
  process.exitCode = 1;
}
