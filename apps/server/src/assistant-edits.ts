import { randomUUID,createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import * as Y from 'yjs';
import { readContent,validateContent,patchMergeStructure,type AssistantEditPlan,type DocumentContent } from '@converge/shared';
import { inspectAssistantRange,planAssistantEdit } from '../../../packages/shared/src/assistant-edit.js';
import {patchAssistantBlocks} from '../../../packages/shared/src/assistant-text-patch.js';
import { editorSchema } from '../../../packages/shared/src/editor-schema.js';
import { verifyAssistantProposal } from './assistant/verification.js';
import { currentUser,requireWrite,documentRole,documentPermissions,HttpError } from './security.js';
import {AssistantHistoryStore} from './assistant/history-store.js';
import { binary,type Database } from './database.js';
import type { Collaboration } from './collaboration.js';

type PlanSource={getPlanRequest?:(userId:string,documentId:string,branchId:string,id:string)=>string|undefined|Promise<string|undefined>;getPlan:(userId:string,documentId:string,branchId:string,id:string)=>AssistantEditPlan|undefined|Promise<AssistantEditPlan|undefined>};
type Receipt={userId:string;documentId:string;branchId:string;revision:number;before:DocumentContent;after:DocumentContent;index:number;count:number;afterCount?:number;structural?:true;mode:'replace'|'insert';phase:'applied'|'undone';expires:number;busy:boolean};
const hash=(value:unknown)=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
export function registerAssistantEdits(app:FastifyInstance,db:Database,collaboration:Collaboration,plans:PlanSource){
 const durable=new AssistantHistoryStore(db),receipts=new Map<string,Receipt>(),root='/api/documents/:id/branches/:branchId/assistant',ids=z.object({id:z.uuid(),branchId:z.uuid()});
 const aiWrite=async(documentId:string,userId:string)=>{requireWrite(await documentRole(db,documentId,userId));if(!(await documentPermissions(db,documentId,userId)).copy)throw new HttpError(403,'Chính sách tài liệu không cho phép áp dụng hoặc đọc lịch sử AI.');};
 const snapshot=(state:Uint8Array)=>{const doc=new Y.Doc();Y.applyUpdate(doc,binary(state));return doc;};
 function scoped(receipt:Receipt|undefined,userId:string,id:string,branchId:string){if(!receipt||receipt.expires<Date.now()||receipt.userId!==userId||receipt.documentId!==id||receipt.branchId!==branchId)throw new HttpError(404,'Lần chỉnh sửa đã hết hạn hoặc không thuộc tài khoản/nhánh này.');return receipt;}
 app.post(`${root}/apply`,{config:{rateLimit:{max:15,timeWindow:'1 minute'}}},async request=>{
  const user=await currentUser(db,request),{id,branchId}=ids.parse(request.params);await aiWrite(id,user.id);
  const body=z.object({planId:z.uuid(),mode:z.enum(['replace','insert']),proposedText:z.string().min(1).max(6000).optional(),confirm:z.literal(true)}).strict().parse(request.body),plan=await plans.getPlan(user.id,id,branchId,body.planId);
  if(!plan)throw new HttpError(404,'Đề xuất đã hết hạn. Hãy phân tích lại.');
  if(plan.structure&&body.mode!=='replace')throw new HttpError(400,'Kế hoạch cấu trúc chỉ thay đúng vùng đã chọn.');
  if(plan.action==='INSERT'&&body.mode!=='insert')throw new HttpError(400,'Đề xuất viết tiếp chỉ được chèn; không thay thế vùng gốc.');
  if(body.mode==='replace'&&plan.verification==='FAIL'&&!body.proposedText)throw new HttpError(422,'Đề xuất có kiểm chứng FAIL. Hãy chỉnh lại nội dung trước khi áp dụng.');
  const text=body.proposedText??plan.proposedText,originalRequest=await plans.getPlanRequest?.(user.id,id,branchId,plan.id)??'';
  if(verifyAssistantProposal(plan.originalText,text,originalRequest,body.mode).verification==='FAIL')throw new HttpError(422,'Bản đề xuất thay đổi dữ kiện/phủ định hoặc có nguồn mới chưa được xác minh. Hãy sửa lại trước khi áp dụng.');
  // This gate is independent of the model's claimed preserved facts. Explicit
  // user edits can change facts, but must still pass their own preview/review.
  if(/[\r\u0000]/u.test(text))throw new HttpError(400,'Nội dung có ký tự điều khiển không được hỗ trợ.');
  const receiptId=randomUUID();let receipt:Receipt|undefined;
  const revision=await collaboration.reviewedEdit(id,branchId,user.id,plan.expectedRevision,'suggestion',async(_tx,_revision,state)=>{
   if(!(await documentPermissions(_tx,id,user.id)).copy)throw new HttpError(403,'Chính sách AI đã đổi.');
   const doc=snapshot(state);try{const before=readContent(doc),range=inspectAssistantRange(before,plan.selection);
    if(hash(range.block)!==plan.originalContentHash||hash(plan.originalText)!==plan.originalTextHash||plan.originalText!==plan.selection.text)throw new HttpError(409,'Vùng gốc đã thay đổi. Hãy phân tích lại.');
    for(const[relative,offset,path]of[[plan.selection.relativeFrom,range.fromOffset,range.path],[plan.selection.relativeTo,range.toOffset,range.toPath]] as const)if(relative){let absolute:Y.AbsolutePosition|null=null;try{absolute=Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(JSON.parse(relative)),doc);}catch{}let node:unknown=doc.getXmlFragment('content');for(const index of path)node=node instanceof Y.XmlElement||node instanceof Y.XmlFragment?node.get(index):null;if(!(node instanceof Y.XmlElement)||absolute?.type!==node.get(0)||absolute.index!==offset)throw new HttpError(409,'Anchor không còn khớp vùng gốc.');}
    let change;try{change=planAssistantEdit(before,plan.selection,text,body.mode,originalRequest);}catch(error){throw new HttpError(422,error instanceof Error?error.message:'Không bảo toàn được vùng chỉnh sửa.');}
    if(change.structural){if(!plan.structure)throw new HttpError(422,'Đổi cấu trúc cần phân tích lại bản nháp.');if((await _tx.query('SELECT id FROM review_comments WHERE branch_id=$1 AND anchor IS NOT NULL LIMIT 1',[branchId])).rows.length||(await _tx.query('SELECT id FROM review_suggestions WHERE branch_id=$1 LIMIT 1',[branchId])).rows.length)throw new HttpError(409,'Có bình luận/đề xuất có anchor; chỉ dùng bản xem trước cho đổi cấu trúc.');}
    receipt={userId:user.id,documentId:id,branchId,revision:_revision+1,before:change.before,after:change.after,index:change.blockIndex,count:change.count??1,...change.structural?{structural:true,afterCount:change.afterCount}:{},mode:body.mode,phase:'applied',expires:Date.now()+30*60_000,busy:false};
    await durable.put({userId:user.id,documentId:id,branchId},'receipt',receiptId,receipt,_tx);
    return{content:validateContent(change.content),patch:change.patch};
   }finally{doc.destroy();}
  },Boolean(plan.structure));
  receipt!.revision=revision;for(const[key,value]of receipts)if(value.expires<Date.now())receipts.delete(key);while(receipts.size>=100)receipts.delete(receipts.keys().next().value!);receipts.set(receiptId,receipt!);return{revision,receiptId,canUndo:true,canRedo:false,note:'Đã áp dụng delta Yjs sau kiểm tra quyền và revision; hoàn tác AI có kiểm tra phiên bản riêng.'};
 });
 app.post(`${root}/history`,{config:{rateLimit:{max:20,timeWindow:'1 minute'}}},async request=>{
  const user=await currentUser(db,request),{id,branchId}=ids.parse(request.params);await aiWrite(id,user.id);const body=z.object({receiptId:z.uuid(),action:z.enum(['undo','redo']),confirm:z.literal(true)}).strict().parse(request.body),receipt=scoped(receipts.get(body.receiptId)??await durable.get<Receipt>({userId:user.id,documentId:id,branchId},'receipt',body.receiptId),user.id,id,branchId);
  if(receipt.busy||receipt.phase!==(body.action==='undo'?'applied':'undone'))throw new HttpError(409,'Lịch sử AI đã đổi.');receipt.busy=true;
  try{const revision=await collaboration.reviewedEdit(id,branchId,user.id,receipt.revision,'suggestion',async(_tx,_revision,state)=>{
   if(!(await documentPermissions(_tx,id,user.id)).copy)throw new HttpError(403,'Chính sách AI đã đổi.');
   await durable.put({userId:user.id,documentId:id,branchId},'receipt',body.receiptId,{...receipt,revision:_revision+1,phase:body.action==='undo'?'undone':'applied',busy:false},_tx);
   const doc=snapshot(state);try{const content=readContent(doc),nodes=content.content??[],undo=body.action==='undo';
    if(receipt.structural){
     if((await _tx.query('SELECT id FROM review_comments WHERE branch_id=$1 AND anchor IS NOT NULL LIMIT 1',[branchId])).rows.length||(await _tx.query('SELECT id FROM review_suggestions WHERE branch_id=$1 LIMIT 1',[branchId])).rows.length)throw new HttpError(409,'Có anchor mới; không tự phục hồi cấu trúc.');
     const expected=(undo?receipt.after:receipt.before).content!,next=(undo?receipt.before:receipt.after).content!;for(let i=0;i<expected.length;i++)if(hash(editorSchema.nodeFromJSON(nodes[receipt.index+i]!).toJSON())!==hash(editorSchema.nodeFromJSON(expected[i]!).toJSON()))throw new HttpError(409,'Vùng đã thay đổi.');
     const entries=nodes.flatMap((node,i)=>i===receipt.index?next.map(node=>({node} as {node:DocumentContent;targetIndex?:number})):i>receipt.index&&i<receipt.index+expected.length?[]:[{node,targetIndex:i}]);return{content:validateContent({...content,content:entries.map(entry=>entry.node)}),patch:(live:Y.Doc)=>patchMergeStructure(live,entries)};
    }
    if(receipt.mode==='replace'){const expected=undo?receipt.after:receipt.before,next=undo?receipt.before:receipt.after,expectedNodes=receipt.count>1?expected.content!:[expected],nextNodes=receipt.count>1?next.content!:[next];for(let i=0;i<receipt.count;i++)if(hash(editorSchema.nodeFromJSON(nodes[receipt.index+i]!).toJSON())!==hash(editorSchema.nodeFromJSON(expectedNodes[i]!).toJSON()))throw new HttpError(409,'Vùng đã được sửa; không tự ghi đè khi hoàn tác.');const result={...content,content:nodes.map((node,i)=>i>=receipt.index&&i<receipt.index+receipt.count?nextNodes[i-receipt.index]!:node)};return{content:validateContent(result),patch:(live:Y.Doc)=>patchAssistantBlocks(live,nextNodes.map((node,i)=>[receipt.index+i,node]))};}
    const index=receipt.index+1;if(undo&&hash(nodes[index])!==hash(receipt.after))throw new HttpError(409,'Đoạn chèn đã đổi.');const entries=nodes.flatMap((node,i)=>undo&&i===index?[]:[{node,targetIndex:i}]);if(!undo)entries.splice(index,0,{node:receipt.after} as typeof entries[number]);return{content:validateContent({...content,content:entries.map(entry=>entry.node)}),patch:(live:Y.Doc)=>patchMergeStructure(live,entries)};
   }finally{doc.destroy();}
  },Boolean(receipt.structural));receipt.revision=revision;receipt.phase=body.action==='undo'?'undone':'applied';return{revision,receiptId:body.receiptId,canUndo:receipt.phase==='applied',canRedo:receipt.phase==='undone'};
  }finally{receipt.busy=false;}
 });
 app.get(root+'/receipts',async request=>{const user=await currentUser(db,request),{id,branchId}=ids.parse(request.params);await aiWrite(id,user.id);const rows=await durable.list<Receipt>({userId:user.id,documentId:id,branchId},'receipt'),revision=(await db.query<{revision:number}>('SELECT revision FROM branches WHERE id=$1 AND document_id=$2',[branchId,id])).rows[0]?.revision;return{receipts:rows.filter(row=>row.payload.revision===revision&&row.payload.expires>Date.now()).map(row=>({receiptId:row.id,canUndo:row.payload.phase==='applied',canRedo:row.payload.phase==='undone'}))};});
 app.addHook('onClose',async()=>receipts.clear());
}
