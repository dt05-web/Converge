import { useEffect, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { makeEditorExtensions } from '@converge/shared';
import type { RichContent } from '@/lib/api';
import { EditorToolbar } from '../editor-toolbar';

export function MergeResultEditor({ initial, disabled, label, onChange, invalid, errorId }: {
  initial: RichContent;
  disabled: boolean;
  label: string;
  invalid?: boolean;
  errorId?: string;
  onChange: (doc: RichContent) => void;
}) {
  const [, redraw] = useState(0);
  const editor = useEditor({
    extensions: makeEditorExtensions({ history: true }),
    editorProps: { attributes: { class: 'document-prose', 'aria-label': label } },
    content: initial,
    immediatelyRender: false,
    editable: !disabled,
    onUpdate: ({ editor }) => onChange(editor.getJSON() as RichContent),
    onSelectionUpdate: () => redraw(value => value + 1),
  });
  useEffect(() => { editor?.setEditable(!disabled); }, [editor, disabled]);
  useEffect(() => {
    if (!editor) return;
    editor.view.dom.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    if (invalid && errorId) editor.view.dom.setAttribute('aria-describedby', errorId);
    else editor.view.dom.removeAttribute('aria-describedby');
  }, [editor, invalid, errorId]);
  return <div className="merge-result-editor">
    <EditorToolbar editor={editor} disabled={disabled} />
    <EditorContent editor={editor} />
  </div>;
}
