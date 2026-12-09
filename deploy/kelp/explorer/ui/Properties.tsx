import { useState } from 'react';
import { updateProperties, type PropertyRow } from './model';

export default function Properties({ originalYaml, initialRows, onChange, disabled }: {
  originalYaml: string; initialRows: PropertyRow[]; onChange: (yaml: string, error: string) => void; disabled: boolean;
}) {
  const [rows, setRows] = useState(initialRows);
  const [error, setError] = useState('');
  const update = (next: PropertyRow[]) => {
    setRows(next);
    try { const yaml = updateProperties(originalYaml, next); setError(''); onChange(yaml, ''); }
    catch (cause) { const message = cause instanceof Error ? cause.message : 'Invalid properties.'; setError(message); onChange('', message); }
  };
  const change = (index: number, patch: Partial<PropertyRow>) => update(rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  return <details className="explorer-properties">
    <summary>Properties <span>{rows.length} YAML fields</span>{error && <span className="explorer-error">Needs attention</span>}</summary>
    <div className="explorer-property-rows">
      {rows.map((row, index) => {
        const locked = ['id', 'slug'].includes(row.originalKey || row.key);
        return <div className="explorer-property" key={index}>
          <input aria-label={`Property ${index + 1} name`} value={row.key} disabled={disabled || locked} onChange={e => change(index, { key: e.target.value })} />
          <select aria-label={`${row.key || 'New property'} type`} value={row.kind} disabled={disabled || locked}
            onChange={e => { const kind = e.target.value as PropertyRow['kind']; change(index, { kind, value: kind === 'boolean' ? 'false' : kind === 'json' ? '{}' : kind === 'null' || kind === 'list' ? '' : row.value }); }}>
            <option value="text">Text</option><option value="number">Number</option><option value="boolean">Boolean</option>
            <option value="list">List</option><option value="json">Object / JSON</option><option value="null">Empty</option>
          </select>
          {row.kind === 'boolean' ? <select aria-label={`${row.key} value`} disabled={disabled || locked} value={row.value} onChange={e => change(index, { value: e.target.value })}><option value="true">True</option><option value="false">False</option></select>
            : ['list', 'json'].includes(row.kind) ? <textarea aria-label={`${row.key} value`} disabled={disabled || locked} value={row.value} rows={Math.min(5, Math.max(2, row.value.split('\n').length))} placeholder={row.kind === 'list' ? 'One item per line' : '{}'} onChange={e => change(index, { value: e.target.value })} />
              : <input aria-label={`${row.key} value`} disabled={disabled || locked || row.kind === 'null'} type={row.kind === 'number' ? 'number' : 'text'} value={row.value} onChange={e => change(index, { value: e.target.value })} />}
          <button type="button" className="explorer-icon-button" aria-label={`Remove ${row.key} property`} title={locked ? 'Document identity is managed by GBrain' : 'Remove property'} disabled={disabled || locked} onClick={() => update(rows.filter((_, i) => i !== index))}>×</button>
        </div>;
      })}
      {error && <p role="alert" className="explorer-error">{error}</p>}
      <button type="button" className="btn btn-secondary" disabled={disabled} onClick={() => update([...rows, { key: '', kind: 'text', value: '' }])}>+ Add property</button>
    </div>
  </details>;
}
