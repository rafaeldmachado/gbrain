import { parseDocument } from 'yaml';
import type { ExplorerNode } from './types';

export interface PropertyRow { key: string; kind: 'text' | 'number' | 'boolean' | 'list' | 'json' | 'null'; value: string; originalKey?: string }
function propertyRow(key: string, value: unknown): PropertyRow {
  const kind = value === null ? 'null' : Array.isArray(value) && value.every(v => typeof v === 'string' && v !== '' && !v.includes('\n')) ? 'list'
    : typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : typeof value === 'object' ? 'json' : 'text';
  return { key, originalKey: key, kind, value: kind === 'list' ? (value as string[]).join('\n')
    : kind === 'json' ? JSON.stringify(value, null, 2) : value === null ? '' : String(value) };
}
export function splitDocument(content: string) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) throw new Error('This document has no valid YAML frontmatter.');
  const yaml = match[1] + '\n';
  const document = parseDocument(yaml, { uniqueKeys: true });
  if (document.errors.length) throw new Error('The frontmatter could not be parsed.');
  const properties = document.toJS({ maxAliasCount: 100 });
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) throw new Error('Frontmatter must contain named properties.');
  const rows = Object.entries(properties).map(([key, value]) => propertyRow(key, value));
  return { yaml, body: content.slice(match[0].length).replace(/^\r?\n/, ''), rows };
}
export function updateProperties(originalYaml: string, rows: PropertyRow[]) {
  const document = parseDocument(originalYaml, { uniqueKeys: true });
  const names = new Set<string>();
  for (const row of rows) {
    if (!row.key.trim() || names.has(row.key) || /^(?:__proto__|constructor|prototype)$/.test(row.key)) throw new Error('Property names must be unique and non-empty.');
    names.add(row.key);
  }
  const original = document.toJS({ maxAliasCount: 100 });
  for (const name of Object.keys(original)) if (!names.has(name)) document.delete(name);
  for (const row of rows) {
    if (Object.prototype.hasOwnProperty.call(original, row.key)) {
      const prior = propertyRow(row.key, original[row.key]);
      if (row.kind === prior.kind && row.value === prior.value) continue;
    }
    let value: unknown = row.value;
    if (row.kind === 'number') { value = Number(row.value); if (!row.value.trim() || !Number.isFinite(value)) throw new Error(`${row.key} must be a number.`); }
    if (row.kind === 'boolean') value = row.value === 'true';
    if (row.kind === 'null') value = null;
    if (row.kind === 'list') value = row.value === '' ? [] : row.value.split('\n');
    if (row.kind === 'json') { try { value = JSON.parse(row.value); } catch { throw new Error(`${row.key} must contain valid JSON.`); } }
    if (JSON.stringify(original[row.key]) !== JSON.stringify(value)) document.set(row.key, value);
  }
  return document.toString();
}
export const composeDocument = (yaml: string, body: string) => `---\n${yaml.trimEnd()}\n---\n\n${body}${body.endsWith('\n') ? '' : '\n'}`;

export interface TreeFolder { id: string; name: string; folders: TreeFolder[]; files: ExplorerNode[] }
export function makeTree(nodes: ExplorerNode[]): TreeFolder {
  const root: TreeFolder = { id: '', name: '', folders: [], files: [] };
  for (const node of nodes) {
    const parts = node.path.replace(/\\/g, '/').split('/').filter(Boolean);
    let folder = root;
    for (const part of parts.slice(0, -1)) {
      const id = folder.id + '/' + part;
      let child = folder.folders.find(f => f.id === id);
      if (!child) { child = { id, name: part, folders: [], files: [] }; folder.folders.push(child); }
      folder = child;
    }
    folder.files.push(node);
  }
  const sort = (folder: TreeFolder) => { folder.folders.sort((a, b) => a.name.localeCompare(b.name)); folder.files.sort((a, b) => a.path.localeCompare(b.path)); folder.folders.forEach(sort); };
  sort(root); return root;
}
export function ancestorFolders(path: string) {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean).slice(0, -1);
  return parts.map((_, index) => '/' + parts.slice(0, index + 1).join('/'));
}
const nodeColors: Record<string, string> = { person: '#70b8ff', company: '#ffb879', concept: '#a898ff', note: '#6ad2b0',
  interaction: '#f592b4', meeting: '#dac477', atom: '#75d4e8', project: '#b5dc8a', media: '#d795ef', message: '#f99c90' };
export function typeColor(type: string, relationship = false) {
  if (!relationship && Object.prototype.hasOwnProperty.call(nodeColors, type)) return nodeColors[type];
  let hash = relationship ? 71 : 17;
  for (const char of type) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360}, ${60 + Math.floor(hash / 360) % 15}%, ${60 + Math.floor(hash / 5400) % 9}%)`;
}
export function readExplorerLocation() {
  const params = new URLSearchParams(window.location.hash.split('?')[1] || '');
  return { sourceId: params.get('source'), slug: params.get('slug'), view: params.get('view') === 'graph' ? 'graph' as const : 'documents' as const };
}
export function writeExplorerLocation(node: ExplorerNode | undefined, view: 'documents' | 'graph') {
  const params = new URLSearchParams({ view });
  if (node) { params.set('source', node.sourceId); params.set('slug', node.slug); }
  window.history.replaceState(null, '', `#explorer?${params}`);
}
