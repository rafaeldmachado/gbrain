import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test';
import express from 'express';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGLiteEngine } from '../src/core/pglite-engine.ts';
import { submitPageMutation } from '../src/core/persistence/page-mutations.ts';
import * as pageMutations from '../src/core/persistence/page-mutations.ts';
import { OperationError } from '../src/core/ops/contract.ts';
import { disposePersistenceConsumer } from '../src/core/persistence/service.ts';
import { mountMarkdownExplorer } from '../src/commands/serve-http-explorer.ts';
import { createRequireAdmin } from '../src/commands/serve-http-admin-api.ts';
import type { ExplorerCatalog, ExplorerDocument } from '../src/commands/explorer-types.ts';

const root = mkdtempSync(join(tmpdir(), 'gbrain-explorer-test-'));
const previousHome = process.env.GBRAIN_HOME;
const sourceId = 'alpha-fixture';
let engine: PGLiteEngine, server: import('node:http').Server, base: string, csrf: string;
const config = { engine: 'pglite' as const };
const cookie = 'gbrain_admin=owner-session';
const context = () => ({ engine, config, sourceId, remote: false, admissionOrigin: 'interactive' as const,
  dryRun: false, logger: { info() {}, warn() {}, error() {} } });
const originalContent = '---\ntype: project\ntitle: Launch Plan\ntags:\n  - planning\npriority: 2\n---\n\n# Launch Plan\n\nOriginal content with [[people/alice-example]].\n';
let original: ExplorerDocument;
async function request(path: string, options: RequestInit = {}) {
  return fetch(base + '/admin/api/explorer/' + path, { ...options, headers: { Cookie: cookie,
    'Content-Type': 'application/json', Origin: base, 'X-Gbrain-Csrf': csrf || '', ...options.headers } });
}
const pagePath = (source = sourceId, slug = 'notes/launch-plan') => `page?${new URLSearchParams({ sourceId: source, slug })}`;
const payload = (patch: Record<string, unknown> = {}) => ({ sourceId, slug: 'notes/launch-plan', revision: original.revision,
  content: originalContent.replace('Original content', 'Edited content'), requestId: randomUUID(), ...patch });

beforeAll(async () => {
  process.env.GBRAIN_HOME = root;
  engine = new PGLiteEngine(); await engine.connect({}); await engine.initSchema();
  for (const source of [sourceId, 'beta-fixture', 'archived-fixture']) {
    const directory = join(root, source); mkdirSync(directory);
    await engine.executeRaw('INSERT INTO sources(id,name,local_path) VALUES($1,$1,$2)', [source, directory]);
  }
  await submitPageMutation(context(), { operation: 'put_page', params: { request_id: randomUUID(), slug: 'notes/launch-plan', content: originalContent } });
  await submitPageMutation(context(), { operation: 'put_page', params: { request_id: randomUUID(), slug: 'people/alice-example', content: '---\ntype: person\ntitle: Alice Example\n---\n\nWorks on the launch plan.\n' } });
  await submitPageMutation({ ...context(), sourceId: 'beta-fixture' }, { operation: 'put_page', params: { request_id: randomUUID(), slug: 'notes/launch-plan', content: '---\ntype: note\ntitle: Other source plan\n---\n\nSeparate source content.\n' } });
  await engine.addLink('notes/launch-plan', 'people/alice-example', 'Launch team', 'collaborates_with', 'manual', undefined, undefined,
    { fromSourceId: sourceId, toSourceId: sourceId });
  await engine.addLink('notes/launch-plan', 'people/alice-example', 'Cross-source reference', 'references', 'manual', undefined, undefined,
    { fromSourceId: 'beta-fixture', toSourceId: sourceId });
  await engine.executeRaw("UPDATE sources SET archived=true WHERE id='archived-fixture'");
  const app = express(); app.use(cookieParser());
  server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
  mountMarkdownExplorer(app, { engine, config, issuerUrl: new URL(base), requireAdmin: createRequireAdmin(new Map([['owner-session', Date.now() + 3600_000]])) });
  const catalog = await (await request('catalog')).json() as ExplorerCatalog; csrf = catalog.csrf;
  original = await (await request(pagePath())).json() as ExplorerDocument;
}, 120_000);
afterAll(async () => {
  server?.closeAllConnections(); if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  if (engine) { await disposePersistenceConsumer(engine); await engine.disconnect(); }
  if (previousHome === undefined) delete process.env.GBRAIN_HOME; else process.env.GBRAIN_HOME = previousHome;
  rmSync(root, { recursive: true, force: true });
});

test('every explorer endpoint requires a native owner cookie, not an MCP bearer token', async () => {
  for (const path of ['catalog', pagePath(), 'write?requestId=' + randomUUID()]) {
    expect((await request(path, { headers: { Cookie: '', Authorization: 'Bearer ordinary-mcp-token' } })).status).toBe(401);
  }
  expect((await request('page', { method: 'PUT', headers: { Cookie: '' }, body: JSON.stringify(payload()) })).status).toBe(401);
});
test('catalog and graph retain exact source-qualified identities and typed cross-source links', async () => {
  const catalog = await (await request('catalog')).json() as ExplorerCatalog;
  const sameSlugs = catalog.nodes.filter(n => n.slug === 'notes/launch-plan');
  expect(sameSlugs).toHaveLength(2); expect(new Set(sameSlugs.map(n => n.id)).size).toBe(2);
  expect(catalog.links.some(l => l.type === 'collaborates_with')).toBe(true);
  expect(catalog.links.some(l => l.type === 'references' && l.source === sameSlugs.find(n => n.sourceId === 'beta-fixture')!.id)).toBe(true);
  expect(catalog.sources.some(s => s.id === 'archived-fixture')).toBe(false);
});
test('page read returns canonical YAML, content and an optimistic concurrency revision', async () => {
  expect(original.revision).toBeTruthy(); expect(original.content).toContain('title: Launch Plan');
  expect(original.content).toContain('priority: 2'); expect(original.content).toContain('[[people/alice-example]]');
  const other = await (await request(pagePath('beta-fixture'))).json() as ExplorerDocument;
  expect(other.content).toContain('Separate source content.');
});
test('missing or cross-origin CSRF credentials refuse writes before admission', async () => {
  const cases: Record<string, string>[] = [{ 'X-Gbrain-Csrf': '' }, { 'X-Gbrain-Csrf': 'a'.repeat(64) }, { Origin: 'https://other.example' }];
  for (const headers of cases) {
    expect((await request('page', { method: 'PUT', headers, body: JSON.stringify(payload()) })).status).toBe(403);
  }
  expect((await engine.readPageSnapshot('notes/launch-plan', { sourceId }))!.revision).toBe(original.revision);
});
test('an accepted pending write retains the native caller request ID for polling', async () => {
  const body = payload();
  const pending = new OperationError('write_pending', 'The write is accepted and still pending.', 'Poll the receipt.');
  pending.writeRequest = { request_id: body.requestId, state: 'queued', retry_after_ms: 1000 };
  const submit = spyOn(pageMutations, 'submitPageMutation').mockRejectedValueOnce(pending);
  try {
    const response = await request('page', { method: 'PUT', body: JSON.stringify(body) });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ state: 'queued', requestId: body.requestId });
  } finally { submit.mockRestore(); }
});
test('managed save updates the canonical file, and replay is idempotent', async () => {
  const body = payload();
  const saved = await request('page', { method: 'PUT', body: JSON.stringify(body) });
  expect(saved.status).toBe(200); const receipt = await saved.json() as { state: string; requestId: string };
  expect(receipt.state).toBe('committed'); expect(receipt.requestId).toBeTruthy();
  const current = (await engine.readPageSnapshot('notes/launch-plan', { sourceId }))!;
  expect(current.page.compiled_truth).toContain('Edited content');
  expect(readFileSync(join(root, sourceId, current.page.source_path!), 'utf8')).toContain('Edited content');
  const replay = await request('page', { method: 'PUT', body: JSON.stringify(body) });
  expect(replay.status).toBe(200);
  expect((await engine.readPageSnapshot('notes/launch-plan', { sourceId }))!.revision).toBe(current.revision);
  const statusResponse = await request('write?requestId=' + receipt.requestId);
  const statusBody = await statusResponse.json() as { state: string };
  expect(statusBody.state, JSON.stringify({ receipt, status: statusResponse.status, body: statusBody })).toBe('committed');
  expect((await (await request(pagePath('beta-fixture'))).json() as ExplorerDocument).content).toContain('Separate source content.');
});
test('stale revisions cannot overwrite a newer page, and missing pages are never created', async () => {
  const refused = await request('page', { method: 'PUT', body: JSON.stringify(payload({ content: originalContent.replace('Original content', 'Stale replacement') })) });
  expect(refused.status).toBe(409);
  expect((await engine.readPageSnapshot('notes/launch-plan', { sourceId }))!.page.compiled_truth).toContain('Edited content');
  expect((await request('page', { method: 'PUT', body: JSON.stringify(payload({ slug: '../../escape' })) })).status).toBe(404);
  expect(await engine.getPage('../../escape', { sourceId })).toBeNull();
});
