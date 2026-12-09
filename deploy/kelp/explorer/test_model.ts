import { expect, test } from 'bun:test';
import { ancestorFolders, composeDocument, makeTree, splitDocument, typeColor, updateProperties } from '../admin/src/explorer/model';
import type { ExplorerNode } from '../admin/src/explorer/types';

const markdown = '---\ntitle: Example\ntype: note\n# Keep this comment\ndate: 2026-01-02\nactive: true\nweight: 2\ntags: [alpha, beta]\nnested:\n  count: 3\n---\n\n# Example\n\n[[people/alice-example|Alice]]\n\n<!-- timeline -->\n\n- A timeline entry\n';
test('structured frontmatter edits preserve dates, comments, nested objects and the body', () => {
  const document = splitDocument(markdown);
  const rows = document.rows.map(row => row.key === 'title' ? { ...row, value: 'Changed title' } : row);
  const yaml = updateProperties(document.yaml, rows);
  expect(yaml).toContain('# Keep this comment'); expect(yaml).toContain('date: 2026-01-02');
  const result = splitDocument(composeDocument(yaml, document.body));
  expect(result.body).toBe(document.body); expect(result.rows.find(row => row.key === 'nested')?.value).toContain('"count": 3');
  expect(result.rows.find(row => row.key === 'active')?.kind).toBe('boolean');
});
test('invalid structured properties cannot silently enter a save', () => {
  const document = splitDocument(markdown);
  expect(() => updateProperties(document.yaml, [...document.rows, document.rows[0]])).toThrow();
  expect(() => updateProperties(document.yaml, document.rows.map(row => row.key === 'nested' ? { ...row, value: '{broken' } : row))).toThrow();
  expect(() => updateProperties(document.yaml, document.rows.map(row => row.key === 'weight' ? { ...row, value: '' } : row))).toThrow();
});
test('editing one YAML property preserves whitespace and empty or multiline array items elsewhere', () => {
  const original = '---\ntitle: Example\nlabels: [" leading", "trailing "]\nempty: [""]\nmultiline: ["first\\nsecond"]\n---\n\nBody.\n';
  const document = splitDocument(original);
  const rows = document.rows.map(row => row.key === 'title' ? { ...row, value: 'New title' } : row);
  const saved = splitDocument(composeDocument(updateProperties(document.yaml, rows), document.body));
  for (const name of ['labels', 'empty', 'multiline']) {
    expect(saved.rows.find(row => row.key === name)?.value).toBe(document.rows.find(row => row.key === name)?.value);
  }
});
test('the tree uses real file paths and exposes ancestors for selected graph nodes', () => {
  const nodes = [{ id: 'one', path: 'notes/plan.md' }, { id: 'two', path: 'people/team/alice-example.md' }] as ExplorerNode[];
  const tree = makeTree(nodes);
  expect(tree.folders.map(folder => folder.name)).toEqual(['notes', 'people']);
  expect(tree.folders[1].folders[0].files[0].id).toBe('two');
  expect(ancestorFolders(nodes[1].path)).toEqual(['/people', '/people/team']);
});
test('node and relationship colors are stable by type', () => {
  expect(typeColor('person')).toBe(typeColor('person'));
  expect(typeColor('person')).not.toBe(typeColor('company'));
  expect(typeColor('works_at', true)).not.toBe(typeColor('mentions', true));
  expect(typeof typeColor('constructor')).toBe('string');
});
