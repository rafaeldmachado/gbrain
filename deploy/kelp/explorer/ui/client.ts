import type { ExplorerCatalog, ExplorerDocument, SaveReceipt } from './types';

export class ExplorerApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}
async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/admin/api/explorer/${path}`, { ...options, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...options.headers } });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ExplorerApiError(response.status === 401
    ? 'Your session expired. Sign in to GBrain in another tab, then retry here. Your edits are still kept in this tab.'
    : body?.error || 'The request could not be completed.', response.status, body?.code);
  return body;
}
export const loadCatalog = (signal?: AbortSignal) => request<ExplorerCatalog>('catalog', { signal });
export const loadDocument = (sourceId: string, slug: string, signal?: AbortSignal) =>
  request<ExplorerDocument>(`page?${new URLSearchParams({ sourceId, slug })}`, { signal });
export const saveDocument = (body: { sourceId: string; slug: string; content: string; revision: string; requestId: string; allowEmpty?: boolean; allowShrink?: boolean }, csrf: string) =>
  request<SaveReceipt>('page', { method: 'PUT', headers: { 'X-Gbrain-Csrf': csrf }, body: JSON.stringify(body) });
export const saveStatus = (requestId: string) => request<SaveReceipt>(`write?${new URLSearchParams({ requestId })}`);
