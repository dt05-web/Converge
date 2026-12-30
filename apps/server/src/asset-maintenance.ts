import {mkdir,readFile,writeFile,readdir,rename,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {binary,type Queryable} from './database.js';
import * as Y from 'yjs';
import {readContent,listAssetReferences,listPendingAssetReferences} from '@converge/shared';
import {AssetStorage} from './assets.js';

const rowSchema=z.object({id:z.uuid(),documentId:z.uuid(),byteSize:z.number().int().min(1).max(8*1024*1024),sha256:z.string().regex(/^[0-9a-f]{64}$/)});
const manifestSchema=z.object({format:z.literal(1),createdAt:z.iso.datetime(),assets:z.array(rowSchema)}).strict();
type Row=z.infer<typeof rowSchema>;
const hash=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
async function rows(db:Queryable):Promise<Row[]>{
  const r=await db.query('SELECT id,document_id AS "documentId",byte_size AS "byteSize",sha256 FROM document_assets ORDER BY id');
  return z.array(rowSchema).parse(r.rows);
}
function assertSeparate(a:string,b:string){
  const left=resolve(a).toLowerCase(),right=resolve(b).toLowerCase();
  if(left===right||left.startsWith(right+requireSeparator())||right.startsWith(left+requireSeparator()))throw new Error('Backup and store must be separate directories.');
}
function requireSeparator(){return process.platform==='win32'?'\\':'/';}
async function readChecked(path:string,row:Row){
  const info=await lstat(path);
  if(!info.isFile()||info.size!==row.byteSize)throw new Error('Invalid backup asset '+row.id);
  const bytes=await readFile(path);
  if(bytes.length!==row.byteSize||hash(bytes)!==row.sha256)throw new Error('Checksum mismatch '+row.id);
  return bytes;
}
/** Check durable roots. Every registered asset is additionally retained,
 * including unreferenced uploads, for offline peers and old clients. */
export async function scanAssetReferences(db:Queryable){
  const references=new Map<string,Set<string>>();
  const collect=(documentId:string,content:ReturnType<typeof readContent>)=>{
    if(listPendingAssetReferences(content).length)throw new Error('Unexpected local-only asset in stored history');
    for(const ref of listAssetReferences(content)){
      if(ref.assetDocumentId!==documentId)throw new Error('Cross-document historical asset reference');
      const docs=references.get(ref.assetId)??new Set<string>();docs.add(documentId);references.set(ref.assetId,docs);
    }
  };
  const branches=(await db.query<{id:string;document_id:string;state:unknown;base_state:unknown}>('SELECT id,document_id,state,base_state FROM branches ORDER BY id')).rows;
  const read=(documentId:string,state:unknown)=>{
    const doc=new Y.Doc();try{Y.applyUpdate(doc,binary(state));collect(documentId,readContent(doc));}finally{doc.destroy();}
  };
  for(const branch of branches){
    read(branch.document_id,branch.state);read(branch.document_id,branch.base_state);
    const doc=new Y.Doc();
    try{
      Y.applyUpdate(doc,binary(branch.base_state));collect(branch.document_id,readContent(doc));
      // Replay historical updates in revision order, including states no longer
      // in named snapshots. Duplicate no-op revisions are harmless.
      const updates=(await db.query<{update_data:unknown}>('SELECT update_data FROM document_updates WHERE branch_id=$1 ORDER BY revision,created_at,id',[branch.id])).rows;
      for(const update of updates){Y.applyUpdate(doc,binary(update.update_data));collect(branch.document_id,readContent(doc));}
    }finally{doc.destroy();}
  }
  for(const query of [
    'SELECT b.document_id,s.state FROM document_snapshots s JOIN branches b ON b.id=s.branch_id',
    'SELECT document_id,base_state AS state FROM merge_requests',
    'SELECT b.document_id,s.base_state AS state FROM review_suggestions s JOIN branches b ON b.id=s.branch_id',
  ])for(const row of (await db.query<{document_id:string;state:unknown}>(query)).rows)read(row.document_id,row.state);
  for(const row of (await db.query<{document_id:string;proposed_content:ReturnType<typeof readContent>}>('SELECT b.document_id,s.proposed_content FROM review_suggestions s JOIN branches b ON b.id=s.branch_id')).rows)collect(row.document_id,row.proposed_content);
  // Recovery evidence is not an authenticated branch revision, but its
  // validated image references still belong to this document's backup roots.
  for(const row of (await db.query<{document_id:string;items:import('@converge/shared').RecoveryReviewItem[]}>('SELECT b.document_id,r.items FROM recovery_reviews r JOIN branches b ON b.id=r.branch_id')).rows){
    for(const item of row.items)if(item.richEvidence)for(const value of Object.values(item.richEvidence))if(value)collect(row.document_id,value);
  }
  return references;
}
async function verifyReferences(db:Queryable,assets:Row[]){
  const known=new Map(assets.map(a=>[a.id,a.documentId]));
  const references=await scanAssetReferences(db);
  for(const [id,docs] of references)if(!known.has(id)||docs.size!==1||!docs.has(known.get(id)!))throw new Error('Unregistered historical asset '+id);
  return [...references.keys()].sort();
}
/** Caller owns the exclusive store lease, with all DB writers stopped. */
export async function backupAssets(db:Queryable,store:AssetStorage,destination:string){
  assertSeparate(store.root,destination);
  const assets=await rows(db);await verifyReferences(db,assets);
  const manifest={format:1 as const,createdAt:new Date().toISOString(),assets};
  // Destination must be new. A partial backup is never published as complete.
  const partial=destination+'.partial-'+randomUUID();
  await mkdir(partial,{mode:0o700});
  for(const asset of assets)await writeFile(join(partial,asset.id+'.bin'),await store.get(asset),{flag:'wx',mode:0o600});
  await writeFile(join(partial,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx',mode:0o600});
  // Reserve destination with mkdir; completion marker written last. Never overwrite.
  await mkdir(destination,{mode:0o700});
  for(const name of await readdir(partial))await rename(join(partial,name),join(destination,name));
  await writeFile(join(destination,'COMPLETE'),hash(await readFile(join(destination,'manifest.json'))),{flag:'wx',mode:0o600});
  const {rmdir}=await import('node:fs/promises');await rmdir(partial);
  return manifest;
}
/** Restore into a new empty store paired with an independently restored DB. */
export async function restoreAssets(db:Queryable,store:AssetStorage,source:string){
  assertSeparate(store.root,source);
  if((await readdir(store.root)).some(name=>name!=='.asset-store-lease'))throw new Error('Restore target must be empty.');
  const bytes=await readFile(join(source,'manifest.json'));
  if((await readFile(join(source,'COMPLETE'),'utf8')).trim()!==hash(bytes))throw new Error('Incomplete or damaged backup.');
  const manifest=manifestSchema.parse(JSON.parse(bytes.toString('utf8')));
  const expected=await rows(db);await verifyReferences(db,expected);
  if(JSON.stringify(expected)!==JSON.stringify(manifest.assets))throw new Error('Backup does not match restored database.');
  // Verify entire archive before writing anything.
  for(const row of expected)await readChecked(join(source,row.id+'.bin'),row);
  for(const row of expected)await store.put(row.id,await readChecked(join(source,row.id+'.bin'),row));
  return expected.length;
}
/** Conservative GC: all registered assets remain roots, even unused images,
 * because an offline peer can still refer to them. Only aged unregistered files
 * can be quarantined. No metadata or physical file is deleted. */
export async function auditAssets(db:Queryable,store:AssetStorage,apply=false,now=Date.now()){
  const assets=await rows(db),known=new Set(assets.map(a=>a.id)),broken:string[]=[];
  const referenced=await verifyReferences(db,assets);
  for(const row of assets){try{await store.get(row);}catch{broken.push(row.id);}}
  const orphans=(await store.inventory()).filter(id=>!known.has(id)),quarantined:string[]=[];
  if(apply&&broken.length)throw new Error('Registered assets missing/corrupt; refusing quarantine.');
  if(apply)for(const id of orphans)if(await store.quarantine(id,now-7*24*60*60*1000))quarantined.push(id);
  return {registered:assets.length,protected:assets.map(a=>a.id),referenced,broken,orphans,quarantined};
}
export async function purgeAssetQuarantine(db:Queryable,store:AssetStorage,apply=false,now=Date.now()){
  const report=await auditAssets(db,store);
  if(report.broken.length)throw new Error('Registered assets missing/corrupt; refusing purge.');
  const files=await store.purgeQuarantine(new Set(report.protected),now-30*86400000,apply);
  return {eligible:files,deleted:apply?files:[]};
}
