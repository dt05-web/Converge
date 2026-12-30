import type { JSONContent } from '@tiptap/core';

export type AssetReference = { assetId:string; assetDocumentId:string };
export function isAssetId(value:unknown):value is string {
  return typeof value==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}
export function assetReference(attrs:Record<string,unknown>|undefined):AssetReference|null {
  if(!attrs || !isAssetId(attrs.assetId) || !isAssetId(attrs.assetDocumentId) || attrs.src!=null) return null;
  return {assetId:attrs.assetId,assetDocumentId:attrs.assetDocumentId};
}
export function assetImageUrl(reference:AssetReference) {
  if(!isAssetId(reference.assetId)||!isAssetId(reference.assetDocumentId))throw new Error('Invalid asset reference');
  return '/api/documents/'+reference.assetDocumentId+'/assets/'+reference.assetId;
}
export function listAssetReferences(content:JSONContent):AssetReference[] {
  const refs=new Map<string,AssetReference>();
  function visit(node:JSONContent){
    if(node.type==='embeddedImage'||node.type==='inlineImage'){
      const ref=assetReference(node.attrs);
      if(ref)refs.set(ref.assetDocumentId+':'+ref.assetId,ref);
    }
    for(const child of node.content??[])visit(child);
  }
  visit(content);
  return [...refs.values()];
}
/** Local-only asset drafts must never leave the authoring device. */
export function listPendingAssetReferences(content:JSONContent):AssetReference[]{
  const refs=new Map<string,AssetReference>();
  function visit(node:JSONContent){
    if((node.type==='embeddedImage'||node.type==='inlineImage')&&node.attrs?.assetPending===true){
      const ref=assetReference(node.attrs);
      if(!ref)throw new Error('Invalid pending image reference');
      refs.set(ref.assetDocumentId+':'+ref.assetId,ref);
    }
    node.content?.forEach(visit);
  }
  visit(content);return [...refs.values()];
}
export function assertAssetScope(content:JSONContent,documentId:string) {
  if(listAssetReferences(content).some(ref=>ref.assetDocumentId!==documentId))throw new Error('Asset belongs to another document');
}
