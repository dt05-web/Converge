import * as Y from 'yjs';
import {listPendingAssetReferences,readContent,assetReference} from '@converge/shared';
import {readStagedAsset} from './asset-outbox-store';
import {uploadImageAsset} from './asset-client';

/** Publish barrier: no pending asset ref is sent over WS or RTC. Resolve
 * canonical server IDs only after POST returns committed metadata. Never
 * replace the document root: remap only the exact live Y.XmlElements. */
export async function preparePendingAssets(doc:Y.Doc,userId:string,documentId:string,signal:AbortSignal){
  for(let pass=0;pass<64;pass++){
    const pending=listPendingAssetReferences(readContent(doc));
    if(!pending.length)return;
    const ref=pending[0]!;
    if(ref.assetDocumentId!==documentId)throw new Error('Ảnh chờ thuộc tài liệu khác.');
    signal.throwIfAborted();
    const file=await readStagedAsset(userId,ref);
    const asset=await uploadImageAsset(documentId,file,{signal});
    signal.throwIfAborted();
    // A user may delete/replace the node while bytes are uploading. Only
    // mutate nodes still referring to this exact draft ID.
    doc.transact(()=>{
      function visit(parent:Y.XmlFragment|Y.XmlElement<Record<string,any>>){
        for(const node of parent.toArray())if(node instanceof Y.XmlElement){
          const element=node as Y.XmlElement<Record<string,any>>;
          const attrs=element.getAttributes();
          if((element.nodeName==='embeddedImage'||element.nodeName==='inlineImage')&&attrs.assetPending===true&&assetReference(attrs)?.assetId===ref.assetId&&attrs.assetDocumentId===documentId){
            element.setAttribute('assetId',asset.id);
            element.removeAttribute('assetPending');
          }
          visit(element);
        }
      }
      visit(doc.getXmlFragment('content'));
    },'asset-outbox-ack');
  }
  if(listPendingAssetReferences(readContent(doc)).length)throw new Error('Còn ảnh chờ đồng bộ. Hãy kết nối lại.');
}
