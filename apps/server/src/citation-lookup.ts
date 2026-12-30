import {randomUUID} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import {normalizeDoi,readCitationSource,type CitationKind} from '@converge/shared';
import {z} from 'zod';
import type {Database} from './database.js';
import {currentUser,HttpError} from './security.js';

export function crossrefSource(message:unknown,doi:string){
 const row=z.object({DOI:z.string(),type:z.string(),title:z.array(z.string()).min(1),author:z.array(z.object({family:z.string().optional(),given:z.string().optional(),name:z.string().optional()})).optional(),issued:z.object({'date-parts':z.array(z.array(z.number()))}).optional(),'container-title':z.array(z.string()).optional(),publisher:z.string().optional(),volume:z.string().optional(),issue:z.string().optional(),page:z.string().optional(),URL:z.string().optional()}).safeParse(message);
 if(!row.success||normalizeDoi(row.data.DOI)!==doi)throw new HttpError(502,'Crossref trả metadata không hợp lệ.');
 const r=row.data,kinds:Record<string,CitationKind>={'journal-article':'journal',book:'book','book-chapter':'book','proceedings-article':'conference',dissertation:'thesis',report:'report','posted-content':'website'};
 const clean=(s:string|undefined,max=500)=>(s??'').replace(/<[^>]*>/g,' ').replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
 const source=readCitationSource({id:randomUUID(),kind:kinds[r.type]??'website',authors:clean((r.author??[]).map(a=>a.name??[a.family,a.given].filter(Boolean).join(', ')).filter(Boolean).join('; ')),title:clean(r.title[0]),year:String(r.issued?.['date-parts'][0]?.[0]??''),container:clean(r['container-title']?.[0]),publisher:clean(r.publisher),volume:clean(r.volume),issue:clean(r.issue),pages:clean(r.page),url:clean(r.URL,2048),doi});
 if(!source)throw new HttpError(422,'Metadata thiếu tác giả hoặc nhan đề hợp lệ. Hãy nhập thủ công.');
 return source;
}
export async function lookupCrossref(raw:string,fetcher:typeof fetch=fetch){
 const doi=normalizeDoi(raw);
 if(doi.length>240||!/^10\.\d{4,9}\/[^\s\x00-\x1f\x7f]+$/.test(doi))throw new HttpError(400,'DOI không hợp lệ.');
 let response:Response;
 try{response=await fetcher('https://api.crossref.org/works/'+encodeURIComponent(doi),{redirect:'error',signal:AbortSignal.timeout(8000),headers:{Accept:'application/json','User-Agent':'Converge citation lookup/1.0'}});}
 catch{throw new HttpError(503,'Không kết nối được Crossref. Hãy thử lại hoặc nhập thủ công.');}
 if(response.status===404)throw new HttpError(404,'Không tìm thấy DOI trên Crossref.');
 if(!response.ok||!response.body)throw new HttpError(503,'Dịch vụ Crossref chưa sẵn sàng.');
 const reader=response.body.getReader();let size=0;const decoder=new TextDecoder();let json='';
 try{while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>1000000){await reader.cancel();throw Error('response too large');}json+=decoder.decode(chunk.value,{stream:true});}json+=decoder.decode();}
 catch{throw new HttpError(502,'Không đọc được metadata Crossref.');}
 let result:unknown;try{result=JSON.parse(json);}catch{throw new HttpError(502,'Crossref trả dữ liệu không hợp lệ.');}
 return crossrefSource((result as {message?:unknown})?.message,doi);
}
export function registerCitationLookup(app:FastifyInstance,db:Database){
 app.post('/api/citations/doi',{config:{rateLimit:{max:8,timeWindow:'1 minute'}}},async request=>{
  await currentUser(db,request);const body=z.object({doi:z.string().max(280)}).strict().parse(request.body);
  return {source:await lookupCrossref(body.doi),provider:'Crossref'};
 });
}
