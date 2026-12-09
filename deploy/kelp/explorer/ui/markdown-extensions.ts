import { Node, mergeAttributes } from '@tiptap/core';

// Keep Obsidian links as links instead of converting their brackets to escaped text.
export const WikiLink = Node.create({
  name: 'wikiLink', group: 'inline', inline: true, atom: true,
  addAttributes: () => ({ target: { default: '' }, label: { default: '' } }),
  parseHTML: () => [{ tag: 'span[data-wiki-target]', getAttrs: element => ({ target: element.getAttribute('data-wiki-target'), label: element.textContent }) }],
  renderHTML: ({ node, HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, {
    'data-wiki-target': node.attrs.target, class: 'explorer-wiki-link', role: 'link', tabindex: '0',
  }), node.attrs.label || node.attrs.target],
  markdownTokenName: 'wikiLink',
  markdownTokenizer: {
    name: 'wikiLink', level: 'inline', start: source => source.indexOf('[['),
    tokenize: source => {
      const match = source.match(/^\[\[([^\]\n]+)\]\]/);
      if (!match) return undefined;
      const [target, ...label] = match[1].split('|');
      return { type: 'wikiLink', raw: match[0], target, label: label.join('|') };
    },
  },
  parseMarkdown: token => ({ type: 'wikiLink', attrs: { target: token.target, label: token.label || '' } }),
  renderMarkdown: node => `[[${node.attrs?.target}${node.attrs?.label ? `|${node.attrs.label}` : ''}]]`,
});

// Markdown may contain semantic HTML comments, facts fences or embedded HTML.
// Preserve the raw bytes in an inert atom; never execute HTML from brain content.
export const RawMarkdownBlock = Node.create({
  name: 'rawMarkdownBlock', group: 'block', atom: true,
  addAttributes: () => ({ raw: { default: '' } }),
  parseHTML: () => [{ tag: 'div[data-raw-markdown]', getAttrs: element => ({ raw: element.textContent }) }],
  renderHTML: ({ node }) => {
    const raw = String(node.attrs.raw), trimmed = raw.trim();
    const comment = trimmed.startsWith('<!--') && trimmed.indexOf('-->') === trimmed.length - 3;
    return ['div', { 'data-raw-markdown': '', class: comment ? 'explorer-preserved-comment' : 'explorer-raw-markdown', title: 'Preserved Markdown block. Use Source to edit.' }, ['pre', {}, raw]];
  },
  markdownTokenName: 'html',
  parseMarkdown: token => ({ type: 'rawMarkdownBlock', attrs: { raw: token.raw || token.text || '' } }),
  renderMarkdown: node => node.attrs?.raw || '',
});

export const RawMarkdownInline = Node.create({
  name: 'rawMarkdownInline', group: 'inline', inline: true, atom: true,
  addAttributes: () => ({ raw: { default: '' } }),
  parseHTML: () => [{ tag: 'span[data-raw-markdown-inline]', getAttrs: element => ({ raw: element.textContent }) }],
  renderHTML: ({ node }) => ['span', { 'data-raw-markdown-inline': '', class: 'explorer-raw-inline' }, node.attrs.raw],
  markdownTokenName: 'rawMarkdownInline',
  markdownTokenizer: {
    name: 'rawMarkdownInline', level: 'inline', start: source => source.indexOf('<'),
    tokenize: source => {
      const match = source.match(/^(?:<!--[\s\S]*?-->|<\/?[A-Za-z][^>]*>)/);
      return match ? { type: 'rawMarkdownInline', raw: match[0] } : undefined;
    },
  },
  parseMarkdown: token => ({ type: 'rawMarkdownInline', attrs: { raw: token.raw } }),
  renderMarkdown: node => node.attrs?.raw || '',
});

export const FootnoteReference = Node.create({
  name: 'footnoteReference', group: 'inline', inline: true, atom: true,
  addAttributes: () => ({ id: { default: '' } }),
  renderHTML: ({ node }) => ['sup', { class: 'explorer-footnote' }, `[${node.attrs.id}]`],
  markdownTokenName: 'footnoteReference',
  markdownTokenizer: {
    name: 'footnoteReference', level: 'inline', start: source => source.indexOf('[^'),
    tokenize: source => { const match = source.match(/^\[\^([^\]\n]+)\](?!:)/); return match ? { type: 'footnoteReference', raw: match[0], id: match[1] } : undefined; },
  },
  parseMarkdown: token => ({ type: 'footnoteReference', attrs: { id: token.id } }),
  renderMarkdown: node => `[^${node.attrs?.id}]`,
});
export const FootnoteDefinition = RawMarkdownBlock.extend({
  name: 'footnoteDefinition', markdownTokenName: 'footnoteDefinition',
  markdownTokenizer: {
    name: 'footnoteDefinition', level: 'block', start: source => source.search(/^\[\^[^\]\n]+\]:/m),
    tokenize: source => {
      const first = source.match(/^\[\^[^\]\n]+\]:[^\n]*(?:\n|$)/);
      if (!first) return undefined;
      let raw = first[0], remaining = source.slice(raw.length);
      for (;;) {
        const continuation = remaining.match(/^(?:[ \t]+[^\n]*(?:\n|$)|\n+(?=[ \t]))/);
        if (!continuation) break;
        raw += continuation[0]; remaining = remaining.slice(continuation[0].length);
      }
      return { type: 'footnoteDefinition', raw };
    },
  },
  parseMarkdown: token => ({ type: 'footnoteDefinition', attrs: { raw: token.raw } }),
});
