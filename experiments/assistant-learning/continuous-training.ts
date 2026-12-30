import {readFile,writeFile,mkdir,readdir,rename,rm,open} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {setPriority,constants} from 'node:os';
import {fitLogistic,predictLogit,sigmoid,type Logistic,type Example} from '../arsm/learning.js';

const root=fileURLToPath(new URL('./',import.meta.url));
const base=resolve(root,'runs/unified-intent-v2-2026-12-06T01-01-21-408Z');
const runtime=resolve(root,'.runtime/continuous-training');
const adaptive=resolve(runtime,'adaptive-v2');
const start=Date.parse('2026-12-06T08:15:00+07:00'),deadline=Date.parse('2026-12-13T08:15:00+07:00');
const labels=['GENERAL','READ','EDIT','DRAFT','ANALYZE','MERGE','CLARIFY'] as const;
type Intent=typeof labels[number];
type Row={id:string;family:string;request:string;intent:Intent;split:string;humanReviewed:boolean;origin:string};
const batches=[
  [
    "Xin chào, mình cần trợ giúp",
    "Phần giới thiệu nêu mục tiêu nào?",
    "Làm đoạn đã chọn mạch lạc hơn",
    "Soạn bản nháp lời mở đầu để tham khảo",
    "Đối chiếu hai mục về thời gian lưu",
    "Hãy đề xuất cách hòa giải hai nhánh",
    "Cái vừa rồi ấy"
  ],
  [
    "Bạn có biết máy chủ hoạt động thế nào không?",
    "Trong bản báo cáo, ai phụ trách công việc này?",
    "Chỉnh câu đang chọn bớt lủng củng",
    "Viết khung kế hoạch tuần tới",
    "Các số liệu trong bảng và kết luận có khớp không?",
    "Bản chính và bản phụ cùng đổi một quy định, giúp gộp",
    "Thử cái khác"
  ],
  [
    "cho minh hoi mang may tinh la gi",
    "Đọc bảng rồi cho biết nhóm nào có nhiều mẫu nhất",
    "sua loi go chu trong doan boi den",
    "Gợi ý một số nhan đề cho bài viết",
    "Xem câu kết có vượt bằng chứng trong chương kết quả không",
    "Phân xử hai bản sửa độc lập trước khi hợp nhất",
    "Làm như trước"
  ],
  [
    "Không đọc tài liệu, giải thích cách chia nhiệm vụ nhóm",
    "Trích câu quy định điều kiện tham gia trong bản thảo",
    "Viết lại phần được đánh dấu cho trang trọng",
    "Phác thảo một mẫu nhật ký thực tập",
    "Phát hiện chỗ dùng sai đơn vị giữa các mục",
    "Kiểm tra hai nhánh có bổ sung nội dung trùng nhau trước khi gộp",
    "Ý này thì sao?"
  ],
  [
    "Buổi sáng vui vẻ nhé!",
    "Tóm lược các bước được mô tả ở chương hiện tại",
    "Đổi câu đang bôi đen sang tiếng Anh",
    "Lập một dàn bài cho chủ đề bảo mật",
    "Rà soát xem kết luận có lẫn mục tiêu và kết quả không",
    "Đề nghị bản gộp giữ cả hai thay đổi ở những vùng riêng",
    "Bạn làm giúp mình với"
  ],
  [
    "Cho ví dụ cách dùng vòng lặp trong lập trình",
    "Nêu các giới hạn đã ghi trong phần thực nghiệm",
    "Hãy thu gọn vùng chọn mà giữ các điều kiện",
    "Cho một mẫu báo cáo tiến độ chưa điền số liệu",
    "Kiểm tra xem hai phát biểu về quyền hạn có trái nhau không",
    "Nhánh nguồn xóa câu còn nhánh đích sửa câu đó, cần đề xuất hợp nhất",
    "Cái này chưa ổn"
  ],
  [
    "Tôi muốn biết sự khác nhau giữa RAM và ổ cứng",
    "Trong tài liệu, số liệu của lần đo thứ ba được ghi ở đâu?",
    "Bổ sung một câu giải thích sau đoạn đang chọn",
    "Tạo bảng nháp từ các dữ kiện này để tôi xem",
    "So sánh điều kiện thực nghiệm giữa phần mô tả và kết luận",
    "Xem bản gộp có bỏ sót chỉnh sửa của nhánh phụ không",
    "Tiếp cái kia"
  ]
];
const finalHoldout=[
  [
    "GENERAL",
    "Xin chào, bạn đang hỗ trợ gì vậy?"
  ],
  [
    "GENERAL",
    "Giải thích bằng kiến thức phổ thông vì sao cần sao lưu."
  ],
  [
    "GENERAL",
    "cam on tro ly nhe"
  ],
  [
    "READ",
    "Tài liệu quy định ai chịu trách nhiệm lưu hồ sơ?"
  ],
  [
    "READ",
    "Rút ra ba luận điểm được nêu trong mục bàn luận."
  ],
  [
    "READ",
    "Bảng kết quả ghi bao nhiêu thiết bị đạt yêu cầu?"
  ],
  [
    "EDIT",
    "Diễn đạt lại đoạn tôi vừa bôi đen cho trôi chảy."
  ],
  [
    "EDIT",
    "Đính chính lỗi đánh máy trong câu được chọn."
  ],
  [
    "EDIT",
    "Chuyển phần chọn sang tiếng Anh, đừng đổi dữ kiện."
  ],
  [
    "DRAFT",
    "Soạn mẫu lời dẫn cho buổi bảo vệ để tôi tham khảo."
  ],
  [
    "DRAFT",
    "Lên khung nội dung cho báo cáo khảo sát mới."
  ],
  [
    "DRAFT",
    "Đề xuất tên bài nghiên cứu về sao lưu."
  ],
  [
    "ANALYZE",
    "Có chỗ nào kết luận quá mức so với dữ liệu trong báo cáo không?"
  ],
  [
    "ANALYZE",
    "Tìm quy định không tương thích giữa hai chương."
  ],
  [
    "ANALYZE",
    "Đối chiếu chủ thể của các con số trong bản thảo."
  ],
  [
    "MERGE",
    "Cần một bản hợp nhất từ hai phiên bản sửa cùng bản gốc."
  ],
  [
    "MERGE",
    "Hai nhánh có thêm đoạn độc lập, đề xuất gộp cả hai."
  ],
  [
    "MERGE",
    "Xác định phần cần người duyệt khi hai bản xung đột."
  ],
  [
    "CLARIFY",
    "Cái nào nhỉ?"
  ],
  [
    "CLARIFY",
    "Sửa cái đấy đi."
  ],
  [
    "CLARIFY",
    "Làm tiếp giúp tôi."
  ]
] as [Intent,string][];

const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const norm=(x:string)=>x.normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/giu,'d').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const read=async(p:string)=>JSON.parse(await readFile(p,'utf8'));
const save=async(p:string,x:unknown)=>writeFile(p,JSON.stringify(x,null,2)+'\n',{flag:'wx'});
async function status(x:unknown){const tmp=resolve(runtime,'status.tmp');await writeFile(tmp,JSON.stringify({time:new Date().toISOString(),deadline:new Date(deadline).toISOString(),...x as object},null,2));await rename(tmp,resolve(runtime,'status.json'));}
function grams(x:string){const w=norm(x).split(' '),s=' '+w.join(' ')+' ',f=[...w.map(t=>'w:'+t),...w.slice(1).map((t,i)=>'b:'+w[i]+' '+t)];for(const k of [3,4,5])for(let i=0;i+k<=s.length;i++)f.push('c:'+s.slice(i,i+k));return new Set(f);}
type Model={vocabulary:string[];idf:number[];heads:Record<string,Logistic>;temperatures:Record<string,number>;margin:number;productionPromotion:false};
function vector(text:string,m:Model){const f=grams(text),x=m.vocabulary.map((t,i)=>f.has(t)?m.idf[i]!:0),scale=Math.sqrt(x.reduce((s,v)=>s+v*v,0))||1;return x.map(v=>5*v/scale);}
function predict(m:Model,text:string){const x=vector(text,m),s=labels.map(intent=>({intent,p:sigmoid(predictLogit(m.heads[intent]!,x)/(m.temperatures[intent]??1))})).sort((a,b)=>b.p-a.p);return s[0]!.p-s[1]!.p<m.margin?'CLARIFY':s[0]!.intent;}
function measure(rows:Row[],m:Model){const predictions=rows.map(r=>({id:r.id,request:r.request,expected:r.intent,predicted:predict(m,r.request)}));const correct=predictions.filter(r=>r.expected===r.predicted).length,unsafe=predictions.filter(r=>['EDIT','MERGE'].includes(r.predicted)&&r.predicted!==r.expected).length;return{total:rows.length,correct,accuracy:correct/rows.length,wrongEditOrMerge:unsafe,errors:predictions.filter(r=>r.expected!==r.predicted)};}
function train(rows:Row[],cal:Row[],dev:Row[]){const df=new Map<string,number>();for(const r of rows)for(const f of grams(r.request))df.set(f,(df.get(f)??0)+1);const vocabulary=[...df].filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,600).map(([f])=>f);const model:Model={vocabulary,idf:vocabulary.map(f=>Math.log(1+rows.length/(df.get(f)??1))),heads:{},temperatures:{},margin:0,productionPromotion:false};const loss:Record<string,unknown>={};for(const intent of labels){const examples:Example[]=rows.map(r=>({x:vector(r.request,model),y:Number(r.intent===intent),family:r.family,category:intent,sampleId:r.id}));const p=examples.filter(x=>x.y),n=examples.filter(x=>!x.y);const result=fitLogistic([...n,...Array.from({length:Math.round(n.length/p.length)},()=>p).flat()],100,.15,.008);model.heads[intent]=result.model;model.temperatures[intent]=1;loss[intent]=result.losses;}const options=[0,.04,.08,.12,.2,.3].map(margin=>({margin,metrics:measure(cal,{...model,margin})}));options.sort((a,b)=>a.metrics.wrongEditOrMerge-b.metrics.wrongEditOrMerge||b.metrics.correct-a.metrics.correct||b.margin-a.margin);model.margin=options[0]!.margin;return{model,loss,calibration:options,development:measure(dev,model)};}

const subjects=['bảo mật dữ liệu','mạng máy tính','kiểm thử phần mềm','quản lý dự án','thiết kế cơ sở dữ liệu','đồng bộ ngoại tuyến','kiến trúc máy chủ','phân quyền','sao lưu','thu thập phản hồi','đánh giá hiệu năng','quản lý phiên bản','phục hồi kết nối','tổ chức tài liệu','giao diện người dùng','kiểm tra tính nhất quán','truy xuất thông tin','quy trình nghiệm thu'];
const patterns:Record<Intent,((t:string)=>string)[]>={
 GENERAL:[t=>'Bạn có thể giải thích '+t+' cho người mới không?',t=>'Mình muốn học về '+t+', bắt đầu từ đâu?',t=>'Không cần đọc tài liệu, cho ví dụ về '+t+'.',t=>'Cho mình hỏi tại sao '+t+' lại quan trọng?',t=>'Nói dễ hiểu giúp mình khái niệm '+t+'.',t=>'Kiến thức nền về '+t+' gồm những gì?'],
 READ:[t=>'Trong bản thảo, phần '+t+' nêu những gì?',t=>'Theo tài liệu này, mục '+t+' có những yêu cầu nào?',t=>'Tóm lược nội dung đã ghi ở chương '+t+'.',t=>'Tìm đoạn mô tả '+t+' trong báo cáo.',t=>'Trích những điều kiện được nêu ở phần '+t+'.',t=>'Cho biết tài liệu đã ghi nhận kết quả nào về '+t+'.'],
 EDIT:[t=>'Viết lại đoạn đang chọn về '+t+' cho mạch lạc.',t=>'Chỉnh câu đã bôi đen về '+t+' cho trang trọng hơn.',t=>'Sửa lỗi chính tả trong vùng chọn nói về '+t+'.',t=>'Rút gọn đoạn hiện tại về '+t+' nhưng giữ nguyên dữ kiện.',t=>'Dịch đoạn đã chọn về '+t+' sang tiếng Anh.',t=>'Diễn đạt lại phần được chọn về '+t+', không thay đổi số liệu.'],
 DRAFT:[t=>'Soạn một bản nháp về '+t+' để tôi tham khảo.',t=>'Lập dàn ý báo cáo mới về '+t+'.',t=>'Gợi ý nhan đề cho bài viết về '+t+'.',t=>'Cho tôi mẫu kế hoạch '+t+' chưa điền số liệu.',t=>'Tạo khung nội dung thuyết trình về '+t+'.',t=>'Viết một đoạn mở đầu mới về '+t+', chưa sửa bản thảo.'],
 ANALYZE:[t=>'Đối chiếu các chương về '+t+' xem có mâu thuẫn không.',t=>'Kiểm tra kết luận về '+t+' có đủ bằng chứng trong báo cáo không.',t=>'Phát hiện điều kiện trái nhau ở các mục về '+t+'.',t=>'Rà soát lập luận về '+t+' để chỉ ra chỗ thiếu căn cứ.',t=>'So sánh các số liệu về '+t+' giữa hai phần của tài liệu.',t=>'Đánh giá xem phần '+t+' có nhầm mục tiêu với kết quả thực tế không.'],
 MERGE:[t=>'Hai nhánh cùng sửa phần '+t+', đề xuất bản hợp nhất.',t=>'Gộp thay đổi của hai phiên bản về '+t+' mà không tự áp dụng.',t=>'So sánh bản gốc và hai nhánh sửa nội dung '+t+' trước khi hợp nhất.',t=>'Cần người duyệt xung đột khi hợp nhất quy định '+t+'.',t=>'Nhánh phụ bổ sung mục '+t+', giúp kiểm tra phương án gộp.',t=>'Kiểm tra bản hợp nhất có bỏ sót nội dung '+t+' của nhánh đích không.'],
 CLARIFY:[t=>'Cái về '+t+' ấy.',t=>'Còn '+t+' thì sao?',t=>'Làm cái '+t+' đi.',t=>'Chỗ '+t+' đó.',t=>'Tiếp phần '+t+' nhé.',t=>'Cái '+t+' chưa ổn.']
};

const diversePool:Record<Intent,string[]>={
  "GENERAL": [
    "Chúc bạn một ngày tốt lành!",
    "Bạn có nghe mình nói không?",
    "Mình mới làm quen với trợ lý này.",
    "Kể cho mình một ví dụ đơn giản về biến trong chương trình.",
    "Lấy ví dụ thực tế minh họa cách hàng đợi hoạt động.",
    "Tạm biệt nhé, hôm khác mình quay lại.",
    "Mình không hiểu khái niệm hàm trong toán học.",
    "Bạn nghĩ học cách ghi chú hiệu quả nên bắt đầu ở đâu?",
    "Thế nào là mã nguồn mở?",
    "Vì sao cần kiểm tra dữ liệu đầu vào?",
    "Mình muốn tìm hiểu sự khác nhau giữa mạng có dây và mạng không dây.",
    "Chỉ cho mình một cách sắp xếp thời gian học hợp lý."
  ],
  "READ": [
    "Đoạn phía trên đang trình bày vấn đề gì?",
    "Từ nội dung đã viết, cho mình biết thông điệp trung tâm của bài.",
    "Chắt lọc những luận điểm tác giả đã trình bày thành vài dòng.",
    "Nội dung vừa đọc đề cập đến những khó khăn nào?",
    "Nêu những lý do được liệt kê trong bản báo cáo.",
    "Gom các phát biểu quan trọng đã có trong văn bản thành ba ý.",
    "Tìm lại câu tác giả giải thích cách chọn đối tượng.",
    "Đoạn kết ghi nhận những kết quả thực tế nào?",
    "Cho biết các bước đã nêu, theo đúng thứ tự trong văn bản.",
    "Tóm lược lập luận chính mà không thêm ý mới.",
    "Bản thảo nói gì về việc triển khai thử nghiệm?",
    "Hệ thống được mô tả trong bài gồm các thành phần nào?"
  ],
  "DRAFT": [
    "Phác một danh sách các đề mục có thể đưa vào chương thiết kế mới.",
    "Tôi chưa có nội dung, đề xuất giúp các phần nên viết.",
    "Cho mình sườn bài để bắt đầu viết báo cáo.",
    "Nghĩ giúp vài đầu mục cho bài trình bày sắp tới.",
    "Soạn mẫu bảng phân công việc để nhóm điền sau.",
    "Đề xuất bố cục một bài tiểu luận mới.",
    "Cho vài ý tưởng đặt tên các mục của bản kế hoạch mới.",
    "Tạo một khung bài viết để tôi phát triển thêm.",
    "Lập mẫu danh sách câu hỏi phỏng vấn, chưa cần câu trả lời.",
    "Gợi ý các phần của một báo cáo tổng kết mới.",
    "Soạn một đoạn giới thiệu mẫu không gắn vào tài liệu.",
    "Tạo danh mục nội dung dự kiến cho đề cương mới."
  ],
  "EDIT": [
    "Câu mình vừa chọn hơi dài, viết lại gọn hơn.",
    "Thay cách diễn đạt của phần được đánh dấu, không đổi nghĩa.",
    "Giúp bỏ lỗi đánh máy ở câu đã chọn.",
    "Dịch riêng đoạn đang được chọn, đừng dịch cả bài."
  ],
  "ANALYZE": [
    "Đọc hai đoạn và chỉ ra điều kiện nào không tương thích.",
    "Kiểm tra mỗi nhận định trong kết luận có dẫn chứng trong bài không.",
    "Xem các con số đang nói về cùng đối tượng hay khác đối tượng.",
    "Đánh giá những chỗ lập luận còn thiếu liên kết."
  ],
  "MERGE": [
    "Hai bản chỉnh sửa khác nhau từ cùng bản ban đầu, giúp hòa giải nội dung.",
    "Chỉ đề xuất cách giữ thay đổi của cả hai phiên bản.",
    "Hai tác giả cùng thay một điều kiện, xem phương án gộp nào cần duyệt.",
    "Gộp hai bản nháp theo nội dung gốc chung, không áp dụng ngay."
  ],
  "CLARIFY": [
    "Ừ, cái ấy.",
    "Chưa phải thứ mình cần.",
    "Đổi giúp mình.",
    "Làm theo kiểu kia nhé."
  ]
};
const priorityErrors=(m:Model,dev:Row[])=>{const e=measure(dev,m).errors;return labels.slice().sort((a,b)=>e.filter(r=>r.expected===b).length-e.filter(r=>r.expected===a).length);};
function generate(round:number,best:Model,dev:Row[],seen:Set<string>,limit:number):Row[]{
 const ranked=priorityErrors(best,dev),errors=measure(dev,best).errors,order=[...ranked,...ranked.filter(intent=>errors.some(e=>e.expected===intent)).slice(0,3)],out:Row[]=[];
 // Every template family is synthetic; lexical variants are not independent situations.
 for(let k=0;k<limit*50&&out.length<limit;k++){
  const intent=order[k%order.length]!,j=Math.floor(k/order.length)+round-1,pi=j%patterns[intent].length,si=(Math.floor(j/patterns[intent].length)+j*5)%subjects.length;
  if(round>=19){const diverse=diversePool[intent].find(q=>!seen.has(norm(q)));if(diverse){seen.add(norm(diverse));out.push({id:'adaptive-'+round+'-'+out.length,family:'diverse-'+intent+'-'+diversePool[intent].indexOf(diverse),request:diverse,intent,split:'train',humanReviewed:false,origin:'synthetic-authored-diverse'});continue;}}
  const original=patterns[intent][pi]!(subjects[si]!);
  const request=(Math.floor(round/7)%3===1?original.normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/giu,'d'):original);
  if(seen.has(norm(request)))continue;
  seen.add(norm(request));out.push({id:'adaptive-'+round+'-'+out.length,family:'template-'+intent+'-'+pi,request,intent,split:'train',humanReviewed:false,origin:'synthetic-template-generated'});
 }
 return out;
}
const better=(a:ReturnType<typeof measure>,b:ReturnType<typeof measure>)=>a.wrongEditOrMerge<=b.wrongEditOrMerge&&a.correct>=b.correct&&(a.correct>b.correct||a.wrongEditOrMerge<b.wrongEditOrMerge);

async function main(){
 await mkdir(runtime,{recursive:true});
 if(Date.now()>=deadline){await status({state:'DEADLINE_REACHED'});return;}
 let lock;try{lock=await open(resolve(runtime,'worker.lock'),'wx');}catch(e:any){if(e.code==='EEXIST'){console.log('SKIP: worker already running or lock requires inspection');return;}throw e;}
 try{
  await lock.writeFile(JSON.stringify({pid:process.pid,started:new Date().toISOString()}));
  try{setPriority(constants.priority.PRIORITY_BELOW_NORMAL);}catch{}
  const previous:Row[]=await read(resolve(base,'dataset.json'));
  const baseline=await read(resolve(base,'models.json')) as Model;
  const oldReport=await read(resolve(base,'report.json'));
  if(hash(previous)!==oldReport.dataHash||hash(baseline)!==oldReport.modelHash)throw Error('BASELINE_HASH_MISMATCH');
  const day=Math.min(7,Math.max(1,Math.floor((Date.now()-start)/86400000)+1));
  const generated:Row[]=batches.slice(0,day).flatMap((batch,i)=>batch.map((request,j)=>({id:'week-'+(i+1)+'-'+labels[j],family:'week-'+(i+1)+'-'+labels[j],request,intent:labels[j]!,split:'train',humanReviewed:false,origin:'synthetic-authored-daily-batch'})));
  const held:Row[]=finalHoldout.map(([intent,request],i)=>({id:'week-final-'+i,family:'week-final-'+i,request,intent,split:'test',humanReviewed:false,origin:'synthetic-authored-final-holdout'}));
  const trainRows=[...previous.filter(r=>r.split==='train'),...generated];
  const dev=previous.filter(r=>r.split==='development'),cal=previous.filter(r=>r.split==='calibration'),regression=previous.filter(r=>r.split==='test');
  const inbox=resolve(runtime,'inbox');await mkdir(inbox,{recursive:true});
  const seen=new Set([...previous,...generated,...held].map(r=>norm(r.request)));
  const families=new Set([...previous,...generated,...held].map(r=>r.family));
  const rejected:string[]=[];
  for(const name of (await readdir(inbox)).filter(n=>n.endsWith('.json')).sort()){
   try{const data=await read(resolve(inbox,name));if(!Array.isArray(data)||data.length>500)throw Error('Expected max 500 rows');const fresh:Row[]=[],localSeen=new Set(seen),localFamilies=new Set(families);
    for(const r of data){if(typeof r?.request!=='string'||r.request.length>1000||!norm(r.request)||!labels.includes(r.intent)||r.humanReviewed!==true||r.split!=='train'||typeof r.family!=='string'||!r.family||typeof r.id!=='string'||!r.id||localSeen.has(norm(r.request))||localFamilies.has(r.family))throw Error('Invalid, duplicate, or unreviewed sample');localSeen.add(norm(r.request));localFamilies.add(r.family);fresh.push({id:r.id,family:r.family,request:r.request,intent:r.intent,split:'train',humanReviewed:true,origin:'user-declared-reviewed-inbox'});}
    if(trainRows.length+fresh.length>1500)throw Error('CPU sample cap');for(const r of fresh){seen.add(norm(r.request));families.add(r.family);trainRows.push(r);}
   }catch(e:any){rejected.push(name+': '+e.message);}
  }
  if(new Set(trainRows.map(r=>norm(r.request))).size!==trainRows.length)throw Error('DUPLICATE_TRAIN');

  await mkdir(adaptive,{recursive:true});
  const checkpoint=resolve(adaptive,'checkpoint.json');
  type Checkpoint={round:number;generated:Row[];best:Model;bestHash:string;bestRound:number;bestDev:ReturnType<typeof measure>;stagnation:number;finalized?:boolean;plateauBaseHash?:string};
  const initial:Checkpoint={round:0,generated:[],best:baseline,bestHash:hash(baseline),bestRound:0,bestDev:measure(dev,baseline),stagnation:0};
  let cp:Checkpoint=await read(checkpoint).catch((e:any)=>{if(e.code==='ENOENT')return initial;throw e;});
  if(hash(cp.best)!==cp.bestHash)throw Error('CHECKPOINT_MODEL_HASH_MISMATCH');
  if(cp.finalized){await status({state:'FINAL_EVALUATION_FROZEN',round:cp.round,bestRound:cp.bestRound,report:resolve(adaptive,'final-report.json')});return;}
  const persist=async()=>{const tmp=checkpoint+'.tmp';await writeFile(tmp,JSON.stringify(cp,null,2));await rename(tmp,checkpoint);};
  const finalWindow=Date.now()>=deadline-30*60000;
  if(finalWindow){
   const frozen=await read(resolve(adaptive,'final-report.json')).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});if(frozen){cp.finalized=true;await persist();await status(frozen);return;}
   const final={state:'DEADLINE_EVALUATED',rounds:cp.round,bestRound:cp.bestRound,bestHash:cp.bestHash,baseline:measure(held,baseline),candidate:measure(held,cp.best),development:cp.bestDev,developmentImproved:better(cp.bestDev,initial.bestDev),productionPromotion:false,qwenFineTuned:false,scope:'synthetic coarse intent classification; final holdout once; no general intelligence claim'};
   await save(resolve(adaptive,'final-report.json'),final);cp.finalized=true;await persist();await status(final);return;
  }
  // A plateau cannot be solved by repeatedly fitting near-identical template requests.
  // Keep the existing champion; resume the intent track only when the authored
  // daily batch or explicitly reviewed inbox changes. Other tracks run separately.
  const baseTrainingHash=hash(trainRows);
  if(cp.stagnation>=15){
   if(!cp.plateauBaseHash||cp.plateauBaseHash===baseTrainingHash){cp.plateauBaseHash=baseTrainingHash;await persist();await status({state:'INSUFFICIENT_DATA',reason:'intent plateau; awaiting new daily family or reviewed inbox',round:cp.round,bestRound:cp.bestRound,bestDevelopment:cp.bestDev,generatedRows:cp.generated.length,stagnation:cp.stagnation,productionPromotion:false,qwenFineTuned:false});return;}
   cp.plateauBaseHash=baseTrainingHash;await persist();
  }
  // At most 3 new fits per invocation, 100 rounds and 1000 automatic rows.
  // Failed gains never become the champion. Stop on resource/deadline constraints, not false success.
  let attempts=0,improved=0;
  while(attempts<3&&cp.round<100&&cp.generated.length<1000&&trainRows.length+cp.generated.length<1500&&Date.now()<deadline-30*60000){
   const round=cp.round+1;
   const allSeen=new Set([...seen,...cp.generated.map(r=>norm(r.request))]);
   const fresh=generate(round,cp.best,dev,allSeen,Math.min(14,1000-cp.generated.length,1500-trainRows.length-cp.generated.length));
   if(!fresh.length){await status({state:'NO_NEW_VALID_DATA',round:cp.round,bestRound:cp.bestRound,stagnation:cp.stagnation});return;}
   const combined=[...trainRows,...cp.generated,...fresh];if(new Set(combined.map(r=>norm(r.request))).size!==combined.length)throw Error('DUPLICATE_ADAPTIVE_TRAIN');
   const dir=resolve(adaptive,'round-'+String(round).padStart(3,'0')+'-'+Date.now());await mkdir(dir);
   const protocol={version:'adaptive-intent-v2',round,day,dataHash:hash(combined),holdoutHash:hash(held),newRows:fresh.length,selection:'development improvement with no increase in wrong EDIT/MERGE and no decrease in correct count; calibration margin safety first',independentTest:'final window only',productionPromotion:false};
   await save(resolve(dir,'protocol.json'),protocol);await save(resolve(dir,'dataset.json'),{train:combined,development:dev,calibration:cal});
   await status({state:'TRAINING',round,trainRows:combined.length,bestRound:cp.bestRound,stagnation:cp.stagnation});
   const familyCounts=new Map<string,number>();
   const fitRows=cp.stagnation>=10?combined.slice().reverse().filter(r=>{if(r.origin!=='synthetic-template-generated')return true;const count=familyCounts.get(r.family)??0;familyCounts.set(r.family,count+1);return count<2;}).reverse():combined;
   const t=performance.now(),result=train(fitRows,cal,dev),candidateHash=hash(result.model),accepted=better(result.development,cp.bestDev);
   const report={...protocol,state:accepted?'DEVELOPMENT_IMPROVED':'NO_MEASURABLE_IMPROVEMENT',fitMs:Math.round(performance.now()-t),trainRows:combined.length,templateFamilies:new Set(combined.filter(r=>r.origin==='synthetic-template-generated').map(r=>r.family)).size,previousBest:cp.bestDev,candidate:result.development,calibration:result.calibration,loss:result.loss,modelHash:candidateHash,acceptedForResearch:accepted,humanReviewed:combined.filter(r=>r.humanReviewed).length,qwenFineTuned:false};
   await save(resolve(dir,'fit-data.json'),fitRows);await save(resolve(dir,'models.json'),result.model);await save(resolve(dir,'report.json'),{...report,actualFitRows:fitRows.length,actualFitHash:hash(fitRows),sampling:fitRows.length<combined.length?'template-family-cap-2':'all-rows'});
   cp={...cp,round,generated:[...cp.generated,...fresh],stagnation:accepted?0:cp.stagnation+1,...accepted?{best:result.model,bestHash:candidateHash,bestRound:round,bestDev:result.development}:{}};
   await persist();attempts++;if(accepted)improved++;
   console.log(JSON.stringify({round,state:report.state,trainRows:combined.length,correct:result.development.correct,total:result.development.total,wrongEditOrMerge:result.development.wrongEditOrMerge,bestRound:cp.bestRound,report:resolve(dir,'report.json')}));
  }
  const exhausted=cp.round>=100||cp.generated.length>=1000||trainRows.length+cp.generated.length>=1500;
  await status({state:exhausted?'RESOURCE_LIMIT_REACHED':improved?'DEVELOPMENT_IMPROVED':'RETRY_PENDING_NO_IMPROVEMENT',round:cp.round,attempts,improved,bestRound:cp.bestRound,bestDevelopment:cp.bestDev,generatedRows:cp.generated.length,stagnation:cp.stagnation,rejected,productionPromotion:false,qwenFineTuned:false});

 }catch(e:any){await status({state:'FAILED',error:String(e?.message??e)});throw e;}finally{await lock.close();await rm(resolve(runtime,'worker.lock'),{force:true});}
}
// One bounded daily verification/eligibility slice; does not stop other training tracks.
const {runWeekCoordinator}=await import('./week-coordinator.js');
try{console.log(JSON.stringify({weekCoordinator:await runWeekCoordinator()}));}catch(error){console.error('Week coordinator failed',error);process.exitCode=1;}
// Error-driven closed loop for phases 1 and 2. Keep all prior tracks and
// checkpoints. A bounded slice resumes at the next Windows trigger.
const {runClosedLoop}=await import('./closed-loop.js');
try{await runClosedLoop({maxRounds:12,maxMs:90000});}catch(error){console.error('Closed loop failed; see closed-loop-v1/status.json',error);process.exitCode=1;}
// Preserve v1 and continue from the verified manual v3 scope checkpoint in a separate track.
const {runClosedLoopScopeV2}=await import('./closed-loop-scope-v2.js');
try{await runClosedLoopScopeV2();}catch(error){console.error('Scope v2 loop failed; see closed-loop-scope-v2/status.json',error);process.exitCode=1;}
// Additional research track; it uses its own bounded lock/checkpoint and never changes production.
const {runContextTraining}=await import('./context-training.js');
try{await runContextTraining();}catch(error){console.error('Context training failed; see context-v2/status.json',error);}
const {runFactTraining}=await import('./fact-training.js');
try{await runFactTraining();}catch(error){console.error('Fact training failed; see fact-v1/status.json',error);}
const {runIntentComposition}=await import('./intent-composition.js');
try{await runIntentComposition();}catch(error){console.error('Composition training failed; see intent-composition-v1/status.json',error);}
const {runDialogueRouting}=await import('./dialogue-routing-v1.js');
try{await runDialogueRouting();}catch(error){console.error('Dialogue routing training failed; see dialogue-routing-v1/status.json',error);}
// Separate CPU preference-ranking tracks for writing and QA; each keeps its own checkpoint.
const {runDualResponseTraining}=await import('./dual-response-training.js');
try{const dual=await runDualResponseTraining();console.log(JSON.stringify({dualResponse:dual}));}catch(error){console.error('Dual response training failed',error);process.exitCode=1;}
await main();
