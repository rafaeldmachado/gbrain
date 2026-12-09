import { useEffect, useMemo, useRef, useState } from 'react';
import ForceGraph3D, { type ForceGraphMethods, type NodeObject, type LinkObject } from 'react-force-graph-3d';
import { typeColor } from './model';
import type { ExplorerLink, ExplorerNode } from './types';

type LinkData = Omit<ExplorerLink, 'source' | 'target'>;
type GraphNode = NodeObject<ExplorerNode>;
const endpoint = (value: unknown) => typeof value === 'object' && value !== null ? String((value as { id: string }).id) : String(value);
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export default function GraphView({ nodes, links, selectedId, onSelect, onOpen, active }: {
  nodes: ExplorerNode[]; links: ExplorerLink[]; selectedId?: string; onSelect: (node?: ExplorerNode) => void; onOpen: (node: ExplorerNode) => void; active: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const graph = useRef<ForceGraphMethods<ExplorerNode, LinkData> | undefined>(undefined);
  const fitted = useRef(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [layoutReady, setLayoutReady] = useState(false);
  const [search, setSearch] = useState('');
  const [nodeType, setNodeType] = useState('');
  const [hiddenRelations, setHiddenRelations] = useState(new Set<string>());
  const types = useMemo(() => [...new Set(nodes.map(n => n.type))].sort(), [nodes]);
  const relations = useMemo(() => [...new Set(links.map(l => l.type))].sort(), [links]);
  const filteredNodes = useMemo(() => nodes.filter(n => !nodeType || n.type === nodeType), [nodes, nodeType]);
  const visibleLinks = useMemo(() => {
    const ids = new Set(filteredNodes.map(n => n.id));
    return links.filter(l => ids.has(l.source) && ids.has(l.target) && !hiddenRelations.has(l.type));
  }, [links, filteredNodes, hiddenRelations]);
  const graphData = useMemo(() => ({ nodes: filteredNodes.map(n => ({ ...n })), links: visibleLinks.map(l => ({ ...l })) }), [filteredNodes, visibleLinks]);
  const neighbors = useMemo(() => {
    const ids = new Set<string>();
    for (const link of visibleLinks) {
      if (link.source === selectedId) ids.add(link.target);
      if (link.target === selectedId) ids.add(link.source);
    }
    return ids;
  }, [visibleLinks, selectedId]);
  const selected = nodes.find(n => n.id === selectedId);
  const related = visibleLinks.filter(l => l.source === selectedId || l.target === selectedId);
  const searchResults = useMemo(() => filteredNodes.filter(n => !search || `${n.title} ${n.path}`.toLowerCase().includes(search.toLowerCase())).slice(0, 100), [filteredNodes, search]);
  const degrees = useMemo(() => {
    const counts = new Map<string, number>();
    for (const link of visibleLinks) { counts.set(link.source, (counts.get(link.source) || 0) + 1); counts.set(link.target, (counts.get(link.target) || 0) + 1); }
    return counts;
  }, [visibleLinks]);
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width > 0 && entry.contentRect.height > 0) setSize({ width: Math.floor(entry.contentRect.width), height: Math.floor(entry.contentRect.height) }); });
    observer.observe(container.current); return () => observer.disconnect();
  }, []);
  useEffect(() => { fitted.current = false; setLayoutReady(false); }, [graphData]);
  useEffect(() => { if (active) graph.current?.resumeAnimation(); else graph.current?.pauseAnimation(); }, [active, size.width, size.height]);
  const choose = (node: ExplorerNode, focus = false) => {
    onSelect(node);
    const position = graphData.nodes.find(n => n.id === node.id) as GraphNode | undefined;
    if (focus && position && Number.isFinite(position.x) && graph.current) {
      const length = Math.hypot(position.x || 0, position.y || 0, position.z || 0) || 1;
      const ratio = 1 + 220 / length;
      graph.current.cameraPosition({ x: (position.x || 0) * ratio, y: (position.y || 0) * ratio, z: (position.z || 0) * ratio || 90 },
        { x: position.x || 0, y: position.y || 0, z: position.z || 0 }, 650);
    }
  };
  const highlighted = (link: LinkObject<ExplorerNode, LinkData>) => endpoint(link.source) === selectedId || endpoint(link.target) === selectedId;
  return <div className="explorer-graph-layout">
    <aside className="explorer-graph-controls" aria-label="Graph filters and legend">
      <label className="explorer-field-label" htmlFor="graph-search">FIND A NODE</label>
      <input id="graph-search" placeholder="Search titles or paths…" value={search} onChange={e => setSearch(e.target.value)} />
      <select aria-label="Filter graph by node type" value={nodeType} onChange={e => { setNodeType(e.target.value); onSelect(undefined); }}>
        <option value="">All node types</option>{types.map(type => <option key={type} value={type}>{type}</option>)}
      </select>
      <details className="explorer-legend" open><summary>Node types <span>{types.length}</span></summary>
        <div>{types.map(type => <button type="button" key={type} className={nodeType === type ? 'is-active' : ''} onClick={() => { setNodeType(nodeType === type ? '' : type); onSelect(undefined); }}><i style={{ background: typeColor(type) }} />{type}<span>{nodes.filter(n => n.type === type).length}</span></button>)}</div>
      </details>
      <details className="explorer-legend"><summary>Relationships <span>{relations.length}</span></summary>
        <div>{relations.map(type => <label key={type}><input type="checkbox" checked={!hiddenRelations.has(type)} onChange={() => setHiddenRelations(current => { const next = new Set(current); if (next.has(type)) next.delete(type); else next.add(type); return next; })} /><i style={{ background: typeColor(type, true) }} />{type}</label>)}</div>
      </details>
      <details className="explorer-node-browser" open={!!search}><summary>Browse nodes <span>{filteredNodes.length}</span></summary>
        <div>{searchResults.map(node => <button type="button" key={node.id} className={node.id === selectedId ? 'is-selected' : ''} onClick={() => choose(node, true)}><i style={{ background: typeColor(node.type) }} /><span>{node.title}</span></button>)}
          {searchResults.length === 100 && <small>Showing 100 nodes. Search to narrow the list.</small>}</div>
      </details>
    </aside>
    <div className="explorer-graph-stage" ref={container} data-layout-ready={layoutReady} aria-label="Interactive 3D knowledge graph">
      <div className="explorer-graph-topline"><span>{filteredNodes.length} nodes <span className="explorer-dot">·</span> {visibleLinks.length} relationships</span>
        <button type="button" className="btn btn-secondary" onClick={() => graph.current?.zoomToFit(600, 40)}>Reset view</button></div>
      {size.width > 0 && size.height > 0 && <ForceGraph3D<ExplorerNode, LinkData> ref={graph} width={size.width} height={size.height}
        graphData={graphData} backgroundColor="#0b1019" nodeLabel={node => `${escape(node.title)} <small>(${escape(node.type)})</small>`}
        nodeColor={node => selectedId && node.id !== selectedId && !neighbors.has(node.id) ? '#303b4d' : typeColor(node.type)}
        nodeVal={node => node.id === selectedId ? 16 : Math.max(2, Math.min(9, 1 + Math.sqrt(degrees.get(node.id) || 0)))}
        nodeOpacity={0.96} nodeResolution={12} nodeRelSize={2.2}
        linkColor={link => selectedId && !highlighted(link) ? '#243044' : typeColor(link.type, true)}
        linkLabel={link => escape(link.type)} linkWidth={link => highlighted(link) ? 1.8 : 0.45}
        linkOpacity={0.55} linkDirectionalArrowLength={link => highlighted(link) ? 4 : 1.6}
        linkDirectionalArrowRelPos={0.9} linkDirectionalParticles={link => highlighted(link) ? 2 : 0}
        linkDirectionalParticleWidth={1.5} linkDirectionalParticleSpeed={0.005}
        onNodeClick={node => choose(node)} onLinkClick={link => { const node = nodes.find(n => n.id === endpoint(link.target)); if (node) choose(node); }}
        onBackgroundClick={() => onSelect(undefined)} warmupTicks={60} cooldownTicks={100}
        onEngineStop={() => { setLayoutReady(true); if (!fitted.current) { fitted.current = true; graph.current?.zoomToFit(650, 55); } }} />}
      {!filteredNodes.length && <div className="explorer-graph-empty">No nodes match this view.</div>}
      <p className="explorer-graph-help">Drag to orbit <span>·</span> Scroll to zoom <span>·</span> Click a node or relationship to explore</p>
      {selected && <section className="explorer-node-popup" role="dialog" aria-label="Node preview">
        <button type="button" className="explorer-popup-close explorer-icon-button" aria-label="Close node preview" onClick={() => onSelect(undefined)}>×</button>
        <span className="explorer-type-badge" style={{ color: typeColor(selected.type) }}><i style={{ background: typeColor(selected.type) }} />{selected.type}</span>
        <h2>{selected.title}</h2><p className="explorer-node-path">{selected.path}</p>
        <p className="explorer-node-excerpt">{selected.preview || 'This document has no body text yet.'}</p>
        <div className="explorer-popup-relationships"><span>{related.length} relationships</span><span>{neighbors.size} connected nodes</span></div>
        {related.length > 0 && <div className="explorer-related-nodes">{related.slice(0, 6).map(link => {
          const other = nodes.find(n => n.id === (link.source === selectedId ? link.target : link.source));
          return other && <button type="button" key={link.id} onClick={() => choose(other)}><span style={{ color: typeColor(link.type, true) }}>{link.source === selectedId ? '→' : '←'} {link.type}</span><span>{other.title}</span></button>;
        })}</div>}
        <button type="button" className="btn btn-primary" onClick={() => onOpen(selected)}>Go to node <span aria-hidden="true">↗</span></button>
      </section>}
    </div>
  </div>;
}
