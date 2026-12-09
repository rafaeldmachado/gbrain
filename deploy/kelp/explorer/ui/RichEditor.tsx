import { useEffect, useRef } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { TableKit } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Image from '@tiptap/extension-image';
import { FootnoteDefinition, FootnoteReference, RawMarkdownBlock, RawMarkdownInline, WikiLink } from './markdown-extensions';

export default function RichEditor({ initialBody, onChange, onWikiLink, disabled }: {
  initialBody: string; onChange: (body: string) => void; onWikiLink: (target: string) => void; disabled: boolean;
}) {
  const changed = useRef(onChange); changed.current = onChange;
  const navigate = useRef(onWikiLink); navigate.current = onWikiLink;
  const editor = useEditor({
    extensions: [StarterKit.configure({ link: { openOnClick: false, HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } } }),
      Markdown.configure({ markedOptions: { gfm: true } }), TableKit, TaskList, TaskItem.configure({ nested: true }), Image,
      WikiLink, RawMarkdownBlock, RawMarkdownInline, FootnoteReference, FootnoteDefinition],
    content: initialBody, contentType: 'markdown', editable: !disabled,
    onUpdate: ({ editor }) => changed.current(editor.getMarkdown()),
    editorProps: {
      attributes: { 'aria-label': 'Markdown rich text editor', role: 'textbox', 'aria-multiline': 'true', spellcheck: 'true' },
      handleClick: (_view, _position, event) => {
        const link = (event.target as HTMLElement).closest<HTMLElement>('[data-wiki-target]');
        if (!link) return false;
        event.preventDefault(); navigate.current(link.dataset.wikiTarget || ''); return true;
      },
      handleKeyDown: (_view, event) => {
        const link = (event.target as HTMLElement).closest<HTMLElement>('[data-wiki-target]');
        if (link && event.key === 'Enter') { event.preventDefault(); navigate.current(link.dataset.wikiTarget || ''); return true; }
        return false;
      },
    },
  });
  const state = useEditorState({ editor, selector: ({ editor }) => editor ? {
    bold: editor.isActive('bold'), italic: editor.isActive('italic'), strike: editor.isActive('strike'),
    heading: [1, 2, 3].find(level => editor.isActive('heading', { level })) || 0,
    bullets: editor.isActive('bulletList'), ordered: editor.isActive('orderedList'), task: editor.isActive('taskList'),
    code: editor.isActive('codeBlock'), quote: editor.isActive('blockquote'),
  } : null });
  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);
  if (!editor) return <p className="explorer-empty">Loading editor…</p>;
  const button = (label: string, text: string, action: () => void, active = false) => <button type="button" title={label} aria-label={label}
    aria-pressed={active} disabled={disabled} className={active ? 'is-active' : ''} onClick={action}>{text}</button>;
  const link = () => {
    const href = window.prompt('Link URL', editor.getAttributes('link').href || 'https://');
    if (href === null) return;
    if (!href.trim()) editor.chain().focus().extendMarkRange('link').unsetLink().run();
    else if (/^(?:https?:\/\/|mailto:)/i.test(href)) editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
  };
  return <>
    <div className="explorer-format-toolbar" role="toolbar" aria-label="Text formatting">
      <select aria-label="Text style" disabled={disabled} value={state?.heading || 0} onChange={e => { const level = Number(e.target.value); if (level) editor.chain().focus().setHeading({ level: level as 1 | 2 | 3 }).run(); else editor.chain().focus().setParagraph().run(); }}>
        <option value="0">Paragraph</option><option value="1">Heading 1</option><option value="2">Heading 2</option><option value="3">Heading 3</option>
      </select>
      {button('Bold', 'B', () => editor.chain().focus().toggleBold().run(), state?.bold)}
      {button('Italic', 'I', () => editor.chain().focus().toggleItalic().run(), state?.italic)}
      {button('Strikethrough', 'S̶', () => editor.chain().focus().toggleStrike().run(), state?.strike)}
      <span className="explorer-toolbar-separator" />
      {button('Bullet list', '• List', () => editor.chain().focus().toggleBulletList().run(), state?.bullets)}
      {button('Numbered list', '1. List', () => editor.chain().focus().toggleOrderedList().run(), state?.ordered)}
      {button('Task list', '☑', () => editor.chain().focus().toggleTaskList().run(), state?.task)}
      {button('Blockquote', '❞', () => editor.chain().focus().toggleBlockquote().run(), state?.quote)}
      {button('Code block', '</>', () => editor.chain().focus().toggleCodeBlock().run(), state?.code)}
      {button('Insert link', '↗', link, editor.isActive('link'))}
      {button('Insert table', '▦', () => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}
      {button('Horizontal rule', '―', () => editor.chain().focus().setHorizontalRule().run())}
      <span className="explorer-toolbar-separator" />
      {button('Undo', '↶', () => editor.chain().focus().undo().run())}
      {button('Redo', '↷', () => editor.chain().focus().redo().run())}
    </div>
    <EditorContent editor={editor} className="explorer-rich-editor" />
  </>;
}
