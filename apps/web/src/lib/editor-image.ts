import { assertAssetScope, isSafeEmbeddedImage, MAX_EMBEDDED_IMAGE_BYTES, validateContent } from '@converge/shared';
import {stageAsset} from './asset-outbox-store';
import { uploadImageAsset, librarySource, type ImageSource } from './asset-client';
import { Fragment, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection } from '@tiptap/pm/state';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import type { Editor } from '@tiptap/react';
import { useEffect } from 'react';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

export async function readEmbeddedImage(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > MAX_EMBEDDED_IMAGE_BYTES) {
    throw new Error('Chỉ nhận PNG, JPEG, WebP tối đa 120 KB. Hãy nén ảnh trước khi chèn.');
  }
  const bytes = new Uint8Array(await file.slice(0, 24).arrayBuffer());
  const matches = (signature: number[], offset = 0) => signature.every((byte, index) => bytes[index + offset] === byte);
  const valid = file.type === 'image/png' ? matches(PNG)
    : file.type === 'image/jpeg' ? matches(JPEG)
    : matches(RIFF) && matches(WEBP, 8);
  if (!valid) throw new Error('Định dạng ảnh không khớp với nội dung tệp.');
  if (file.type === 'image/png' && bytes.byteLength >= 24) {
    const header = new DataView(bytes.buffer);
    if (header.getUint32(16) * header.getUint32(20) > 12_000_000) throw new Error('Ảnh vượt giới hạn kích thước điểm ảnh.');
  }
  const source = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Không đọc được ảnh.'));
    reader.readAsDataURL(file);
  });
  if (!isSafeEmbeddedImage(source)) throw new Error('Không đọc được ảnh hợp lệ.');
  const image = new Image();
  image.src = source;
  try { await image.decode(); }
  catch { throw new Error('Không đọc được ảnh hợp lệ.'); }
  if (!image.width || !image.height || image.width * image.height > 12_000_000) {
    throw new Error('Ảnh vượt giới hạn kích thước điểm ảnh.');
  }
  return source;
}

type ImageContext={documentId:string;online:boolean;userId?:string};
const contexts=new WeakMap<Editor,ImageContext>();
export async function readEditorImage(editor:Editor,file:File,signal?:AbortSignal):Promise<ImageSource>{
  const context=contexts.get(editor);
  if(context?.online) return librarySource(context.documentId,await uploadImageAsset(context.documentId,file,{signal}));
  if(context?.userId)return stageAsset(context.userId,context.documentId,file);
  return {src:await readEmbeddedImage(file),assetId:null,assetDocumentId:null,assetPending:null};
}
const scopeKey=new PluginKey('asset-document-scope');
export function useEditorImageInput(editor: Editor | null, report: (message: string) => void,documentId:string,online:boolean,userId?:string) {
  useEffect(()=>{if(editor){contexts.set(editor,{documentId,online,userId});return()=>{contexts.delete(editor);};}},[editor,documentId,online,userId]);
  useEffect(() => {
    if (!editor) return;
    const view = editor.view;
    let active = true;
    const controller=new AbortController();
    // Reject the entire local transaction rather than silently dropping a
    // foreign image from copied content. Server checks existence at commit.
    editor.registerPlugin(new Plugin({key:scopeKey,filterTransaction(tr){
      if(!tr.docChanged || tr.getMeta(ySyncPluginKey))return true;
      try{assertAssetScope(tr.doc.toJSON(),documentId);return true;}
      catch{queueMicrotask(()=>{if(active)report('Ảnh thuộc tài liệu khác. Hãy tải ảnh vào tài liệu này trước khi dán.');});return false;}
    }}));
    async function insert(files: File[], position?: number) {
      const { doc, selection } = view.state;
      try {
        if (files.length > 10) throw new Error('Chọn tối đa 10 ảnh mỗi lần.');
        const sources:ImageSource[]=[];
        // Bounded, sequential decode/upload rather than ten large parallel requests.
        for(const file of files) sources.push(await readEditorImage(editor!,file,controller.signal));
        if (!active || editor!.isDestroyed || !editor!.isEditable) return;
        if (view.state.doc !== doc || !selection.eq(view.state.selection)) {
          throw new Error('Tài liệu hoặc vùng chọn đã thay đổi. Hãy thử chèn ảnh lại.');
        }
        const tr = view.state.tr;
        if (position != null) tr.setSelection(Selection.near(doc.resolve(position)));
        const nodes = sources.map(source => view.state.schema.nodes.embeddedImage!.createChecked(source));
        tr.replaceSelection(new Slice(Fragment.fromArray(nodes), 0, 0));
        assertAssetScope(validateContent(tr.doc.toJSON()),documentId);
        if (tr.docChanged) view.dispatch(tr.scrollIntoView());
        view.focus();
      } catch (error) {
        if (active) report(error instanceof Error ? error.message : 'Không thể chèn ảnh.');
      }
    }
    function paste(event: ClipboardEvent) {
      const clipboard = event.clipboardData;
      if (!editor!.isEditable || !clipboard?.files.length || clipboard.getData('text/html')) return;
      event.preventDefault();
      event.stopPropagation();
      report('');
      void insert(Array.from(clipboard.files));
    }
    function drop(event: DragEvent) {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (!editor!.isEditable) return;
      const position = view.posAtCoords({ left: event.clientX, top: event.clientY });
      if (!position) return;
      report('');
      void insert(Array.from(event.dataTransfer.files), position.pos);
    }
    view.dom.addEventListener('paste', paste, true);
    view.dom.addEventListener('drop', drop, true);
    return () => {
      active = false;
      controller.abort();
      if(!editor.isDestroyed)editor.unregisterPlugin(scopeKey);
      view.dom.removeEventListener('paste', paste, true);
      view.dom.removeEventListener('drop', drop, true);
    };
  }, [editor, report,documentId]);
}
