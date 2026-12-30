import {createHash} from 'node:crypto';
import type {Database,Queryable} from '../database.js';
export type HistoryScope={userId:string;documentId:string;branchId:string};
export type HistoryKind='conversation'|'plan'|'receipt'|'response';
export const historyId=(key:string)=>createHash('sha256').update(key).digest('hex');
const values=(scope:HistoryScope)=>[scope.userId,scope.documentId,scope.branchId];
export class AssistantHistoryStore{
 constructor(private db:Database){}
 async policy(scope:HistoryScope){const rows=(await this.db.query<{expires_at:Date|string}>('SELECT expires_at FROM assistant_private_history WHERE user_id=$1 AND document_id=$2 AND branch_id=$3 AND kind=\'policy\' AND item_id=\'consent\' AND expires_at>now()',values(scope))).rows;return{enabled:Boolean(rows.length),expiresAt:rows[0]?new Date(rows[0].expires_at).toISOString():null,retentionDays:7 as const,trainingUse:false as const};}
 async consent(scope:HistoryScope,enabled:boolean){await this.db.transaction(async tx=>{await tx.query('SELECT id FROM branches WHERE id=$1 AND document_id=$2 FOR UPDATE',[scope.branchId,scope.documentId]);if(enabled&&(await tx.query("SELECT item_id FROM assistant_private_history WHERE user_id=$1 AND document_id=$2 AND branch_id=$3 AND kind='policy' AND expires_at>now()",values(scope))).rows.length)return;await tx.query('DELETE FROM assistant_private_history WHERE user_id=$1 AND document_id=$2 AND branch_id=$3',values(scope));if(enabled)await tx.query("INSERT INTO assistant_private_history(user_id,document_id,branch_id,kind,item_id,payload,expires_at) VALUES($1,$2,$3,'policy','consent','{}',now()+interval '7 days')",values(scope));});return this.policy(scope);}
 async put(scope:HistoryScope,kind:HistoryKind,id:string,payload:unknown,tx:Queryable=this.db):Promise<boolean>{
  if(tx===this.db)return this.db.transaction(inner=>this.put(scope,kind,id,payload,inner));
  await tx.query('SELECT id FROM branches WHERE id=$1 AND document_id=$2 FOR UPDATE',[scope.branchId,scope.documentId]);
  const json=JSON.stringify(payload);if(Buffer.byteLength(json)>300_000)return false;
  // Lock the consent row in the caller's transaction. Disabling consent cannot
  // race a later content write into a scope that has just been cleared.
  const policy=(await tx.query<{expires_at:Date|string}>("SELECT expires_at FROM assistant_private_history WHERE user_id=$1 AND document_id=$2 AND branch_id=$3 AND kind='policy' AND item_id='consent' AND expires_at>now() FOR UPDATE",values(scope))).rows[0];if(!policy)return false;
  await tx.query('DELETE FROM assistant_private_history WHERE expires_at<=now()');
  await tx.query('INSERT INTO assistant_private_history(user_id,document_id,branch_id,kind,item_id,payload,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(user_id,document_id,branch_id,kind,item_id) DO UPDATE SET payload=excluded.payload,expires_at=excluded.expires_at',[...values(scope),kind,id,json,policy.expires_at]);
  await tx.query("DELETE FROM assistant_private_history WHERE user_id=$1 AND document_id=$2 AND branch_id=$3 AND kind=$4 AND item_id NOT IN (SELECT item_id FROM assistant_private_history WHERE user_id=$1 AND document_id=$2 AND branch_id=$3 AND kind=$4 ORDER BY created_at DESC,item_id DESC LIMIT 40)",[...values(scope),kind]);return true;
 }
 async get<T>(scope:HistoryScope,kind:HistoryKind,id:string):Promise<T|undefined>{if(!(await this.policy(scope)).enabled)return;return(await this.db.query<{payload:T}>('SELECT payload FROM assistant_private_history WHERE user_id=$1 AND document_id=$2 AND branch_id=$3 AND kind=$4 AND item_id=$5 AND expires_at>now()',[...values(scope),kind,id])).rows[0]?.payload;}
 async list<T>(scope:HistoryScope,kind:HistoryKind):Promise<{id:string;payload:T}[]>{if(!(await this.policy(scope)).enabled)return[];return(await this.db.query<{id:string;payload:T}>('SELECT item_id AS id,payload FROM assistant_private_history WHERE user_id=$1 AND document_id=$2 AND branch_id=$3 AND kind=$4 AND expires_at>now() ORDER BY created_at DESC,item_id DESC LIMIT 30',[...values(scope),kind])).rows;}
 async remove(scope:HistoryScope,kind:HistoryKind,id:string){await this.db.query('DELETE FROM assistant_private_history WHERE user_id=$1 AND document_id=$2 AND branch_id=$3 AND kind=$4 AND item_id=$5',[...values(scope),kind,id]);}
}
