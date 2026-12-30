import {createHash} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import * as Y from 'yjs';
import {TableMap} from '@tiptap/pm/tables';
import {contentToText,createYDoc,readContent,validateContent,inspectExperimentalOrder,newBrokenReferences,editorSchema,type DocumentContent,type RecoveryReviewItem} from '@converge/shared';
import {binary,type Database,type Queryable} from './database.js';
import type {Collaboration} from './collaboration.js';
import {currentUser,documentRole,HttpError,requireWrite} from './security.js';
import {assertDocumentAssets} from './assets.js';
import {assertApprovalUnlocked} from './approval.js';

const route='/api/documents/:id/branches/:branchId/recoveries/:recoveryId/evidence/:itemIndex/cell-copy';
const params=z.object({id:z.uuid(),branchId:z.uuid(),recoveryId:z.string().min(1).max(128),itemIndex:z.coerce.number().int().min(0).max(100000)});
const pathSchema=z.tuple([z.number().int().min(0).max(100000),z.number().int().min(0).max(100000),z.number().int().min(0).max(100000)]);
const selection=z.object({expectedRevision:z.number().int().nonnegative(),sourcePath:pathSchema,targetPath:pathSchema,targetId:z.string().min(1).max(100)}).strict();
type Path=z.infer<typeof pathSchema>;
type Selection=z.infer<typeof selection>;
type Params=z.infer<typeof params>;
const sha=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const cellType=(n:DocumentContent|undefined)=>n?.type==='tableCell'||n?.type==='tableHeader';
function getCell(content:DocumentContent,[t,r,c]:Path){
 const table=content.content?.[t],row=table?.content?.[r],cell=row?.content?.[c];
 if(table?.type!=='table'||row?.type!=='tableRow'||!cellType(cell))throw new HttpError(409,'Ô được chọn không còn hợp lệ.');
 return cell!;
}
function xmlCell(doc:Y.Doc,[t,r,c]:Path){
 const table=doc.getXmlFragment('content').get(t);
 const row=table instanceof Y.XmlElement?table.get(r):null;
 const cell=row instanceof Y.XmlElement?row.get(c):null;
 if(!(table instanceof Y.XmlElement)||table.nodeName!=='table'||!(row instanceof Y.XmlElement)||row.nodeName!=='tableRow'||!(cell instanceof Y.XmlElement)||!['tableCell','tableHeader'].includes(cell.nodeName))throw new HttpError(409,'Không tìm thấy neo ô đích.');
 return cell;
}
function identity(cell:Y.XmlElement){
 const id=Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(cell,cell.length)).type;
 if(!id)throw new HttpError(409,'Không tìm thấy định danh ô đích.');
 return JSON.stringify(id);
}
function eligibleTarget(doc:Y.Doc,path:Path){
 try{
  const s=inspectExperimentalOrder(doc,path[0]);
  return s.status!=='invalid'&&s.status!=='conflict'&&!s.hidden.row.length&&!s.hidden.column.length&&!s.joined.length&&!s.visibilityConflict&&!s.mergeConflict;
 }catch{return false;}
}
// Copy content as new nodes, not old CRDT identities. Nested tables are
// allowed only with valid bounded grids and no linked chart table identity.
const supported=new Set(['paragraph','heading','text','hardBreak','bulletList','orderedList','listItem','taskList','taskItem','blockquote','codeBlock','horizontalRule','inlineImage','embeddedImage','equationInline','equationBlock','table','tableRow','tableCell','tableHeader']);
function safeSubtree(node:DocumentContent):boolean{
 if(!supported.has(node.type??'')||node.attrs?.imageLayout==='fixed')return false;
 if(node.type==='table'){
  // New nested CRDT anchors are intentional; copying a persistent chart
  // source ID would make existing chart bindings ambiguous.
  if(node.attrs?.chartTableId!=null)return false;
  try{const table=editorSchema.nodeFromJSON(node),grid=TableMap.get(table);if(grid.problems?.length||!grid.width||!grid.height||grid.width*grid.height>4096)return false;}catch{return false;}
 }
 return (node.content??[]).every(safeSubtree);
}
function supportedSource(cell:DocumentContent){
 return !!cell.content?.length&&cell.content.every(safeSubtree)&&cell.content.some(n=>contentToText(n).trim()||JSON.stringify(n).includes('Image'));
}
function cells(content:DocumentContent){
 const result:{path:Path;node:DocumentContent;label:string}[]=[];
 for(const [t,table] of (content.content??[]).entries()){
  if(table.type!=='table')continue;
  for(const [r,row] of (table.content??[]).entries())for(const [c,node] of (row.content??[]).entries()){
   if(!cellType(node))continue;
   if(result.length>=512)throw new HttpError(409,'Bảng quá lớn để chọn vùng phục hồi an toàn; hãy tải bản đối chiếu.');
   result.push({path:[t,r,c],node,label:'Khối '+(t+1)+' · Hàng '+(r+1)+' · Ô vật lý '+(c+1)+' — '+(contentToText(node).slice(0,100)||'(trống)')});
  }
 }
 return result;
}
function receiptId(p:Params,sourcePath:Path){
 return 'recovery-cell:'+sha([p.branchId,p.recoveryId,p.itemIndex,sourcePath]);
}
async function evidence(tx:Queryable,p:Params){
 const row=(await tx.query<{resolved:boolean;items:RecoveryReviewItem[]}>('SELECT resolved,items FROM recovery_reviews WHERE id=$1 AND branch_id=$2',[p.recoveryId,p.branchId])).rows[0];
 const rich=row?.items[p.itemIndex]?.richEvidence;
 if(!row||!rich)throw new HttpError(404,'Không tìm thấy bản đối chiếu.');
 if(row.resolved)throw new HttpError(409,'Lần rà soát đã kết thúc.');
 return rich;
}
async function readState(tx:Queryable,p:Params,userId:string){
 requireWrite(await documentRole(tx,p.id,userId));
 const state=(await tx.query<{state:Uint8Array;revision:number}>('SELECT state,revision FROM branches WHERE id=$1 AND document_id=$2 FOR SHARE',[p.branchId,p.id])).rows[0];
 if(!state)throw new HttpError(404,'Không tìm thấy nhánh.');
 return state;
}
function plan(doc:Y.Doc,rich:NonNullable<RecoveryReviewItem['richEvidence']>,s:Selection){
 const live=validateContent(readContent(doc)),source=getCell(validateContent(rich.local),s.sourcePath),target=getCell(live,s.targetPath);
 if(!supportedSource(source))throw new HttpError(409,'Ô nguồn có cấu trúc chưa hỗ trợ phục hồi trực tiếp.');
 if(!eligibleTarget(doc,s.targetPath)||identity(xmlCell(doc,s.targetPath))!==s.targetId)throw new HttpError(409,'Ô đích đã đổi hoặc đang có xung đột cấu trúc.');
 const append=structuredClone(source.content!);
 // Never replace or deduplicate existing content heuristically.
 const before={type:'doc',content:structuredClone(target.content??[])} as DocumentContent;
 const after={type:'doc',content:[...before.content!,...append]} as DocumentContent;
 const candidate=structuredClone(live);getCell(candidate,s.targetPath).content=after.content;
 const content=validateContent(candidate);
 if(newBrokenReferences(live,live,content).length)throw new HttpError(409,'Nội dung tạo liên kết mất đích.');
 const digest=sha([s.expectedRevision,s.sourcePath,s.targetPath,s.targetId,before,append,after]);
 return {before,append:{type:'doc',content:append} as DocumentContent,after,content,digest};
}
function patchCell(doc:Y.Doc,s:Selection,append:DocumentContent){
 const target=xmlCell(doc,s.targetPath);
 if(identity(target)!==s.targetId)throw new Error('Target anchor changed');
 const template=createYDoc(append);
 try{
  const nodes=template.getXmlFragment('content').toArray().map(n=>{if(!(n instanceof Y.XmlElement)&&!(n instanceof Y.XmlText))throw new Error('Unsupported recovered node');return n.clone();});
  target.insert(target.length,nodes);
 }finally{template.destroy();}
}
export function registerRecoveryCellCopy(app:FastifyInstance,db:Database,collaboration:Collaboration){
 const enabled=()=>{if(!collaboration.experimentalTableOrderEnabled)throw new HttpError(404,'Tính năng phục hồi thử nghiệm chưa bật.');};
 app.get(route,async(request,reply)=>{
  enabled();const user=await currentUser(db,request),p=params.parse(request.params);
  reply.header('Cache-Control','no-store');
  return db.transaction(async tx=>{
   const state=await readState(tx,p,user.id),rich=await evidence(tx,p);
   await assertApprovalUnlocked(tx,p.branchId);
   const doc=new Y.Doc();try{
    Y.applyUpdate(doc,binary(state.state));
    const merged=new Set(cells(validateContent(rich.merged)).map(c=>sha(c.node.content??[])));
    const receipts=(await tx.query<{id:string}>("SELECT id FROM sync_audit WHERE branch_id=$1 AND event_type='recovery.cell-copy' AND payload->>'recoveryId'=$2 AND payload->>'itemIndex'=$3",[p.branchId,p.recoveryId,String(p.itemIndex)])).rows;
    const used=new Set(receipts.map(r=>r.id));
    const sources=cells(validateContent(rich.local)).filter(c=>supportedSource(c.node)&&!used.has(receiptId(p,c.path))).map(c=>({path:c.path,label:c.label,possiblyMissing:!merged.has(sha(c.node.content??[]))}));
    const eligibility=new Map<number,boolean>();
    const targets=cells(validateContent(readContent(doc))).filter(c=>{
     const t=c.path[0];if(!eligibility.has(t))eligibility.set(t,eligibleTarget(doc,c.path));
     return eligibility.get(t);
    }).map(c=>({path:c.path,label:c.label,id:identity(xmlCell(doc,c.path))}));
    return {revision:state.revision,sources,targets};
   }finally{doc.destroy();}
  });
 });
 app.post(route+'/preview',async(request,reply)=>{
  enabled();const user=await currentUser(db,request),p=params.parse(request.params),s=selection.parse(request.body);
  reply.header('Cache-Control','no-store');
  return db.transaction(async tx=>{
   const state=await readState(tx,p,user.id),rich=await evidence(tx,p);
   await assertApprovalUnlocked(tx,p.branchId);
   if(state.revision!==s.expectedRevision)throw new HttpError(409,'Tài liệu đã thay đổi. Hãy tải lại lựa chọn.');
   if((await tx.query('SELECT id FROM sync_audit WHERE id=$1',[receiptId(p,s.sourcePath)])).rows.length)throw new HttpError(409,'Ô nguồn đã được phục hồi.');
   const doc=new Y.Doc();try{
    Y.applyUpdate(doc,binary(state.state));
    const {before,append,after,digest,content}=plan(doc,rich,s);
    await assertDocumentAssets(tx,p.id,content);
    return {before,append,after,digest,revision:state.revision};
   }finally{doc.destroy();}
  });
 });
 app.post(route,async request=>{
  enabled();const user=await currentUser(db,request),p=params.parse(request.params);
  const body=selection.extend({digest:z.string().regex(/^[a-f0-9]{64}$/),confirm:z.literal(true)}).parse(request.body);
  const revision=await collaboration.reviewedEdit(p.id,p.branchId,user.id,body.expectedRevision,'restore',async(tx,currentRevision,state)=>{
   const rich=await evidence(tx,p),id=receiptId(p,body.sourcePath);
   if((await tx.query('SELECT id FROM sync_audit WHERE id=$1',[id])).rows.length)throw new HttpError(409,'Ô nguồn đã được phục hồi.');
   const doc=new Y.Doc();try{
    Y.applyUpdate(doc,binary(state));
    const planned=plan(doc,rich,body);
    if(planned.digest!==body.digest)throw new HttpError(409,'Bản xem trước không còn khớp.');
    await assertDocumentAssets(tx,p.id,planned.content);
    await tx.query('INSERT INTO sync_audit(id,document_id,branch_id,actor_id,event_type,payload) VALUES($1,$2,$3,$4,$5,$6)',[id,p.id,p.branchId,user.id,'recovery.cell-copy',JSON.stringify({recoveryId:p.recoveryId,itemIndex:p.itemIndex,sourcePath:body.sourcePath,targetPath:body.targetPath,targetId:body.targetId,digest:body.digest,previousRevision:currentRevision,revision:currentRevision+1})]);
    return {content:planned.content,patch:(live:Y.Doc)=>patchCell(live,body,planned.append)};
   }finally{doc.destroy();}
  });
  await collaboration.broadcastRecoveryChanged(p.id,p.branchId);
  return {ok:true,revision};
 });
}
