import type { Editor } from '@tiptap/react';
import { isIMEKey } from './ime-keyboard';
import { Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection, type Selection } from '@tiptap/pm/state';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import { validateContent, newFootnoteId, footnoteAtSelection, type SectionBreakKind } from '@converge/shared';
import { readEditorImage } from './editor-image';
import {insertPhysicalSpanRow,splitPhysicalSpanCell} from './experimental-span-row-insert';

const commands = {
  undo: { run: (editor: Editor) => editor.chain().focus().undo().run(), when: (editor: Editor) => editor.can().undo() },
  redo: { run: (editor: Editor) => editor.chain().focus().redo().run(), when: (editor: Editor) => editor.can().redo() },
  selectAll: { run: (editor: Editor) => editor.chain().focus().selectAll().run(), readonly: true },
  deleteSelection: { run: (editor: Editor) => editor.chain().focus().deleteSelection().run(), when: (editor: Editor) => !editor.state.selection.empty },
  bold: { run: (editor: Editor) => editor.chain().focus().toggleBold().run() },
  italic: { run: (editor: Editor) => editor.chain().focus().toggleItalic().run() },
  underline: { run: (editor: Editor) => editor.chain().focus().toggleUnderline().run() },
  strike: { run: (editor: Editor) => editor.chain().focus().toggleStrike().run() },
  superscript: { run: (editor: Editor) => editor.chain().focus().toggleMark('scriptPosition',{position:'super'}).run() },
  subscript: { run: (editor: Editor) => editor.chain().focus().toggleMark('scriptPosition',{position:'sub'}).run() },
  uppercase: { run: (editor: Editor) => changeTextCase(editor, 'upper'), when: (editor: Editor) => !editor.state.selection.empty },
  lowercase: { run: (editor: Editor) => changeTextCase(editor, 'lower'), when: (editor: Editor) => !editor.state.selection.empty },
  titlecase: { run: (editor: Editor) => changeTextCase(editor, 'title'), when: (editor: Editor) => !editor.state.selection.empty },
  normalText: {run:(editor:Editor)=>editor.chain().focus().setParagraph().run()},
  heading1: {run:(editor:Editor)=>editor.chain().focus().setHeading({level:1}).run()},
  heading2: {run:(editor:Editor)=>editor.chain().focus().setHeading({level:2}).run()},
  heading3: {run:(editor:Editor)=>editor.chain().focus().setHeading({level:3}).run()},
  heading4: {run:(editor:Editor)=>editor.chain().focus().setHeading({level:4}).run()},
  heading5: {run:(editor:Editor)=>editor.chain().focus().setHeading({level:5}).run()},
  heading6: {run:(editor:Editor)=>editor.chain().focus().setHeading({level:6}).run()},
  alignLeft: { run: (editor: Editor) => editor.chain().focus().setTextAlign('left').run() },
  alignCenter: { run: (editor: Editor) => editor.chain().focus().setTextAlign('center').run() },
  alignRight: { run: (editor: Editor) => editor.chain().focus().setTextAlign('right').run() },
  justify: { run: (editor: Editor) => editor.chain().focus().setTextAlign('justify').run() },
  bullets: { run: (editor: Editor) => changeListType(editor,'bulletList') },
  numbers: { run: (editor: Editor) => changeListType(editor,'orderedList') },
  checklist: {run:(editor:Editor)=>changeListType(editor,'taskList')},
  indentList: {run:(editor:Editor)=>editor.chain().focus().sinkListItem(editor.isActive('taskItem')?'taskItem':'listItem').run(),when:(editor:Editor)=>editor.can().sinkListItem(editor.isActive('taskItem')?'taskItem':'listItem')},
  outdentList: {run:(editor:Editor)=>editor.chain().focus().liftListItem(editor.isActive('taskItem')?'taskItem':'listItem').run(),when:(editor:Editor)=>editor.can().liftListItem(editor.isActive('taskItem')?'taskItem':'listItem')},
  quote: { run: (editor: Editor) => editor.chain().focus().toggleBlockquote().run() },
  codeBlock: { run: (editor: Editor) => editor.chain().focus().toggleCodeBlock().run(), when: (editor: Editor) => editor.can().toggleCodeBlock() },
  rule: { run: (editor: Editor) => editor.chain().focus().setHorizontalRule().run() },
  clear: { run: (editor: Editor) => editor.chain().focus().unsetAllMarks().clearNodes().run() },
  tableProperties: { run: (editor:Editor)=>editor.view.dom.dispatchEvent(new CustomEvent('converge-table-properties')), when:(editor:Editor)=>editor.isActive('table') },
  table: { run: (editor: Editor) => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  rowBefore: { run: (editor: Editor) => insertPhysicalSpanRow(editor,true) ?? editor.chain().focus().addRowBefore().run(), when: (editor: Editor) => editor.can().addRowBefore() },
  rowAfter: { run: (editor: Editor) => insertPhysicalSpanRow(editor,false) ?? editor.chain().focus().addRowAfter().run(), when: (editor: Editor) => editor.can().addRowAfter() },
  columnAfter: { run: (editor: Editor) => editor.chain().focus().addColumnAfter().run(), when: (editor: Editor) => editor.can().addColumnAfter() },
  mergeCells: { run: (editor: Editor) => editor.chain().focus().mergeCells().run(), when: (editor: Editor) => editor.can().mergeCells() },
  splitCell: { run: (editor: Editor) => splitPhysicalSpanCell(editor) ?? editor.chain().focus().splitCell().run(), when: (editor: Editor) => editor.can().splitCell() },
  pageBreak: { run: insertPageBreak },
  footnote: { run: insertFootnote, when: canInsertFootnote },
  deleteFootnote: { run: deleteFootnote, when: (editor: Editor) => !!footnoteAtSelection(editor.state) },
  continuousSection: { run: (editor: Editor) => insertSectionBreak(editor, 'continuous'), when: canInsertBlockBreak },
  nextPageSection: { run: (editor: Editor) => insertSectionBreak(editor, 'nextPage'), when: canInsertBlockBreak },
  lineStart: { run: (editor: Editor) => moveToVisualLineEdge(editor, 'backward', false), readonly: true },
  lineEnd: { run: (editor: Editor) => moveToVisualLineEdge(editor, 'forward', false), readonly: true },
  extendLineStart: { run: (editor: Editor) => moveToVisualLineEdge(editor, 'backward', true), readonly: true },
  extendLineEnd: { run: (editor: Editor) => moveToVisualLineEdge(editor, 'forward', true), readonly: true },
  copy: { run: (editor: Editor) => clipboardCommand(editor, 'copy'), readonly: true, when: (editor: Editor) => !editor.state.selection.empty },
  cut: { run: (editor: Editor) => clipboardCommand(editor, 'cut'), when: (editor: Editor) => !editor.state.selection.empty },
  paste: { run: (editor: Editor) => clipboardCommand(editor, 'paste') },
  pastePlain: { run: (editor: Editor) => clipboardCommand(editor, 'pastePlain') },
  pasteTable: { run: (editor: Editor) => clipboardCommand(editor, 'pasteTable') },
  copyMarkdown: {run:(editor:Editor)=>clipboardCommand(editor,'copyMarkdown'),readonly:true,when:(editor:Editor)=>!editor.state.selection.empty},
  pasteMarkdown: {run:(editor:Editor)=>clipboardCommand(editor,'pasteMarkdown')},
} satisfies Record<string, { run: (editor: Editor) => boolean | Promise<void>; readonly?: boolean; when?: (editor: Editor) => boolean }>;

export type EditorCommand = keyof typeof commands;

// A cross-type conversion operates on the innermost complete list, preserving
// its nested lists and rich children. Never flatten list items into plain text.
function changeListType(editor:Editor,target:'bulletList'|'orderedList'|'taskList'){
 const {selection,schema}=editor.state;
 const toggle=()=>target==='bulletList'?editor.chain().focus().toggleBulletList().run():target==='orderedList'?editor.chain().focus().toggleOrderedList().run():editor.chain().focus().toggleTaskList().run();
 const {$from,$to}=selection;
 for(let depth=$from.depth;depth>0;depth--){
  const node=$from.node(depth);
  if(!['bulletList','orderedList','taskList'].includes(node.type.name))continue;
  if(node.type.name===target)return toggle();
  const pos=$from.before(depth);
  if($to.pos>pos+node.nodeSize-1)return false;
  const items=[];const itemType=schema.nodes[target==='taskList'?'taskItem':'listItem']!;
  for(let i=0;i<node.childCount;i++){const item=node.child(i);items.push(itemType.createChecked(target==='taskList'?{checked:item.attrs.checked===true}:null,item.content));}
  const replacement=schema.nodes[target]!.createChecked(null,items);
  const tr=editor.state.tr.replaceWith(pos,pos+node.nodeSize,replacement);
  validateContent(tr.doc.toJSON());
  tr.setSelection(TextSelection.between(tr.doc.resolve(Math.min(tr.doc.content.size,$from.pos)),tr.doc.resolve(Math.min(tr.doc.content.size,$to.pos))));
  editor.view.dispatch(tr.scrollIntoView());editor.view.focus();return true;
 }
 return toggle();
}

function changeTextCase(editor: Editor, mode: 'upper' | 'lower' | 'title') {
  const { from, to } = editor.state.selection;
  if (from === to) return false;
  const changes: {from:number;to:number;text:string;marks:readonly import('@tiptap/pm/model').Mark[]}[] = [];
  let end = -1, inWord = false;
  editor.state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.isAtom && !node.isText) return false;
    if (!node.isText || !node.text) return;
    const start = Math.max(pos, from), stop = Math.min(pos + node.nodeSize, to);
    const value = node.text.slice(start - pos, stop - pos);
    if (end !== start) inWord = false;
    let text = '';
    for (const character of value) {
      const letter = /[\p{L}\p{M}\p{N}]/u.test(character);
      text += mode === 'upper' ? character.toLocaleUpperCase('vi') :
        mode === 'lower' ? character.toLocaleLowerCase('vi') :
        letter && !inWord ? character.toLocaleUpperCase('vi') : character.toLocaleLowerCase('vi');
      inWord = letter;
    }
    end = stop;
    if (text !== value) changes.push({from:start,to:stop,text,marks:node.marks});
  });
  if (!changes.length) return false;
  const tr = editor.state.tr;
  for (const change of changes.reverse()) tr.replaceWith(change.from, change.to, editor.schema.text(change.text, change.marks));
  validateContent(tr.doc.toJSON());
  tr.setSelection(TextSelection.between(tr.doc.resolve(tr.mapping.map(from, -1)), tr.doc.resolve(tr.mapping.map(to, 1))));
  editor.view.dispatch(tr.scrollIntoView()); editor.view.focus(); return true;
}


function canInsertFootnote(editor: Editor) {
  const { selection } = editor.state;
  return selection instanceof TextSelection && selection.empty && ['paragraph', 'heading'].includes(selection.$from.parent.type.name);
}

function insertFootnote(editor: Editor) {
  if (!canInsertFootnote(editor)) return false;
  const { selection, schema, tr } = editor.state;
  const pos = selection.from;
  const note = schema.nodes.footnote!.create({ id: newFootnoteId() }, schema.text('Nội dung chú thích'));
  tr.insert(pos, note);
  tr.setSelection(NodeSelection.create(tr.doc, pos));
  validateContent(tr.doc.toJSON());
  const undo = yUndoPluginKey.getState(editor.state)?.undoManager;
  undo?.stopCapturing();
  editor.view.dispatch(tr.scrollIntoView());
  undo?.stopCapturing(); editor.view.focus(); return true;
}

function deleteFootnote(editor: Editor) {
  const note = footnoteAtSelection(editor.state);
  if (!note) return false;
  const tr = editor.state.tr.delete(note.pos, note.pos + note.node.nodeSize);
  validateContent(tr.doc.toJSON());
  const undo = yUndoPluginKey.getState(editor.state)?.undoManager;
  undo?.stopCapturing();
  editor.view.dispatch(tr.scrollIntoView());
  undo?.stopCapturing(); editor.view.focus(); return true;
}

function canInsertBlockBreak(editor: Editor) {
  const selection = editor.state.selection;
  return selection.empty && canSplitTextBlock(selection);
}

function canSplitTextBlock(selection: Selection) {
  return selection instanceof TextSelection && selection.$from.sameParent(selection.$to) && selection.$from.depth === 1
    && ['paragraph', 'heading'].includes(selection.$from.parent.type.name);
}

function insertSectionBreak(editor: Editor, kind: SectionBreakKind) {
  return insertBlockBreak(editor, editor.state.schema.nodes.sectionBreak!.create({ kind }));
}

function insertBlockBreak(editor: Editor, next: ProseMirrorNode) {
  if (!canSplitTextBlock(editor.state.selection)) return false;
  const { schema, tr } = editor.state;
  if (!tr.selection.empty) tr.deleteSelection();
  const { selection } = tr;
  const { $from } = selection;
  let boundary = $from.before(1);
  if ($from.parentOffset > 0 && $from.parentOffset === $from.parent.content.size) boundary = $from.after(1);
  else if ($from.parentOffset > 0) {
    tr.split(selection.from);
    boundary = selection.from + 1;
  }
  tr.insert(boundary, next);
  const after = boundary + next.nodeSize;
  if (!tr.doc.nodeAt(after)?.isTextblock) tr.insert(after, schema.nodes.paragraph!.create());
  tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView();
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}

export function sectionAtSelection(editor: Editor) {
  const { doc, selection } = editor.state;
  let section: { pos: number; node: NonNullable<ReturnType<typeof doc.nodeAt>> } | undefined;
  doc.forEach((node, pos) => {
    if (pos <= selection.from && node.type.name === 'sectionBreak') section = { pos, node };
  });
  return section;
}

export function currentEditorRange(editor: Editor) {
  const view = editor.view;
  const native = view.dom.ownerDocument.getSelection();
  if (native && !native.isCollapsed && view.dom.contains(native.anchorNode) && view.dom.contains(native.focusNode)) {
    // Selectionchange can arrive after a shortcut or menu click in the same task.
    const start = view.posAtDOM(native.anchorNode!, native.anchorOffset);
    const end = view.posAtDOM(native.focusNode!, native.focusOffset);
    return { from: Math.min(start, end), to: Math.max(start, end) };
  }
  return { from: view.state.selection.from, to: view.state.selection.to };
}

export function canRunEditorCommand(editor: Editor | null, command: EditorCommand): boolean {
  const entry = commands[command];
  return !!editor && !editor.isDestroyed && (('readonly' in entry && entry.readonly) || editor.isEditable) && (!('when' in entry) || entry.when(editor));
}

export function runEditorCommand(editor: Editor | null, command: EditorCommand, report?: (error: string) => void): boolean {
  if (!editor || !canRunEditorCommand(editor, command)) return false;
  const separate = ['pageBreak','bold','italic','underline','strike','superscript','subscript','uppercase','lowercase','titlecase','alignLeft','alignCenter','alignRight','justify','bullets','numbers','checklist','indentList','outdentList','clear'].includes(command);
  const undo = separate ? yUndoPluginKey.getState(editor.state)?.undoManager : undefined;
  undo?.stopCapturing();
  const done = commands[command].run(editor);
  if (typeof done === 'boolean') { undo?.stopCapturing(); return done; }
  void done.catch(error => report?.(error instanceof Error && error.name === 'Error' ? error.message : 'Không truy cập được bảng nhớ tạm. Hãy dùng phím tắt của trình duyệt.'));
  return true;
}

export function editorCommandForKey(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing'> & {code?:string;keyCode?:number}): EditorCommand | undefined {
  if (isIMEKey(event)) return;
  if (event.altKey) {
    if(!(event.ctrlKey||event.metaKey)||event.shiftKey)return;
    if(event.key.toLowerCase()==='f')return 'footnote';
    const digit=event.code?.match(/^Digit([0-6])$/)?.[1]??event.key.match(/^[0-6]$/)?.[0];
    if(digit!==undefined)return (digit==='0'?'normalText':'heading'+digit) as EditorCommand;
    return;
  }
  const key = event.key.toLowerCase();
  if (!(event.ctrlKey || event.metaKey)) {
    if (key === 'end') return event.shiftKey ? 'extendLineEnd' : 'lineEnd';
    if (key === 'home') return event.shiftKey ? 'extendLineStart' : 'lineStart';
    return;
  }
  if (event.shiftKey) {
    const shifted:Record<string,EditorCommand>={z:'redo',l:'alignLeft',e:'alignCenter',r:'alignRight',j:'justify'};
    if(event.code==='Digit7'||key==='7'||key==='&')return 'numbers';
    if(event.code==='Digit8'||key==='8'||key==='*')return 'bullets';
    if(event.code==='Digit9'||key==='9'||key==='(')return 'checklist';
    return shifted[key];
  }
  if (key === '.') return 'superscript';
  if (key === ',') return 'subscript';
  const shortcuts: Record<string, EditorCommand> = { b: 'bold', i: 'italic', u: 'underline', z: 'undo', y: 'redo', enter: 'pageBreak' };
  return shortcuts[key];
}

function replaceAcrossParagraphs(editor: Editor, pageBreak: ProseMirrorNode) {
  const { selection, tr } = editor.state;
  if (!(selection instanceof TextSelection)) return false;
  const { $from, $to } = selection;
  if ($from.depth !== 1 || $to.depth !== 1 || $from.sameParent($to)) return false;
  if ($from.parent.type.name !== 'paragraph' || $to.parent.type.name !== 'paragraph') return false;

  const before = $from.parent.cut(0, $from.parentOffset);
  const after = $to.parent.cut($to.parentOffset);
  const start = $from.before();
  const blocks = before.content.size ? [before, pageBreak, after] : [pageBreak, after];
  tr.replaceWith(start, $to.after(), blocks);
  const position = start + (before.content.size ? before.nodeSize : 0) + pageBreak.nodeSize + 1;
  tr.setSelection(TextSelection.create(tr.doc, position)).scrollIntoView();
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}
// Reveal the new caret after pagination has applied its asynchronous page spacers.
function insertPageBreak(editor:Editor) {
  const pageBreak = editor.state.schema.nodes.pageBreak!.create();
  const ok = canSplitTextBlock(editor.state.selection)
    ? insertBlockBreak(editor, pageBreak)
    : replaceAcrossParagraphs(editor, pageBreak) || editor.chain().focus().insertContent([{type:'pageBreak'},{type:'paragraph'}]).scrollIntoView().run();
  if(ok){
    const {view}=editor;
    const selection=view.state.selection;
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(editor.isDestroyed||!view.hasFocus()||!view.state.selection.eq(selection))return;
      const host=view.dom.closest('.document-paper-wrap');
      if(!host)return;
      const caret=view.coordsAtPos(view.state.selection.head),bounds=host.getBoundingClientRect();
      if(caret.bottom>bounds.bottom-24||caret.top<bounds.top+12)host.scrollTop+=caret.top-bounds.top-24;
    }));
  }
  return ok;
}
function moveToVisualLineEdge(editor: Editor, direction: 'backward' | 'forward', extend: boolean) {
  const view = editor.view;
  const selection = view.dom.ownerDocument.getSelection();
  if (!selection?.modify || !selection.anchorNode || !selection.focusNode || !view.dom.contains(selection.anchorNode) || !view.dom.contains(selection.focusNode)) return false;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  const anchor = view.posAtDOM(anchorNode, anchorOffset);
  // Measure the visual edge using the browser, then let ProseMirror commit the selection.
  selection.collapse(focusNode, focusOffset);
  selection.modify('move', direction, 'lineboundary');
  const head = selection.focusNode && view.dom.contains(selection.focusNode) ? view.posAtDOM(selection.focusNode, selection.focusOffset) : null;
  selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
  if (head === null) return false;
  const { doc, tr } = view.state;
  const target = TextSelection.between(doc.resolve(extend ? anchor : head), doc.resolve(head), direction === 'forward' ? 1 : -1);
  view.dispatch(tr.setSelection(target));
  return true;
}

async function clipboardCommand(editor: Editor, action: 'copy' | 'cut' | 'paste' | 'pastePlain' | 'pasteTable' | 'copyMarkdown' | 'pasteMarkdown') {
  const clipboard = navigator.clipboard;
  if (!clipboard) throw new Error('Trình duyệt yêu cầu dùng phím tắt để truy cập bảng nhớ tạm.');
  const view = editor.view;
  const { doc, selection } = view.state;
  const ensureSelection = () => {
    if (editor.isDestroyed || !editor.isEditable || view.state.doc !== doc || !view.state.selection.eq(selection)) {
      throw new Error('Tài liệu hoặc vùng chọn vừa thay đổi. Hãy thao tác lại.');
    }
  };

  if(action==='copyMarkdown'){
    const {exportMarkdown}=await import('./interchange-files');
    if(editor.isDestroyed||view.state.doc!==doc||!view.state.selection.eq(selection))throw new Error('Tài liệu hoặc vùng chọn vừa thay đổi.');
    const content=validateContent({type:'doc',content:selection.content().content.toJSON()});
    await clipboard.writeText(exportMarkdown(content));if(!editor.isDestroyed)view.focus();return;
  }
  if(action==='pasteMarkdown'){
    const text=await clipboard.readText();ensureSelection();
    if(!text.trim())return;
    const {importMarkdown}=await import('./interchange-files');ensureSelection();
    const content=view.state.schema.nodeFromJSON(importMarkdown(text));
    const tr=view.state.tr.replaceSelection(Slice.maxOpen(content.content));
    validateContent(tr.doc.toJSON());
    const undo=yUndoPluginKey.getState(view.state)?.undoManager;undo?.stopCapturing();
    try{view.dispatch(tr.scrollIntoView());}finally{undo?.stopCapturing();}
    view.focus();return;
  }
  if (action === 'copy' || action === 'cut') {
    const { dom, text } = view.serializeForClipboard(selection.content());
    if (clipboard.write && typeof ClipboardItem !== 'undefined') {
      await clipboard.write([new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': new Blob([dom.innerHTML], { type: 'text/html' }),
      })]);
    } else await clipboard.writeText(text);
    if (action === 'cut') {
      ensureSelection();
      view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
    }
    if (!editor.isDestroyed) view.focus();
    return;
  }

  if(action==='pasteTable'){
    const text=await clipboard.readText();
    ensureSelection();
    if(text.length>2_000_000)throw new Error('Nội dung bảng quá lớn.');
    const lines=text.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').map(line=>line.split('\t'));
    if(!lines.length||lines.length>100||lines[0]!.length>100||!text.includes('\t')||lines.some(line=>line.length!==lines[0]!.length))throw new Error('Chọn dữ liệu TSV hình chữ nhật tối đa 100 hàng × 100 cột.');
    const table=document.createElement('table');
    const body=table.createTBody();
    for(const line of lines){
      const row=body.insertRow();
      for(const value of line){const p=document.createElement('p');p.textContent=value;row.insertCell().append(p);}
    }
    view.pasteHTML(table.outerHTML);
  } else if (action === 'pastePlain' || !clipboard.read) {
    const text = await clipboard.readText();
    ensureSelection();
    if (text.length > 2_000_000) throw new Error('Văn bản trong bảng nhớ tạm quá lớn.');
    if (text) view.pasteText(text);
  } else {
    const [item] = await clipboard.read();
    if (!item) return;
    if (item.types.includes('text/html')) {
      const html = await (await item.getType('text/html')).text();
      ensureSelection();
      if (html.length > 2_000_000) throw new Error('Nội dung HTML trong bảng nhớ tạm quá lớn.');
      if (html) view.pasteHTML(html);
    } else if (item.types.includes('text/plain')) {
      const text = await (await item.getType('text/plain')).text();
      ensureSelection();
      if (text.length > 2_000_000) throw new Error('Văn bản trong bảng nhớ tạm quá lớn.');
      if (text) view.pasteText(text);
    } else {
      const type = item.types.find(type => ['image/png', 'image/jpeg', 'image/webp'].includes(type));
      if (!type) throw new Error('Bảng nhớ tạm không có văn bản hoặc ảnh được hỗ trợ.');
      const blob = await item.getType(type);
      const source = await readEditorImage(editor,new File([blob], 'clipboard', { type }));
      ensureSelection();
      const tr = view.state.tr.replaceSelectionWith(view.state.schema.nodes.embeddedImage!.createChecked(source), false);
      validateContent(tr.doc.toJSON());
      view.dispatch(tr.scrollIntoView());
    }
  }
  view.focus();
}
