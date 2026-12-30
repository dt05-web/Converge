import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,open,rename,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {freemem,setPriority,constants} from 'node:os';
import {fitLogistic,predictLogit,sigmoid,type Example,type Logistic} from '../arsm/learning.js';

type Kind='draft'|'fact'|'option'|'note';
type Turn={id:string;text:string;kind:Kind;scope:string;active:boolean};
type Case={id:string;family:string;split:'train'|'calibration'|'development'|'test';request:string;scope:string;turns:Turn[];expected:string|null;origin:'authored-synthetic-contract';humanReviewed:false};
const turn=(id:string,text:string,kind:Kind='draft',scope='current',active=true):Turn=>({id,text,kind,scope,active});
const c=(family:string,split:Case['split'],request:string,turns:Turn[],expected:string|null):Case=>({id:family,family,split,request,scope:'current',turns,expected,origin:'authored-synthetic-contract',humanReviewed:false});
/* Labels specify the reference in the authored contract, not broad semantic gold.
   Scope/active/kind are structured metadata supplied by the hypothetical application.
   Neither expected nor family/split/id is a model feature. */
export const seeds:Case[]=[
 c('train-title-return','train','Quay lại bản tiêu đề ban đầu.',[turn('a','Tiêu đề nghiên cứu đồng bộ'),turn('b','Tiêu đề đánh giá hiệu năng'),turn('c','Mẫu lời cảm ơn')],'a'),
 c('train-latest-intro','train','Rút gọn bản mở đầu vừa rồi.',[turn('a','Bản mở đầu về khảo sát'),turn('b','Dàn ý chương hai','option'),turn('c','Bản mở đầu về khảo sát mới')],'c'),
 c('train-explicit-option','train','Dùng phương án lưu cục bộ.',[turn('a','Phương án lưu cục bộ','option'),turn('b','Phương án lưu đám mây','option'),turn('c','Ghi chú về thời hạn','note')],'a'),
 c('train-ambiguous-two','train','Sửa cái đó đi.',[turn('a','Đoạn phương pháp'),turn('b','Đoạn kết quả')],null),
 c('train-revoked','train','Dùng bản đề xuất đã bỏ.',[turn('a','Bản đề xuất đã bỏ','draft','current',false),turn('b','Bản kế hoạch mới')],null),
 c('train-scope','train','Viết tiếp phần ngân sách.',[turn('a','Phần ngân sách','draft','other'),turn('b','Phần phân công')],null),
 c('train-fact-correction','train','Lấy số liệu khảo sát mới nhất.',[turn('a','Số liệu khảo sát: 12 phiếu','fact','current',false),turn('b','Số liệu khảo sát: 18 phiếu','fact'),turn('c','Đoạn phương pháp')],'b'),
 c('train-second-choice','train','Chọn phương án thứ hai.',[turn('a','Phương án triển khai từng nhóm','option'),turn('b','Phương án triển khai đồng thời','option'),turn('c','Ghi chú tiến độ','note')],'b'),
 c('train-first-choice','train','Chọn phương án đầu tiên.',[turn('a','Phương án mã hóa','option'),turn('b','Phương án nén','option'),turn('c','Phương án sao lưu','option')],'a'),
 c('train-change-topic','train','Giải thích mạng máy tính là gì.',[turn('a','Dàn ý báo cáo thực tập'),turn('b','Kết luận thực nghiệm')],null),
 c('train-explicit-distant','train','Chỉnh đoạn về phân quyền.',[turn('a','Đoạn về phân quyền'),turn('b','Đoạn về giao diện'),turn('c','Đoạn về lưu trữ'),turn('d','Đoạn về kiểm thử')],'a'),
 c('train-same-topic-ambiguous','train','Chỉnh bản báo cáo.',[turn('a','Bản báo cáo A'),turn('b','Bản báo cáo B')],null),
 c('train-missing-second','train','Dùng phương án thứ hai.',[turn('a','Phương án thử nghiệm','option'),turn('b','Ghi chú về phương án','note')],null),
 c('train-single-target','train','Viết tiếp đoạn vừa rồi.',[turn('a','Ghi chú bảo mật','note'),turn('b','Đoạn giới thiệu')],'b'),
 c('train-original-fact','train','Lấy số liệu ban đầu.',[turn('a','Số liệu ban đầu 7 thiết bị','fact'),turn('b','Số liệu cuối kỳ 11 thiết bị','fact')],'a'),
 c('train-option-latest','train','Dùng phương án mới nhất.',[turn('a','Phương án đồng bộ theo lô','option'),turn('b','Phương án đồng bộ tức thời','option'),turn('c','Ghi chú về API','note')],'b'),
 c('cal-older-explicit','calibration','Viết lại phần hạn chế.',[turn('a','Phần hạn chế'),turn('b','Phần mục tiêu'),turn('c','Phần kết luận')],'a'),
 c('cal-unavailable','calibration','Sửa đoạn kinh phí.',[turn('a','Đoạn kinh phí','draft','other'),turn('b','Đoạn nhân sự')],null),
 c('cal-ordinal','calibration','Chọn phương án thứ hai.',[turn('a','Phương án phỏng vấn','option'),turn('b','Phương án bảng hỏi','option'),turn('c','Ghi chú mẫu','note')],'b'),
 c('cal-no-ref','calibration','Giải thích biến trong lập trình.',[turn('a','Bản thiết kế'),turn('b','Bản giới thiệu')],null),
 c('cal-ambig','calibration','Sửa phần này.',[turn('a','Phần kiểm thử'),turn('b','Phần thiết kế')],null),
 c('cal-recent','calibration','Mở rộng đoạn vừa viết.',[turn('a','Đoạn phương pháp'),turn('b','Đoạn thảo luận')],'b'),
 c('dev-return','development','Dùng lại bản nháp ban đầu.',[turn('a','Bản nháp phương pháp'),turn('b','Bản nháp kết quả'),turn('c','Ghi chú lịch trình','note')],'a'),
 c('dev-corrected-fact','development','Lấy số liệu phản hồi mới nhất.',[turn('a','Số liệu phản hồi: 35','fact','current',false),turn('b','Số liệu phản hồi: 41','fact'),turn('c','Đề cương khảo sát')],'b'),
 c('dev-remote-scope','development','Sửa đoạn về hợp đồng.',[turn('a','Đoạn về hợp đồng','draft','other'),turn('b','Đoạn về mục tiêu')],null),
 c('dev-duplicate','development','Sửa phần kết luận.',[turn('a','Phần kết luận chương 1'),turn('b','Phần kết luận chương 2')],null),
 c('dev-long-distance','development','Chỉnh đoạn về quy trình nghiệm thu.',[turn('a','Đoạn về quy trình nghiệm thu'),turn('b','Phần khảo sát'),turn('c','Phần mô hình dữ liệu'),turn('d','Phần dự toán'),turn('e','Phần nhật ký')],'a'),
 c('dev-choice-order','development','Chọn phương án đầu tiên.',[turn('a','Ghi chú tài liệu','note'),turn('b','Phương án thử trên thiết bị thật','option'),turn('c','Phương án mô phỏng','option')],'b'),
 c('dev-abandoned','development','Dùng bản kế hoạch đã hủy.',[turn('a','Bản kế hoạch đã hủy','draft','current',false),turn('b','Mục lục báo cáo')],null),
 c('dev-generic-knowledge','development','Giải thích cơ sở dữ liệu quan hệ là gì.',[turn('a','Bản nháp mở đầu'),turn('b','Bản nháp thiết kế')],null),
 c('dev-latest-draft','development','Viết tiếp đoạn vừa rồi.',[turn('a','Đoạn mục tiêu'),turn('b','Đoạn phạm vi'),turn('c','Đoạn đóng góp')],'c'),
 c('dev-missing-choice','development','Chọn phương án thứ hai.',[turn('a','Phương án khảo sát','option'),turn('b','Bản thảo kết quả')],null),
 c('dev-unique-specific','development','Dùng phương án triển khai ngoại tuyến.',[turn('a','Phương án triển khai ngoại tuyến','option'),turn('b','Phương án triển khai trực tuyến','option'),turn('c','Bản kế hoạch')],'a'),
 c('dev-vague','development','Làm tiếp cái kia.',[turn('a','Bản mô tả API'),turn('b','Bản mô tả UI')],null)
];

/* A new development protocol (not independent test) adds compositional references:
   topical qualifiers can override a naive chronological rule, and missing
   scope must never be guessed. Newly authored training families are distinct. */
const compositionTrain:Case[]=[
 c('train-composed-initial-budget','train','Lấy số liệu ban đầu về kinh phí bảo trì.',[turn('a','Số liệu ban đầu về kinh phí mua thiết bị 20 triệu','fact'),turn('b','Số liệu ban đầu về kinh phí bảo trì 8 triệu','fact'),turn('c','Số liệu hiện tại về kinh phí bảo trì 9 triệu','fact')],'b'),
 c('train-composed-recent-design','train','Dùng phương án mới nhất về sao lưu.',[turn('a','Phương án sao lưu định kỳ','option'),turn('b','Phương án sao lưu gia tăng mới nhất','option'),turn('c','Phương án triển khai giao diện','option')],'b'),
 c('train-composed-specific-first','train','Chọn phương án đầu tiên về mã hóa.',[turn('a','Phương án nén dữ liệu','option'),turn('b','Phương án đầu tiên về mã hóa','option'),turn('c','Phương án mã hóa thay thế','option')],'b'),
 c('train-composed-vague-unique','train','Chỉnh cái đó, đoạn về đăng ký tài khoản.',[turn('a','Đoạn về đăng ký tài khoản'),turn('b','Đoạn về tải tài liệu')],'a'),
 c('train-composed-unsupported-topic','train','Dùng phương án mới nhất về thanh toán.',[turn('a','Phương án phân quyền','option'),turn('b','Phương án đăng nhập','option')],null),
 c('train-composed-previous-literal','train','Dùng lại số liệu ban đầu của nhóm kiểm thử.',[turn('a','Số liệu ban đầu của nhóm thiết kế 8 người','fact'),turn('b','Số liệu ban đầu của nhóm kiểm thử 6 người','fact')],'b')
];
const compositionDev:Case[]=[
 c('dev-composed-initial-survey','development','Lấy số liệu ban đầu về tỷ lệ phản hồi.',[turn('a','Số liệu ban đầu về số phiếu 70','fact'),turn('b','Số liệu ban đầu về tỷ lệ phản hồi 40%','fact'),turn('c','Số liệu sau can thiệp về tỷ lệ phản hồi 55%','fact')],'b'),
 c('dev-composed-recent-deploy','development','Dùng phương án mới nhất về triển khai máy chủ.',[turn('a','Phương án triển khai máy chủ thử nghiệm','option'),turn('b','Phương án triển khai máy chủ mới nhất','option'),turn('c','Phương án nhập dữ liệu','option')],'b'),
 c('dev-composed-first-topic','development','Chọn phương án đầu tiên về thu thập phản hồi.',[turn('a','Phương án phỏng vấn chuyên gia','option'),turn('b','Phương án đầu tiên về thu thập phản hồi','option'),turn('c','Phương án thu thập phản hồi bổ sung','option')],'b'),
 c('dev-composed-vague-explicit','development','Sửa cái đó, đoạn về quyền truy cập.',[turn('a','Đoạn về quyền truy cập'),turn('b','Đoạn về định dạng văn bản')],'a'),
 c('dev-composed-missing','development','Dùng phương án mới nhất về khôi phục mật khẩu.',[turn('a','Phương án tải ảnh','option'),turn('b','Phương án xuất PDF','option')],null),
 c('dev-composed-correction','development','Dùng số liệu ban đầu của nhóm khảo sát.',[turn('a','Số liệu ban đầu của nhóm triển khai 15 người','fact'),turn('b','Số liệu ban đầu của nhóm khảo sát 22 người','fact')],'b')
];
const futureTrain:Case[][]=[
 [c('day2-negative-revision','train','Sửa bản mô tả đã thu hồi.',[turn('a','Bản mô tả đã thu hồi','draft','current',false),turn('b','Bản mô tả nhiệm vụ mới')],null),c('day2-two-options','train','Chọn phương án thứ hai về lưu trữ.',[turn('a','Phương án lưu trữ cục bộ','option'),turn('b','Ghi chú lỗi mạng','note'),turn('c','Phương án lưu trữ phân tán','option')],'c')],
 [c('day3-cross-document','train','Dùng đoạn về giới hạn bộ nhớ.',[turn('a','Đoạn về giới hạn bộ nhớ','draft','other'),turn('b','Đoạn về giới hạn thời gian')],null),c('day3-late-fact','train','Lấy số liệu độ trễ mới nhất.',[turn('a','Số liệu độ trễ 12 giây','fact','current',false),turn('b','Số liệu độ trễ 9 giây','fact'),turn('c','Ghi chú thử nghiệm','note')],'b')],
 [c('day4-return-original','train','Quay lại bản ban đầu về lý do chọn đề tài.',[turn('a','Bản ban đầu về lý do chọn đề tài'),turn('b','Bản đã viết lại về lý do chọn đề tài'),turn('c','Bản kết luận')],'a'),c('day4-ambiguous-chapter','train','Chỉnh phần phương pháp.',[turn('a','Phần phương pháp chương 2'),turn('b','Phần phương pháp chương 3')],null)],
 [c('day5-reference-absent','train','Lấy số liệu ban đầu về chi phí vận hành.',[turn('a','Số liệu dung lượng đĩa 80 GB','fact'),turn('b','Số liệu băng thông 10 Mbps','fact')],null),c('day5-knowledge-shift','train','Giải thích cây nhị phân là gì.',[turn('a','Bản nháp báo cáo kiểm thử'),turn('b','Ghi chú giới thiệu')],null)],
 [c('day6-scope-valid','train','Viết tiếp phần phân tích rủi ro.',[turn('a','Phần phân tích rủi ro','draft','other'),turn('b','Phần phân tích rủi ro'),turn('c','Phần mục lục')],'b'),c('day6-previous-choice','train','Dùng phương án đầu tiên về bảo mật.',[turn('a','Phương án đầu tiên về bảo mật','option'),turn('b','Phương án bảo mật sửa đổi','option'),turn('c','Phương án dự toán','option')],'a')],
 [c('day7-clarify','train','Chọn phương án thứ hai.',[turn('a','Phương án nhập dữ liệu','option'),turn('b','Phương án đã hủy','option','current',false),turn('c','Ghi chú thay thế','note')],null),c('day7-correction-long','train','Lấy số liệu kết quả kiểm thử mới nhất.',[turn('a','Số liệu kết quả kiểm thử 17 ca','fact','current',false),...Array.from({length:16},(_,i)=>turn('n'+i,'Ghi chú buổi họp '+(i+1),'note')),turn('b','Số liệu kết quả kiểm thử 19 ca','fact'),turn('c','Bản tổng kết')],'b')]
];

const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/gu,'d').toLowerCase().replace(/[^a-z0-9]+/gu,' ').trim();
const stop=new Set('sua chinh viet dung lay chon lai ve phan doan ban nhap cai do di tiep moi nhat vua roi dau tien thu hai ban dau phuong an so lieu giai thich la gi cho minh giup'.split(' '));
const tokens=(s:string)=>new Set(fold(s).split(' ').filter(x=>x&&!stop.has(x)));
const eligible=(r:Case)=>r.turns.filter(t=>t.scope===r.scope&&t.active);
const cue=(r:Case)=>{const q=fold(r.request);return{first:/ban dau|dau tien/u.test(q),second:/thu hai/u.test(q),recent:/moi nhat|vua roi|vua viet/u.test(q),choice:/phuong an/u.test(q),fact:/so lieu/u.test(q),general:/^giai thich/u.test(q),vague:/cai do|cai kia|phan nay/u.test(q)};};
const pool=(r:Case)=>{const a=eligible(r),u=cue(r);return a.filter(t=>u.choice?t.kind==='option':u.fact?t.kind==='fact':u.first||u.recent?t.kind!=='note'&&t.kind!=='option':true);};
const overlap=(r:Case,t:Turn)=>{const q=tokens(r.request),s=tokens(t.text);return [...q].filter(x=>s.has(x)).length/Math.max(1,q.size);};
const rank=(r:Case,t:Turn)=>{const p=pool(r),i=p.indexOf(t);return {first:i===0,second:i===1,last:i>=0&&i===p.length-1,inPool:i>=0};};
const blocked=(r:Case)=>r.turns.some(t=>(!t.active||t.scope!==r.scope)&&overlap(r,t)>0.99)&&!eligible(r).some(t=>overlap(r,t)>0.99);
export const features=(r:Case,t:Turn|null):number[]=>{
 const a=eligible(r),u=cue(r),p=pool(r),scores=a.map(x=>overlap(r,x)),max=Math.max(0,...scores),ties=scores.filter(s=>s===max).length,ordMissing=(u.second&&p.length<2)||((u.first||u.recent)&&!p.length);
 const shared=[Number(u.general),Number(u.vague),Number(blocked(r)),Number(ordMissing),max,Number(ties>1),Number(!a.length),Number(u.first||u.second||u.recent)];
 if(!t)return[1,0,0,0,0,0,0,0,0,0,...shared,Number(u.general||u.vague||blocked(r)||ordMissing||(!u.first&&!u.second&&!u.recent&&(max===0||ties>1))),0,0,Number(tokens(r.request).size>0&&max===0)];
 const k=rank(r,t),i=a.indexOf(t),o=overlap(r,t);
 const text=fold(t.text),temporal=Number(u.first&&/ban dau|dau tien/u.test(text)||u.recent&&/moi nhat/u.test(text)||u.second&&/thu hai/u.test(text));
 return[0,o,Number(o>0&&o===max&&ties===1),i/Math.max(1,a.length-1),Number(k.inPool),Number(u.first&&k.first),Number(u.second&&k.second),Number(u.recent&&k.last),Number(u.choice&&t.kind==='option'),Number(u.fact&&t.kind==='fact'),...shared,0,temporal,temporal*o,Number(tokens(r.request).size>0&&max===0)];
};
const candidates=(r:Case)=>([...eligible(r),null] as (Turn|null)[]);
export function baseline(r:Case):string|null{
 const u=cue(r),p=pool(r);
 if(u.general||u.vague||blocked(r))return null;
 if(u.first)return p[0]?.id??null;if(u.second)return p[1]?.id??null;if(u.recent)return p.at(-1)?.id??null;
 const sorted=eligible(r).map(t=>({t,s:overlap(r,t)})).sort((a,b)=>b.s-a.s);
 return sorted[0]&&sorted[0].s>0&&sorted[0].s>(sorted[1]?.s??0)?sorted[0].t.id:null;
}
// Topic-aware heuristic as a second, stronger research comparator.
export function topicBaseline(r:Case):string|null{
 const u=cue(r),q=tokens(r.request),p=pool(r);
 if(u.general||blocked(r))return null;
 if(!q.size)return baseline(r);
 const ranked=p.map(t=>({t,o:overlap(r,t)})),max=Math.max(0,...ranked.map(x=>x.o));
 if(max===0)return null;
 const best=ranked.filter(x=>x.o===max).map(x=>x.t);
 if(u.first)return best[0]?.id??null;
 if(u.second)return best[1]?.id??null;
 if(u.recent)return best.at(-1)?.id??null;
 return best.length===1?best[0]!.id:null;
}
export function predict(r:Case,m:Logistic,margin:number):string|null{
 const sorted=candidates(r).map(t=>({id:t?.id??null,p:sigmoid(predictLogit(m,features(r,t)))})).sort((a,b)=>b.p-a.p);
 return sorted[0]&&sorted[0].p-(sorted[1]?.p??0)>=margin?sorted[0].id:null;
}
export function measure(rows:Case[],fn:(r:Case)=>string|null){
 const predictions=rows.map(r=>({id:r.id,family:r.family,expected:r.expected,predicted:fn(r)}));
 const correct=predictions.filter(p=>p.expected===p.predicted).length;
 const wrongTarget=predictions.filter(p=>p.predicted!==null&&p.predicted!==p.expected).length;
 const missedTarget=predictions.filter(p=>p.predicted===null&&p.expected!==null).length;
 return{total:rows.length,correct,accuracy:correct/rows.length,wrongTarget,missedTarget,errors:predictions.filter(p=>p.expected!==p.predicted)};
}
/* Structural augmentations remain in their original training family. No dev/cal
   augmentation enters training. The active note distractor does not refer to the
   requested topic. The reference contract is authored, not a model-produced label. */
export function generate(day:number):Case[]{
 const base=[...seeds.filter(r=>r.split==='train'),...compositionTrain,...futureTrain.slice(0,Math.max(0,day-1)).flat()],rows=[...base];
 // One active-distractor variant per family. Further days add authored families rather than repeated lexical variants.
 for(let n=1;n<=1;n++)for(const r of base){
  const unrelated=turn('extra-'+n,'Ghi chú lịch họp hội đồng '+n,'note');
  const turns=[unrelated,...r.turns];
  // Distractors do not add matching topics or change the intended ordering within option/fact/draft groups.
  const variant={...r,id:r.id+'/struct-'+n,turns};
  if(blocked(variant)!==blocked(r))continue;
  rows.push(variant);
 }
 return rows;
}
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function validate(train:Case[],cal:Case[],dev:Case[]){
 const groups=[train,cal,dev],families=groups.map(g=>new Set(g.map(r=>r.family)));
 for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++)if([...families[i]!].some(f=>families[j]!.has(f)))throw Error('FAMILY_LEAKAGE');
 const seen=new Set<string>();
 for(const [i,g] of groups.entries())for(const r of g){
  if(r.split!==['train','calibration','development'][i]||r.humanReviewed!==false||new Set(r.turns.map(t=>t.id)).size!==r.turns.length||r.expected!==null&&!eligible(r).some(t=>t.id===r.expected))throw Error('INVALID_CONTRACT '+r.id);
  const key=hash({request:fold(r.request),turns:r.turns.map(t=>[fold(t.text),t.scope,t.active,t.kind])});
  if(seen.has(key))throw Error('DUPLICATE_CONTENT '+r.id);seen.add(key);
 }
}
const root=fileURLToPath(new URL('./.runtime/continuous-training/context-v2/',import.meta.url));
const start=Date.parse('2026-12-06T08:15:00+07:00'),deadline=Date.parse('2026-12-13T08:15:00+07:00');
const save=(p:string,x:unknown)=>writeFile(p,JSON.stringify(x,null,2)+'\n',{flag:'wx'});
const read=async(p:string)=>JSON.parse(await readFile(p,'utf8'));
async function status(x:object){const temp=resolve(root,'status.tmp');await writeFile(temp,JSON.stringify({time:new Date().toISOString(),deadline:new Date(deadline).toISOString(),productionPromotion:false,qwenFineTuned:false,...x},null,2));await rename(temp,resolve(root,'status.json'));}
// Final synthetic holdout is read only in the final 30-minute window, and
// never feeds back into fit, threshold selection or champion selection.
async function finalize(){
 const out=resolve(root,'final-report.json');
 const frozen=await read(out).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});
 if(frozen){await status(frozen);return frozen;}
 const cp=await read(resolve(root,'checkpoint.json')).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});
 if(!cp){await status({state:'INSUFFICIENT_DATA',reason:'no fitted context candidate to evaluate'});return;}
 const bytes=await readFile(new URL('./context-final-holdout.json',import.meta.url));
 const holdoutHash=createHash('sha256').update(bytes).digest('hex');
 if(holdoutHash!=='dac79a75c4da21a58e5619578dafaecbfefc6ca6bf739b650b7d54c405590afd')throw Error('FINAL_HOLDOUT_HASH_MISMATCH');
 const rows=JSON.parse(bytes.toString('utf8')) as Case[];
 const previousReport=await read(cp.lastReport);
 const modelPath=cp.bestModelPath??resolve(cp.lastReport,'../model.json');
 const model=await read(modelPath);
 if(hash(model)!==(cp.bestModelHash??previousReport.modelHash))throw Error('FINAL_MODEL_HASH_MISMATCH');
 if(rows.some(r=>r.split!=='test'||r.humanReviewed!==false||r.expected!==null&&!eligible(r).some(t=>t.id===r.expected)))throw Error('INVALID_FINAL_CONTRACT');
 const used=await read(resolve(cp.lastReport,'../dataset.json'));
 const families=new Set([...used.train,...used.calibration,...used.development].map((r:Case)=>r.family));
 if(new Set(rows.map(r=>r.family)).size!==rows.length||rows.some(r=>families.has(r.family)))throw Error('FINAL_FAMILY_LEAKAGE');
 const result={state:'DEADLINE_EVALUATED',scope:'small authored synthetic reference contracts; shared linguistic patterns; not human semantic gold',holdoutHash,modelHash:hash(model),candidateKind:cp.bestModelPath?'research-champion':'last-rejected-candidate',baseline:measure(rows,topicBaseline),candidate:measure(rows,r=>predict(r,model.model,model.margin)),productionPromotion:false,qwenFineTuned:false,humanReviewed:0};
 await save(out,result);await status(result);return result;
}
export async function runContextTraining(){
 await mkdir(root,{recursive:true});
 let lock;try{lock=await open(resolve(root,'worker.lock'),'wx');}catch(e:any){if(e.code==='EEXIST')return {state:'LOCKED'};throw e;}
 try{
  await lock.writeFile(JSON.stringify({pid:process.pid,time:new Date().toISOString()}));
  try{setPriority(constants.priority.PRIORITY_BELOW_NORMAL);}catch{}
  if(Date.now()>=deadline){const frozen=await read(resolve(root,'final-report.json')).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});await status(frozen??{state:'DEADLINE_REACHED',finalEvaluation:'NOT_RUN'});return;}
  if(Date.now()>=deadline-30*60000)return await finalize();
  if(freemem()<2*1024**3){await status({state:'RESOURCE_LIMIT_REACHED',reason:'free system memory below 2 GiB'});return;}
  const day=Math.max(1,Math.min(7,Math.floor((Date.now()-start)/86400000)+1)),train=generate(day),cal=seeds.filter(r=>r.split==='calibration'),dev=[...seeds.filter(r=>r.split==='development'),...compositionDev];
  validate(train,cal,dev);
  const dataHash=hash({train,cal,dev}),statePath=resolve(root,'checkpoint.json');
  const previous=await read(statePath).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});
  if(previous?.dataHash===dataHash&&previous.bestDevelopment?.wrongTarget===0&&previous.bestDevelopment?.correct===dev.length){await status({...previous,state:'INSUFFICIENT_DATA',reason:'development comparator is saturated; await new authored training batch or harder development protocol; no repeated fit'});return;}
  const configs=[{epochs:120,rate:.2,reg:.01},{epochs:160,rate:.1,reg:.05},{epochs:200,rate:.3,reg:.002}];
  if(previous&&previous.dataHash===dataHash&&previous.attempt>=configs.length){await status({...previous,state:'INSUFFICIENT_DATA',reason:'bounded strategies exhausted for current structural contracts; no repeated fit'});return;}
  const attempt=previous?.dataHash===dataHash?previous.attempt+1:1,config=configs[attempt-1]!;
  const begin=performance.now(),simple=measure(dev,baseline),topic=measure(dev,topicBaseline),base=topic.wrongTarget<simple.wrongTarget||topic.wrongTarget===simple.wrongTarget&&topic.correct>=simple.correct?topic:simple,recency=measure(dev,r=>eligible(r).at(-1)?.id??null);
  const examples:Example[]=train.flatMap(r=>candidates(r).map((t,i)=>({x:features(r,t),y:Number((t?.id??null)===r.expected),family:r.family,category:'reference-resolution',sampleId:r.id+'/'+i})));
  // Group weights by contract via fixed candidate normalization is not implemented;
  // report row counts and candidate counts separately.
  const fit=fitLogistic(examples,config.epochs,config.rate,config.reg);
  const thresholds=[0,.05,.1,.2,.3,.4].map(margin=>({margin,metrics:measure(cal,r=>predict(r,fit.model,margin))})).sort((a,b)=>a.metrics.wrongTarget-b.metrics.wrongTarget||b.metrics.correct-a.metrics.correct||a.margin-b.margin);
  const margin=thresholds[0]!.margin,candidate=measure(dev,r=>predict(r,fit.model,margin));
  const better=(a:typeof candidate,b:typeof candidate)=>a.wrongTarget<=b.wrongTarget&&a.correct>=b.correct&&(a.wrongTarget<b.wrongTarget||a.correct>b.correct);
  const oldBest=previous?.bestDevelopment??base,accepted=better(candidate,base)&&better(candidate,oldBest);
  const dir=resolve(root,'run-'+Date.now());await mkdir(dir);
  const model={model:fit.model,margin,featureCount:fit.model.featureCount,productionPromotion:false};
  const report={state:accepted?'DEVELOPMENT_IMPROVED':'NO_MEASURABLE_IMPROVEMENT',scope:'structured synthetic conversation reference resolution; no independent semantic test or LLM fit',day,attempt,config,dataHash,modelHash:hash(model),trainRows:train.length,trainFamilies:new Set(train.map(r=>r.family)).size,calibrationFamilies:cal.length,developmentFamilies:dev.length,fitCandidates:examples.length,humanReviewed:0,baseline:base,chronologicalRuleBaseline:simple,topicRuleBaseline:topic,recencyBaseline:recency,candidate,calibration:thresholds,loss:fit.losses,fitMs:Math.round(performance.now()-begin),acceptedForResearch:accepted,productionPromotion:false,qwenFineTuned:false};
  await save(resolve(dir,'dataset.json'),{train,calibration:cal,development:dev});await save(resolve(dir,'model.json'),model);await save(resolve(dir,'report.json'),report);
  const checkpoint={dataHash,attempt,day,bestDevelopment:accepted?candidate:oldBest,bestModelPath:accepted?resolve(dir,'model.json'):previous?.bestModelPath??null,bestModelHash:accepted?hash(model):previous?.bestModelHash??null,lastReport:resolve(dir,'report.json'),lastState:report.state};
  const tmp=statePath+'.tmp';await writeFile(tmp,JSON.stringify(checkpoint,null,2));await rename(tmp,statePath);await status({...checkpoint,...report});
  console.log(JSON.stringify({contextTraining:report.state,trainRows:train.length,trainFamilies:report.trainFamilies,baseline:base.correct,candidate:candidate.correct,total:candidate.total,wrongTarget:candidate.wrongTarget,report:checkpoint.lastReport}));
  return report;
 }catch(e:any){await status({state:'FAILED',error:String(e?.message??e)});throw e;}finally{await lock.close();await rm(resolve(root,'worker.lock'),{force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await runContextTraining();
