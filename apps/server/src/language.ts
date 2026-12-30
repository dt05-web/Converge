import type {FastifyInstance} from 'fastify';
import type {Database} from './database.js';
import {z} from 'zod';
import {currentUser,documentRole,requireWrite,HttpError} from './security.js';
const lang=z.enum(['vi','en']);
const word=z.string().trim().min(1).max(80).transform(w=>w.normalize('NFC').toLowerCase()).pipe(z.string().regex(/^\p{L}[\p{L}\p{M}'’-]*$/u));
export function registerLanguageRoutes(app:FastifyInstance,db:Database){
 app.get('/api/language/dictionary',async request=>{
  const user=await currentUser(db,request);
  const {language}=z.object({language:lang}).parse(request.query);
  const words=(await db.query<{word:string}>('SELECT word FROM personal_dictionary WHERE user_id=$1 AND language=$2 ORDER BY word',[user.id,language])).rows.map(r=>r.word);
  return {words};
 });
 app.post('/api/language/dictionary',async request=>{
  const user=await currentUser(db,request),body=z.object({language:lang,words:z.array(word).min(1).max(100)}).strict().parse(request.body);
  const words=await db.transaction(async tx=>{
   await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[user.id]);
   const previous=(await tx.query<{word:string}>('SELECT word FROM personal_dictionary WHERE user_id=$1 AND language=$2',[user.id,body.language])).rows.map(r=>r.word);
   const next=[...new Set([...previous,...body.words])];
   if(next.length>2000)throw new HttpError(409,'Từ điển cá nhân đã đạt 2.000 mục.');
   for(const w of new Set(body.words))await tx.query('INSERT INTO personal_dictionary(user_id,language,word) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[user.id,body.language,w]);
   return next.sort();
  });return {words};
 });
 app.get('/api/documents/:id/language',async request=>{
  const user=await currentUser(db,request),{id}=z.object({id:z.uuid()}).parse(request.params);await documentRole(db,id,user.id);
  return {language:(await db.query<{language:string}>('SELECT language FROM documents WHERE id=$1',[id])).rows[0]!.language};
 });
 app.patch('/api/documents/:id/language',async request=>{
  const user=await currentUser(db,request),{id}=z.object({id:z.uuid()}).parse(request.params),{language}=z.object({language:lang}).strict().parse(request.body);
  await db.transaction(async tx=>{
   await tx.query('SELECT id FROM documents WHERE id=$1 FOR UPDATE',[id]);requireWrite(await documentRole(tx,id,user.id));
   await tx.query('UPDATE documents SET language=$1 WHERE id=$2',[language,id]);
  });return {language};
 });
}
