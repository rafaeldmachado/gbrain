import { expect, test } from 'bun:test';
import { MarkdownManager } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Image from '@tiptap/extension-image';
import { getSchema } from '@tiptap/core';
import { FootnoteDefinition, FootnoteReference, RawMarkdownBlock, RawMarkdownInline, WikiLink } from './markdown-extensions';

const extensions = [StarterKit, TableKit, TaskList, TaskItem, Image, WikiLink, RawMarkdownBlock, RawMarkdownInline, FootnoteReference, FootnoteDefinition];
const manager = () => new MarkdownManager({ extensions });
test('rich text roundtrip preserves wiki links, GFM tables/tasks and semantic comment fences', () => {
  const markdown = '# Launch plan\n\nMeet [[people/alice-example|Alice]] and **ship** the plan.\n\n- [x] Ready\n- [ ] Launch\n\n| Owner | Status |\n| --- | --- |\n| Alice | Ready |\n\n<!-- gbrain:facts:begin -->\n\nA protected section.\n\n<!-- gbrain:facts:end -->\n\n<!-- timeline -->\n\n- History\n\n```ts\nconst ready = true;\n```\n';
  const parser = manager(), output = parser.serialize(parser.parse(markdown));
  for (const kept of ['[[people/alice-example|Alice]]', '**ship**', '- [x] Ready', '- [ ] Launch', 'Owner', 'Alice', '<!-- gbrain:facts:begin -->', '<!-- gbrain:facts:end -->', '<!-- timeline -->', 'const ready = true;']) expect(output).toContain(kept);
});
test('footnotes and inline HTML retain their Markdown syntax and a valid editor document', () => {
  const parser = manager();
  const markdown = 'A footnote[^1] with <span>raw HTML</span>.\n\n[^1]: Extra detail.\n\n    Another paragraph.\n';
  const document = parser.parse(markdown);
  getSchema(extensions).nodeFromJSON(document).check();
  const output = parser.serialize(document);
  expect(output).toContain('[^1]'); expect(output).toContain('[^1]: Extra detail.');
  expect(output).toContain('    Another paragraph.'); expect(output).toContain('<span>raw HTML</span>');
});
test('HTML remains inert raw content rather than becoming executable editor markup', () => {
  const parser = manager();
  const document = parser.parse('<script>window.compromised = true</script>\n');
  expect(document.content?.[0].type).toBe('rawMarkdownBlock');
  expect(parser.serialize(document)).toContain('<script>window.compromised = true</script>');
});
