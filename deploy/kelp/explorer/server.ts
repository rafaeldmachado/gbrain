import express, { type Express, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { createHmac, randomBytes } from 'node:crypto';
import type { ServeHttpContext } from './serve-http.ts';
import type { OperationContext } from '../core/ops/contract.ts';
import type { Page } from '../core/types.ts';
import { serializePageToMarkdown, parseMarkdown } from '../core/markdown.ts';
import { listSources } from '../core/sources-ops.ts';
import { bodyUnread, isSegmentedPage } from '../core/page-body/page-shape.ts';
import { materializedSnapshot } from '../core/persistence/segmented-apply.ts';
import { safeHexEqual } from '../core/timing-safe.ts';
import { requestPrincipalForContext, submitPageMutation } from '../core/persistence/page-mutations.ts';
import { getWriteRequest } from '../core/persistence/journal.ts';
import type { ExplorerCatalog, ExplorerNode, ExplorerLink } from './explorer-types.ts';

type ExplorerContext = Pick<ServeHttpContext, 'engine' | 'config' | 'requireAdmin' | 'issuerUrl'>;
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
const MAX_NODES = 10_000;
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const key = (source: string, slug: string) => JSON.stringify([source, slug]);
const markdownPage = (page: Page) => !page.source_path || /\.(?:md|mdx|markdown)$/i.test(page.source_path);

class ExplorerError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
function identity(input: Record<string, unknown>) {
  const { sourceId, slug } = input;
  if (typeof sourceId !== 'string' || !sourceId || sourceId.length > 200
    || typeof slug !== 'string' || !slug || slug.length > 2048 || /\0/.test(sourceId + slug)) {
    throw new ExplorerError(400, 'A source and document slug are required.');
  }
  return { sourceId, slug };
}
function fail(res: Response, error: unknown) {
  if (error instanceof ExplorerError) { res.status(error.status).json({ error: error.message }); return; }
  const e = error as { code?: string; why?: string; message?: string; writeRequest?: { request_id?: string; state?: string }; write_request?: { request_id?: string; state?: string } };
  const receipt = e.writeRequest ?? e.write_request;
  if (e.code === 'write_pending' && receipt?.request_id) {
    res.status(202).json({ state: receipt.state ?? 'pending', requestId: receipt.request_id }); return;
  }
  const conflict = ['revision_conflict', 'page_changed', 'page_identity_changed', 'source_changed'].includes(e.code ?? '');
  const status = conflict ? 409 : e.code === 'permission_denied' ? 403 : e.code ? 422 : 500;
  res.status(status).json({ error: conflict ? 'This document changed since you opened it. Your edits are kept; reload the document before retrying.'
    : (e.why ?? e.message ?? 'The operation could not be completed.').slice(0, 1200), code: e.code });
}
function nodeFor(page: Page): ExplorerNode {
  const preview = isSegmentedPage(page) ? 'Open this document to view its contents.'
    : page.compiled_truth.slice(0, 3000).replace(/^#{1,6}\s+[^\n]+\n+/, '').replace(/<!--[^]*?-->/g, '')
      .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_match, target, label) => label || target)
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#*_`>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 360);
  return { id: key(page.source_id, page.slug), sourceId: page.source_id, slug: page.slug,
    path: page.source_path ?? `${page.slug}.md`, title: page.title || page.slug,
    type: page.type || 'note', preview, updatedAt: new Date(page.updated_at).toISOString() };
}
export async function explorerCatalog(ctx: ExplorerContext): Promise<Omit<ExplorerCatalog, 'csrf'>> {
  const sources = await listSources(ctx.engine);
  if (!sources.length) return { nodes: [], links: [], sources: [], truncated: false };
  const pages = await ctx.engine.listPages({ sourceIds: sources.map(s => s.id), sort: 'slug', limit: MAX_NODES + 1 });
  const nodes = pages.slice(0, MAX_NODES).filter(markdownPage).map(nodeFor);
  const ids = new Set(nodes.map(n => n.id));
  const links = new Map<string, ExplorerLink>();
  // Use the native source-qualified read contract; bound parallelism on the shared pool.
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, nodes.length) }, async () => {
    while (next < nodes.length) {
      const node = nodes[next++];
      for (const link of await ctx.engine.getLinks(node.slug, { sourceId: node.sourceId })) {
        const source = key(link.from_source_id, link.from_slug), target = key(link.to_source_id, link.to_slug);
        if (!ids.has(source) || !ids.has(target)) continue;
        const id = JSON.stringify([source, target, link.link_type]);
        links.set(id, { id, source, target, type: link.link_type || 'related', context: (link.context ?? '').slice(0, 300) });
      }
    }
  }));
  return { nodes, links: [...links.values()], sources: sources.map(({ id, name }) => ({ id, name })), truncated: pages.length > MAX_NODES };
}
async function document(ctx: ExplorerContext, sourceId: string, slug: string) {
  let snapshot = await ctx.engine.readPageSnapshot(slug, { sourceId, requireLiveSource: true });
  if (!snapshot || !markdownPage(snapshot.page)) throw new ExplorerError(404, 'This Markdown document was not found.');
  if ((snapshot.page.body_bytes ?? 0) > MAX_DOCUMENT_BYTES) {
    throw new ExplorerError(413, 'This document exceeds the 2 MB browser editing limit. Use GBrain’s file tools for this document.');
  }
  snapshot = (await materializedSnapshot(ctx.engine, snapshot))!;
  if (bodyUnread(snapshot.page)) throw new ExplorerError(413, 'This document cannot be loaded in the browser editor.');
  const content = serializePageToMarkdown(snapshot.page, snapshot.tags);
  if (Buffer.byteLength(content) > MAX_DOCUMENT_BYTES) throw new ExplorerError(413, 'This document exceeds the 2 MB browser editing limit.');
  return { sourceId, slug, title: snapshot.page.title, revision: snapshot.revision, content };
}
function writeContext(ctx: ExplorerContext, sourceId: string): OperationContext {
  // This owner-cookie entry point exposes only a validated existing-page edit,
  // never arbitrary operation names, local paths, grants or caller-supplied auth.
  return { engine: ctx.engine, config: ctx.config, sourceId, remote: false, admissionOrigin: 'interactive',
    agentLabel: 'owner-markdown-explorer', dryRun: false,
    logger: { info() {}, warn() {}, error() {} } };
}

export function mountMarkdownExplorer(app: Express, ctx: ExplorerContext) {
  const { requireAdmin } = ctx;
  const csrfSecret = randomBytes(32);
  const csrf = (req: Request) => createHmac('sha256', csrfSecret).update(String(req.cookies?.gbrain_admin ?? '')).digest('hex');
  const saveLimit = rateLimit({ windowMs: 60_000, max: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => String(req.cookies?.gbrain_admin ?? '') });
  app.get('/admin/api/explorer/catalog', requireAdmin, async (req, res) => {
    try { res.set('Cache-Control', 'no-store').json({ ...await explorerCatalog(ctx), csrf: csrf(req) }); }
    catch (error) { fail(res, error); }
  });
  app.get('/admin/api/explorer/page', requireAdmin, async (req, res) => {
    try { const { sourceId, slug } = identity(req.query); res.set('Cache-Control', 'no-store').json(await document(ctx, sourceId, slug)); }
    catch (error) { fail(res, error); }
  });
  app.put('/admin/api/explorer/page', requireAdmin, saveLimit, express.json({ limit: '3mb' }), async (req, res) => {
    try {
      if (req.get('origin') !== ctx.issuerUrl.origin || !/^[a-f\d]{64}$/i.test(req.get('x-gbrain-csrf') ?? '')
        || !safeHexEqual(req.get('x-gbrain-csrf')!, csrf(req))) throw new ExplorerError(403, 'Use Refresh to renew your save session, then retry. Your edits are kept.');
      const body = req.body;
      if (!body || Array.isArray(body) || Object.keys(body).some(k => !['sourceId', 'slug', 'content', 'revision', 'requestId', 'allowEmpty', 'allowShrink'].includes(k))) {
        throw new ExplorerError(400, 'Invalid document save request.');
      }
      const { sourceId, slug } = identity(body);
      if (typeof body.content !== 'string' || Buffer.byteLength(body.content) > MAX_DOCUMENT_BYTES
        || typeof body.revision !== 'string' || !body.revision || typeof body.requestId !== 'string' || !UUID.test(body.requestId)
        || (body.allowEmpty !== undefined && typeof body.allowEmpty !== 'boolean')
        || (body.allowShrink !== undefined && typeof body.allowShrink !== 'boolean')) throw new ExplorerError(400, 'A document, revision and save request ID are required.');
      // Verify the existing exact identity. Never create a page through this editor.
      await document(ctx, sourceId, slug);
      try { parseMarkdown(body.content); } // Native content validation before admission.
      catch (error) { throw new ExplorerError(422, error instanceof Error ? error.message : 'Invalid Markdown document.'); }
      const result = await submitPageMutation(writeContext(ctx, sourceId), { operation: 'put_page', params: {
        slug, source_id: sourceId, content: body.content, expected_revision: body.revision, request_id: body.requestId,
        allow_empty: body.allowEmpty === true, allow_shrink: body.allowShrink === true,
        reason: 'Edited in the owner Markdown explorer', ingested_via: 'owner-markdown-explorer', wait_ms: 25_000,
      } });
      res.set('Cache-Control', 'no-store').json({ state: result.state, requestId: result.request_id });
    } catch (error) { fail(res, error); }
  });
  app.get('/admin/api/explorer/write', requireAdmin, async (req, res) => {
    try {
      if (typeof req.query.requestId !== 'string' || !UUID.test(req.query.requestId)) throw new ExplorerError(400, 'A valid save request ID is required.');
      const principal = await requestPrincipalForContext(writeContext(ctx, 'default'));
      const row = await getWriteRequest(ctx.engine, principal, req.query.requestId);
      if (!row || row.operation !== 'put_page') throw new ExplorerError(404, 'This save request was not found.');
      res.set('Cache-Control', 'no-store').json({ state: row.state, requestId: row.request_id,
        ...(row.error_message ? { error: row.error_message.slice(0, 1200), code: row.error_code } : {}) });
    } catch (error) { fail(res, error); }
  });
}
