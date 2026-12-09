import { useEffect, useMemo, useRef, useState } from 'react';
import { ancestorFolders, makeTree, type TreeFolder } from './model';
import type { ExplorerNode } from './types';

export default function DocumentTree({ nodes, selectedId, query, onQuery, onSelect }: {
  nodes: ExplorerNode[]; selectedId?: string; query: string; onQuery: (query: string) => void; onSelect: (node: ExplorerNode) => void;
}) {
  const [expanded, setExpanded] = useState(new Set<string>());
  const selected = useRef<HTMLButtonElement>(null);
  const displayNodes = useMemo(() => new Set(nodes.map(n => n.sourceId)).size > 1
    ? nodes.map(node => ({ ...node, path: `${node.sourceId}/${node.path}` })) : nodes, [nodes]);
  const selectedNode = displayNodes.find(n => n.id === selectedId);
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return displayNodes.filter(node => !term || `${node.title} ${node.path} ${node.type}`.toLowerCase().includes(term));
  }, [displayNodes, query]);
  const tree = useMemo(() => makeTree(filtered), [filtered]);
  useEffect(() => {
    if (selectedNode) setExpanded(current => new Set([...current, ...ancestorFolders(selectedNode.path)]));
  }, [selectedNode?.path, selectedId]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => selected.current?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [selectedId, expanded]);
  const toggle = (id: string) => setExpanded(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const render = (folder: TreeFolder, depth: number) => <ul role={depth === 0 ? 'tree' : 'group'}>
    {folder.folders.map(child => {
      const open = !!query || expanded.has(child.id);
      return <li key={child.id} role="none">
        <button type="button" className="explorer-tree-folder" role="treeitem" aria-expanded={open}
          style={{ paddingLeft: depth * 14 + 12 }} onClick={() => toggle(child.id)}
          onKeyDown={e => { if (e.key === 'ArrowRight' && !open || e.key === 'ArrowLeft' && open) { e.preventDefault(); toggle(child.id); } }}>
          <span aria-hidden="true">{open ? '▾' : '▸'}</span><span className="explorer-folder-icon" aria-hidden="true">▱</span><span>{child.name}</span>
        </button>
        {open && render(child, depth + 1)}
      </li>;
    })}
    {folder.files.map(node => <li key={node.id} role="none">
      <button type="button" role="treeitem" aria-selected={node.id === selectedId}
        className={`explorer-tree-file ${node.id === selectedId ? 'is-selected' : ''}`}
        ref={node.id === selectedId ? selected : undefined} title={`${node.title}\n${node.path}`}
        style={{ paddingLeft: depth * 14 + 14 }} onClick={() => onSelect(node)}>
        <span className="explorer-file-icon" aria-hidden="true">▧</span><span>{node.path.split('/').pop()}</span>
      </button>
    </li>)}
  </ul>;
  return <aside className="explorer-tree" aria-label="Markdown documents">
    <div className="explorer-tree-header"><span>DOCUMENTS</span><span>{filtered.length}</span></div>
    <div className="explorer-tree-search"><input aria-label="Find a document" placeholder="Find a document…" value={query} onChange={e => onQuery(e.target.value)} /></div>
    <div className="explorer-tree-scroll">{filtered.length ? render(tree, 0) : <p className="explorer-empty">No matching documents.</p>}</div>
  </aside>;
}
