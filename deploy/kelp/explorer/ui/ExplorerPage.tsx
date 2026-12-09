import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import DocumentTree from './DocumentTree';
import Properties from './Properties';
import { ExplorerApiError, loadCatalog, loadDocument, saveDocument, saveStatus } from './client';
import { composeDocument, readExplorerLocation, splitDocument, typeColor, writeExplorerLocation } from './model';
import type { ExplorerCatalog, ExplorerDocument, ExplorerNode, SaveReceipt } from './types';
import './explorer.css';

const RichEditor = lazy(() => import('./RichEditor'));
const GraphView = lazy(() => import('./GraphView'));
class GraphBoundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() { return { error: true }; }
  render() { return this.state.error ? <div className="explorer-empty" role="alert">The 3D graph could not start. Enable WebGL / hardware acceleration in your browser, then reload. Your documents are available in the Documents tab.</div> : this.props.children; }
}
const message = (error: unknown) => error instanceof Error ? error.message : 'The request could not be completed.';

export default function ExplorerPage({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const [catalog, setCatalog] = useState<ExplorerCatalog>();
  const [selectedId, setSelectedId] = useState<string>();
  const [graphId, setGraphId] = useState<string>();
  const [view, setView] = useState<'documents' | 'graph'>(() => readExplorerLocation().view);
  const [graphVisited, setGraphVisited] = useState(() => readExplorerLocation().view === 'graph');
  const [source, setSource] = useState('');
  const [query, setQuery] = useState('');
  const [document, setDocument] = useState<ExplorerDocument>();
  const [initial, setInitial] = useState<ReturnType<typeof splitDocument>>();
  const [yaml, setYaml] = useState('');
  const [body, setBody] = useState('');
  const [propertyError, setPropertyError] = useState('');
  const [sourceMode, setSourceMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const controller = useRef<AbortController | undefined>(undefined);
  const attempt = useRef<{ signature: string; requestId: string } | undefined>(undefined);
  const dirty = !!initial && (body !== initial.body || yaml !== initial.yaml || !!propertyError);
  const selected = catalog?.nodes.find(n => n.id === selectedId);
  const filteredNodes = useMemo(() => catalog?.nodes.filter(n => !source || n.sourceId === source) || [], [catalog, source]);
  const filteredLinks = useMemo(() => { const ids = new Set(filteredNodes.map(n => n.id)); return catalog?.links.filter(l => ids.has(l.source) && ids.has(l.target)) || []; }, [catalog, filteredNodes]);
  const blocked = saving || !!pending;
  const applyDocument = (next: ExplorerDocument) => {
    const parsed = splitDocument(next.content);
    setDocument(next); setInitial(parsed); setYaml(parsed.yaml); setBody(parsed.body);
    setPropertyError(''); setError(''); setSourceMode(false); attempt.current = undefined;
  };
  const openNode = async (node: ExplorerNode, reload = false): Promise<boolean> => {
    if (blocked) { setError('This save is still processing. Check its status before opening another document.'); return false; }
    if (!reload && node.id === selectedId && document) return true;
    if (dirty && !window.confirm('Discard unsaved edits and open this document?')) return false;
    controller.current?.abort(); const next = new AbortController(); controller.current = next;
    setSelectedId(node.id); setDocument(undefined); setInitial(undefined); setLoading(true); setError(''); setStatus('');
    try { applyDocument(await loadDocument(node.sourceId, node.slug, next.signal)); return true; }
    catch (cause) { if (!next.signal.aborted) setError(message(cause)); return false; }
    finally { if (!next.signal.aborted) setLoading(false); }
  };
  useEffect(() => {
    const next = new AbortController(); controller.current = next;
    void loadCatalog(next.signal).then(async data => {
      setCatalog(data);
      const location = readExplorerLocation();
      const node = data.nodes.find(n => n.sourceId === location.sourceId && n.slug === location.slug);
      if (node) {
        setSelectedId(node.id); setGraphId(location.view === 'graph' ? node.id : undefined);
        applyDocument(await loadDocument(node.sourceId, node.slug, next.signal));
      }
    }).catch(cause => {
      if (next.signal.aborted) return;
      if (cause instanceof ExplorerApiError && cause.status === 401) window.location.hash = '#login';
      else setError(message(cause));
    }).finally(() => { if (!next.signal.aborted) setLoading(false); });
    return () => { next.abort(); controller.current?.abort(); };
  }, []);
  useEffect(() => { onDirtyChange(dirty || !!pending); }, [dirty, pending, onDirtyChange]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty || pending) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, pending]);
  const refresh = async () => {
    try { setCatalog(await loadCatalog()); setError(''); }
    catch (cause) { setError(message(cause)); }
  };
  const tab = (next: 'documents' | 'graph') => { setView(next); if (next === 'graph') setGraphVisited(true); writeExplorerLocation(next === 'graph' ? catalog?.nodes.find(n => n.id === graphId) : selected, next); };
  const select = async (node: ExplorerNode) => {
    if (await openNode(node)) writeExplorerLocation(node, 'documents');
  };
  const goToNode = async (node: ExplorerNode) => {
    if (await openNode(node)) { setQuery(''); setSource(current => current && current !== node.sourceId ? node.sourceId : current); setView('documents'); writeExplorerLocation(node, 'documents'); }
  };
  const wikiLink = (target: string) => {
    const normalized = target.split('#')[0].replace(/^\.\//, '').replace(/\.mdx?$/i, '').toLowerCase();
    const matches = catalog?.nodes.filter(n => [n.slug, n.path.replace(/\.mdx?$/i, ''), n.title].some(value => value.toLowerCase() === normalized)) || [];
    const node = matches.find(n => n.sourceId === document?.sourceId) || matches[0];
    if (node) void goToNode(node); else setError(`The linked document “${target}” was not found.`);
  };
  const settle = async (receipt: SaveReceipt) => {
    let current = receipt;
    for (let i = 0; i < 30 && !['committed', 'conflict', 'failed', 'cancelled'].includes(current.state); i++) {
      setPending(current.requestId); setStatus('Save accepted. Waiting for the document to finish saving…');
      await new Promise(resolve => setTimeout(resolve, 1000)); current = await saveStatus(current.requestId);
    }
    if (current.state === 'committed') {
      setPending(undefined);
      try { if (document) applyDocument(await loadDocument(document.sourceId, document.slug)); }
      catch { throw new Error('Your changes were saved, but the document could not reload. Your draft is kept; use Reload when the connection is restored.'); }
      setStatus('Saved just now');
      try { setCatalog(await loadCatalog()); } catch { setError('Your document was saved. Use Refresh to update the tree and graph.'); }
    } else if (['conflict', 'failed', 'cancelled'].includes(current.state)) {
      setPending(undefined); throw new Error(current.error || 'The save did not complete. Your edits are kept.');
    } else { setPending(current.requestId); setStatus('Save is still processing. Use Check save to follow its progress.'); }
  };
  const save = async () => {
    if (!document || !catalog || saving || propertyError || !dirty && !pending) return;
    setSaving(true); setError(''); setStatus('Saving…');
    try {
      if (pending) { await settle(await saveStatus(pending)); return; }
      const content = composeDocument(yaml, body);
      const allowEmpty = !body.trim();
      const allowShrink = new TextEncoder().encode(document.content).length > 256 * 1024 && content.length < document.content.length / 2;
      if ((allowEmpty || allowShrink) && !window.confirm(allowEmpty ? 'Save this document with an empty body?' : 'This edit removes more than half of a large document. Save these changes?')) { setStatus(''); return; }
      const payload = { sourceId: document.sourceId, slug: document.slug, content, revision: document.revision, allowEmpty, allowShrink };
      const signature = JSON.stringify(payload);
      if (attempt.current?.signature !== signature) attempt.current = { signature, requestId: crypto.randomUUID() };
      await settle(await saveDocument({ ...payload, requestId: attempt.current.requestId }, catalog.csrf));
    } catch (cause) { setError(message(cause)); setStatus(''); }
    finally { setSaving(false); }
  };
  const saveAction = useRef(save); saveAction.current = save;
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void saveAction.current(); } };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, []);
  const downloadDraft = () => {
    const url = URL.createObjectURL(new Blob([composeDocument(yaml, body)], { type: 'text/markdown;charset=utf-8' }));
    const anchor = window.document.createElement('a'); anchor.href = url; anchor.download = (document?.slug.split('/').pop() || 'document') + '.md'; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const documentKey = document ? `${document.sourceId}:${document.slug}:${document.revision}` : '';
  return <section className="explorer-page">
    <header className="explorer-header"><div><div className="explorer-eyebrow">YOUR KNOWLEDGE, CONNECTED</div><h1>Markdown explorer</h1><p>Browse your documents. Follow the connections.</p></div>
      <div className="explorer-header-actions"><select aria-label="Document source" value={source} onChange={e => { setSource(e.target.value); setQuery(''); setGraphId(undefined); }}><option value="">All sources</option>{catalog?.sources.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <button type="button" className="btn btn-secondary" onClick={refresh}>↻ Refresh</button></div></header>
    <div className="explorer-tabs" role="tablist" aria-label="Explorer view" onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); const next = event.key === 'Home' ? 'documents' : event.key === 'End' ? 'graph' : view === 'documents' ? 'graph' : 'documents';
      tab(next); window.document.getElementById(next === 'graph' ? 'graph-tab' : 'documents-tab')?.focus();
    }}>
      <button type="button" id="documents-tab" role="tab" tabIndex={view === 'documents' ? 0 : -1} aria-selected={view === 'documents'} aria-controls="documents-panel" onClick={() => tab('documents')}>▧ Documents</button>
      <button type="button" id="graph-tab" role="tab" tabIndex={view === 'graph' ? 0 : -1} aria-selected={view === 'graph'} aria-controls="graph-panel" onClick={() => tab('graph')}>⌘ 3D graph</button>
      <span>{catalog ? `${catalog.nodes.length} documents · ${catalog.links.length} relationships` : 'Loading your brain…'}</span>
    </div>
    {error && <div className="explorer-error-banner" role="alert"><span>{error}</span>{dirty && <button type="button" className="btn btn-secondary" onClick={downloadDraft}>Download draft</button>}<button type="button" className="explorer-icon-button" aria-label="Dismiss error" onClick={() => setError('')}>×</button></div>}
    {catalog?.truncated && <p className="explorer-limit-note">Showing the first 10,000 indexed documents.</p>}
    <div id="documents-panel" role="tabpanel" aria-labelledby="documents-tab" className="explorer-documents" hidden={view !== 'documents'}>
      <DocumentTree nodes={filteredNodes} selectedId={selectedId} query={query} onQuery={setQuery} onSelect={node => void select(node)} />
      <article className="explorer-document-pane">
        {loading ? <div className="explorer-empty">Loading documents…</div> : !document || !initial ? <div className="explorer-empty explorer-welcome"><span aria-hidden="true">▧</span><h2>Select a document</h2><p>Choose a Markdown file from the tree, or find a connection in the 3D graph.</p></div> : <>
          <header className="explorer-document-header"><div><div className="explorer-document-breadcrumb">{document.sourceId} <span>/</span> {selected?.path || document.slug}</div><h2>{document.title || document.slug}</h2></div>
            <div className="explorer-save-actions"><span className={dirty ? 'explorer-unsaved' : ''} role="status">{status || (dirty ? '● Unsaved changes' : 'All changes saved')}</span>
              <button type="button" className="btn btn-secondary" disabled={blocked} aria-pressed={sourceMode} onClick={() => setSourceMode(!sourceMode)}>{sourceMode ? 'Rich text' : 'Source'}</button>
              <button type="button" className="btn btn-secondary" disabled={blocked} onClick={() => selected && void openNode(selected, true)}>Reload</button>
              <button type="button" className="btn btn-primary" disabled={saving || !dirty && !pending || !!propertyError} onClick={() => void save()}>{saving ? 'Saving…' : pending ? 'Check save' : 'Save'}</button></div></header>
          <Properties key={documentKey} initialRows={initial.rows} originalYaml={initial.yaml} disabled={blocked}
            onChange={(next, error) => { setPropertyError(error); if (!error) setYaml(next); }} />
          <div className="explorer-editor-scroll">
            {sourceMode ? <textarea className="explorer-source-editor" aria-label="Markdown source editor" value={body} disabled={blocked} onChange={e => setBody(e.target.value)} spellCheck={false} />
              : <Suspense fallback={<p className="explorer-empty">Loading editor…</p>}><RichEditor key={documentKey} initialBody={body} onChange={setBody} onWikiLink={wikiLink} disabled={blocked} /></Suspense>}
          </div>
          <footer className="explorer-document-footer"><span><i style={{ background: typeColor(selected?.type || 'note') }} />{selected?.type || 'note'} <span>·</span> {body.trim() ? body.trim().split(/\s+/).length.toLocaleString() : 0} words</span><span>⌘ / Ctrl + S to save</span></footer>
        </>}
      </article>
    </div>
    <div id="graph-panel" role="tabpanel" aria-labelledby="graph-tab" className="explorer-graph-panel" hidden={view !== 'graph'}>
      {graphVisited && catalog && <GraphBoundary><Suspense fallback={<p className="explorer-empty">Building your 3D graph…</p>}><GraphView active={view === 'graph'} nodes={filteredNodes} links={filteredLinks} selectedId={graphId}
        onSelect={node => { setGraphId(node?.id); writeExplorerLocation(node, 'graph'); }} onOpen={node => void goToNode(node)} /></Suspense></GraphBoundary>}
    </div>
  </section>;
}
