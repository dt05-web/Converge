import type {ProviderInput} from './provider.js';
import {sourceFreeDraftRequest,requestedWritingPlan} from './writing-contract.js';
import {offlineDraftClaim} from './offline-draft-claims.js';
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
export const draftPremiseNote='Đã làm rõ một số điều kiện trong bản nháp; chưa xác nhận các thuộc tính này có trong hệ thống thực tế.';
export const researchNotesDraftPolicy='Viết bài hướng dẫn tổ chức ghi chú nghiên cứu bằng văn xuôi tự nhiên: mỗi câu phát triển một ý riêng, nối các bước theo mục đích sử dụng, không nhắc lại cùng một lợi ích. Phân biệt khuyến nghị cách làm với kết luận về hiệu quả đã được đo. Khi nêu lợi ích tra cứu hoặc đối chiếu, gắn với cách đặt tên, cấu trúc ghi chú và nguồn có thể kiểm tra. Lưu trên nền tảng điện tử chưa tự xác nhận có đồng bộ hoặc truy xuất nhanh; chỉ nêu đồng bộ nếu nói rõ công cụ hỗ trợ chức năng đó và có kênh liên lạc khả dụng. Thói quen ghi chép là một yếu tố, không phải điều kiện duy nhất quyết định hiệu quả. Không coi đồng bộ là điều kiện cần để bản sao lưu hỗ trợ khôi phục. Tập trung vào cách tổ chức và sử dụng ghi chú được hỏi; không tự thêm yêu cầu sao lưu, số bản sao, cơ chế công cụ hoặc lời bảo đảm chính xác. Với đầu vào có nguồn, không dùng các giả thiết này làm dữ kiện thay cho nguồn. Giữ nguyên yêu cầu độ dài và bố cục, không biến bài thành danh sách cảnh báo hoặc các câu lặp mẫu.';
const wording={
 sharing:'Soạn thảo cục bộ cần bản tài liệu sẵn có; chia sẻ thay đổi giữa các thiết bị còn cần một kênh liên lạc khả dụng.',
 recovery:'Bản lưu có thể hỗ trợ khôi phục phần nội dung đã ghi nếu thay đổi đã được lưu bền vững và bản lưu còn đọc được.',
 localWork:'Nếu bản tài liệu đã sẵn có, người dùng có quyền chỉnh sửa và thiết bị còn ghi nhận được thay đổi, người dùng có thể tiếp tục làm việc trên bản cục bộ.',
 efficiency:'Khả năng tiếp tục sửa bản cục bộ chưa đủ để kết luận năng suất tăng; cần đánh giá trong quy trình làm việc cụ thể.',
 sync:'Nếu cập nhật chưa được truyền đến một bản sao, bản sao đó có thể chưa chứa thay đổi mới; điều này chưa tự chứng minh nội dung đã mất hoặc có mâu thuẫn ngữ nghĩa.',
 security:'Nếu chưa có thông tin về cơ chế bảo vệ và quyền truy cập, chưa thể kết luận mức an toàn của dữ liệu.',
 implementation:'Khả năng đồng bộ và cách lưu dữ liệu phụ thuộc thiết kế từng hệ thống; trạng thái ngoại tuyến chưa đủ để kết luận các khả năng này.',
 transferTrigger:'Nếu hệ thống hỗ trợ truyền cập nhật và có kênh liên lạc khả dụng, các thiết bị có thể trao đổi thay đổi; việc gửi tự động hay cần thao tác người dùng phụ thuộc thiết kế và cấu hình.',
 localScope:'Sửa cục bộ làm thay đổi bản tài liệu trên thiết bị; việc bản khác nhận sửa đổi cần được kiểm tra riêng qua quá trình truyền cập nhật.',
 intent:'Nếu các sửa đổi độc lập chồng lấn hoặc phụ thuộc nội dung, người viết có thể cần đối chiếu ý định dù dữ liệu đã hội tụ.',
 notes:'Nếu ghi chú có cấu trúc nhất quán và nguồn để đối chiếu, chúng có thể hỗ trợ tra cứu và kiểm tra thông tin.',
 notesStorage:'Nếu công cụ hỗ trợ đồng bộ và có kênh liên lạc khả dụng, ghi chú có thể được truyền giữa các thiết bị. Nếu ghi chú được đặt tên, sắp xếp và cập nhật nhất quán, người nghiên cứu có thể tìm lại nội dung để tiếp tục công việc.',
 notesSync:'Nếu công cụ hỗ trợ đồng bộ và có kênh liên lạc khả dụng, các thiết bị có thể trao đổi ghi chú.',
 notesRetrieval:'Nếu ghi chú được đặt tên và sắp xếp nhất quán, người nghiên cứu có thể tìm lại nội dung để đối chiếu.',
 notesProcess:'Nếu ghi chú được cập nhật và tổ chức nhất quán, chúng có thể hỗ trợ tra cứu; chất lượng ghi chép còn cần được đối chiếu với nguồn.',
 notesBackup:'Nếu bản ghi chú còn đọc được và đã lưu những thay đổi cần giữ, bản sao có thể hỗ trợ khôi phục phần nội dung đã ghi; khả năng đồng bộ cần được xem xét riêng theo chức năng của công cụ.',
 notesCapture:'Nếu ý tưởng được ghi lại khi còn nhớ rõ bối cảnh, ghi chú có thể giữ lại nội dung để đối chiếu sau này; việc ghi sớm chưa tự xác nhận thông tin đã đầy đủ hoặc trung thực.',
 notesReuse:'Khi cần tiếp tục một hướng nghiên cứu, người viết có thể dựa vào ghi chú có cấu trúc và nguồn đối chiếu để xem lại lập luận, rồi phát triển ý tưởng phù hợp.',
 notesOrganize:'Nên chia ghi chú theo chủ đề và đặt tiêu đề thể hiện nội dung chính. Trong mỗi mục, tách thông tin từ nguồn với nhận xét của người viết để có căn cứ đối chiếu khi đọc lại.',
 notesReference:'Với ý lấy từ tài liệu, nên ghi nguồn và vị trí có thể kiểm tra. Khi bổ sung nhận xét mới, giữ rõ mối liên hệ với nội dung đang bàn.',
 notesToolChoice:'Thói quen đặt tên và cập nhật ghi chú thuộc cách làm của người viết; khả năng tìm kiếm hoặc đồng bộ thuộc chức năng của công cụ. Nếu cần trao đổi ghi chú giữa thiết bị, cần kiểm tra công cụ có hỗ trợ và kênh liên lạc có khả dụng hay không.',
 notesOrder:'Nếu ghi chú liên kết rõ vấn đề, giả thuyết, phương pháp và kết quả, người nghiên cứu có thể theo dõi tiến trình lập luận và đối chiếu những điểm chưa nhất quán.',
 operationalRisk:'Cần xem xét riêng lỗi thiết bị, lỗi truyền cập nhật và thao tác người dùng; chưa đủ căn cứ quy mọi hạn chế cho người dùng.',
 receivedUpdates:'Việc nhận đủ cập nhật cần được kiểm tra theo từng bản sao; trạng thái ngoại tuyến chưa đủ để kết luận bản sao đã đồng bộ.',
} as const;
const expanded:Partial<Record<keyof typeof wording,string>>={
 sharing:'Việc soạn thảo diễn ra trên bản tài liệu sẵn có tại thiết bị. Để truyền sửa đổi từ bản này sang thiết bị khác, cần có một kênh liên lạc khả dụng; khả năng sửa cục bộ chưa đủ để kết luận đã chia sẻ được thay đổi.',
 recovery:'Nếu các thay đổi đã được ghi bền vững và bản lưu vẫn đọc được, bản lưu có thể hỗ trợ khôi phục phần nội dung đã ghi. Bản lưu chỉ cung cấp căn cứ cho phần dữ liệu có trong bản lưu; chưa đủ căn cứ khẳng định khả năng khôi phục mọi thay đổi.',
 sync:'Nếu cập nhật chưa được truyền đến một bản sao, bản sao đó có thể chưa chứa thay đổi mới. Cần kiểm tra bản sao đã nhận những cập nhật nào trước khi kết luận về đồng bộ; trạng thái này chưa tự chứng minh dữ liệu mất hoặc nội dung mâu thuẫn.',
 intent:'Nếu các bản sao nhận sửa đổi độc lập chồng lấn hoặc có phụ thuộc nội dung, người viết có thể cần đối chiếu ý định. Việc dữ liệu đã hội tụ không tự xác nhận các câu sau hợp nhất giữ đúng ý nghĩa; đây là hai tiêu chí cần kiểm tra riêng.',
 implementation:'Khả năng đồng bộ và cách lưu dữ liệu phụ thuộc thiết kế từng hệ thống. Muốn đánh giá một hệ thống cụ thể, cần biết cập nhật được lưu, truyền và tiếp nhận như thế nào; trạng thái ngoại tuyến chưa cung cấp đầy đủ những thông tin đó.',
 transferTrigger:'Nếu hệ thống hỗ trợ truyền cập nhật và có kênh liên lạc khả dụng, các thiết bị có thể trao đổi thay đổi. Việc gửi có thể tự động hoặc cần thao tác người dùng, tùy thiết kế và cấu hình; chưa có thông tin về thiết kế thì không chọn một cách làm là quy tắc chung.',
 localScope:'Sửa cục bộ làm thay đổi bản tài liệu trên thiết bị; việc bản khác nhận sửa đổi cần được kiểm tra riêng qua quá trình truyền cập nhật. Trạng thái ngoại tuyến không tự cho biết thiết bị còn kênh liên lạc nào hoặc chức năng truyền đang hoạt động ra sao.',
 notes:'Nếu ghi chú có cấu trúc nhất quán và nguồn để đối chiếu, chúng có thể hỗ trợ tra cứu và kiểm tra thông tin. Một cấu trúc ghi chú không tự chứng minh mọi thông tin trong đó đã đầy đủ hoặc chính xác.',
 notesOrganize:'Nên chia ghi chú theo chủ đề và đặt tiêu đề thể hiện nội dung chính, thay vì gom nhiều hướng nghiên cứu vào một mục. Trong mỗi mục, tách thông tin từ nguồn với nhận xét của người viết để có căn cứ đối chiếu khi đọc lại.',
 notesReference:'Với ý lấy từ tài liệu, nên ghi nguồn và vị trí có thể kiểm tra. Khi bổ sung nhận xét mới, giữ rõ mối liên hệ với nội dung đang bàn; nếu chưa kiểm chứng, đánh dấu để quay lại đối chiếu thay vì trình bày như kết luận.',
};
const words=(s:string)=>s.trim().split(/\s+/u).filter(Boolean).length;
export function draftPremiseRealizations(rule:keyof typeof wording){return [wording[rule],...expanded[rule]?[expanded[rule]!]:[]];}
const canonicalSentences=new Set([...Object.values(wording),...Object.values(expanded)].flatMap(s=>[...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(s)].map(p=>p.segment.trim())));
const knownVariants=new Map<string,keyof typeof wording>();for(const [rule,text] of Object.entries(expanded)){knownVariants.set(text,rule as keyof typeof wording);knownVariants.set(wording[rule as keyof typeof wording],rule as keyof typeof wording);}
knownVariants.set(wording.receivedUpdates,'sync');
const variantPattern=new RegExp([...knownVariants.keys()].sort((a,b)=>b.length-a.length).map(s=>s.replace(/[.*+?^${}()|[\]\\]/gu,'\\$&')).join('|'),'gu');
export function technicalFreeDraft(input:ProviderInput){const s=fold(input.request);return sourceFreeDraftRequest(input)&&/(?:he thong|phan mem|dong bo|ngoai tuyen|crdt|luu tru|mang may tinh|ghi chu nghien cuu)/u.test(s)&&!/(?:truyện|thơ|hư cấu|kịch nói)/iu.test(input.request)&&!/\b(?:truyen ngan|hu cau|kich noi)\b/u.test(s);}
/** Finite editorial corrections of an untrusted, source-free AI draft. Never
 * rewrite user source, reported measurements or a quotation. These conditional
 * statements do not assert an implementation or certify semantic quality. */
export function repairDraftPremises(input:ProviderInput,answer:string){
 const changes:{before:string;after:string;rule:string}[]=[];
 const topic=fold(input.request),offline=/(?:ngoai tuyen|offline)/u.test(topic),notes=/ghi chu nghien cuu/u.test(topic);
 if(!technicalFreeDraft(input)||!offline&&!notes)return{text:answer,changes};
 const slots:{before:string;rule:keyof typeof wording;choices:string[]}[]=[],parts:(string|{slot:number;prefix:string;suffix:string})[]=[];
 const plan=requestedWritingPlan(input),canReflow=!plan?.sentencesPerParagraph;
 for(const part of answer.split(/(\n+)/u)){
  if(/^\n+$/u.test(part)){parts.push(part);continue;}
  const seenRules=new Set<keyof typeof wording>();
  const fragments:(string|{rule:keyof typeof wording;text:string})[]=[];let at=0;
  if(canReflow)for(const match of part.matchAll(variantPattern)){
   const quoted=[...part.matchAll(/“[^”]*”|"[^"]*"|`[^`]*`/gu)].some(q=>match.index<q.index+q[0].length&&match.index+match[0].length>q.index);if(quoted)continue;
   fragments.push(part.slice(at,match.index),{rule:knownVariants.get(match[0])!,text:match[0]});at=match.index+match[0].length;
  }
  fragments.push(part.slice(at));
  for(const fragment of fragments){
  if(typeof fragment!=='string'){if(seenRules.has(fragment.rule)){changes.push({before:fragment.text,after:'',rule:'DUPLICATE:'+fragment.rule});continue;}seenRules.add(fragment.rule);parts.push({slot:slots.length,prefix:'',suffix:''});slots.push({before:fragment.text,rule:fragment.rule,choices:[wording[fragment.rule],expanded[fragment.rule]!]});continue;}
  for(const {segment} of new Intl.Segmenter('vi',{granularity:'sentence'}).segment(fragment)){
  const original=segment.trim(),s=fold(original);if(!original||/[“”"`]/u.test(original)||canonicalSentences.has(original)){parts.push(segment);continue;}
  const positiveAssurance=/(?:dam bao|bao dam)/u.test(s)&&!/\b(?:khong|chua)(?:\s+(?:the|hoan toan|chac chan)){0,3}\s+(?:dam bao|bao dam)\b/u.test(s);
  let rule:keyof typeof wording|undefined;
  if(!offline){
   const electronic=/(?:nen tang dien tu|cong cu dien tu|ghi chu dien tu|luu tru (?:dien tu|so)|ung dung ghi chu)/u.test(s),sync=/dong bo/u.test(s),retrieval=/(?:truy xuat|tra cuu|tim (?:lai|kiem))/u.test(s);
   const scopedSync=/(?:neu|voi dieu kien)/u.test(s)&&/(?:ho tro|chuc nang|co che) dong bo/u.test(s)&&/(?:kenh lien lac|ket noi kha dung)/u.test(s);
   if(electronic&&/(?:khong|chua) (?:the |tu )?(?:dong bo|bao dam|dam bao)/u.test(s)){parts.push(segment);continue;}
   if(electronic&&sync&&retrieval&&(!scopedSync||/chi (?:co )?hieu qua (?:khi|neu)/u.test(s)))rule='notesStorage';
   else if(electronic&&sync&&!scopedSync&&!/(?:khong|chua) (?:the |tu )?(?:dong bo|bao dam|dam bao)/u.test(s))rule='notesSync';
   else if(electronic&&retrieval&&/(?:nhanh|tuc thi|de dang)/u.test(s)&&!/\bneu\b/u.test(s))rule='notesRetrieval';
   else if(/chi (?:co )?hieu qua (?:khi|neu)/u.test(s))rule=/sao luu/u.test(s)?'notesBackup':'notesProcess';
   else if(/ghi (?:chep|lai|chu)/u.test(s)&&/(?:ngay|som|kip thoi)/u.test(s)&&/(?:trung thuc|day du|chinh xac)/u.test(s)&&!/(?:khong|chua) (?:tu |the )?(?:xac nhan|bao dam|dam bao)/u.test(s))rule='notesCapture';
   else if(/ghi chep co he thong/u.test(s)&&/tai su dung/u.test(s)&&/hieu qua/u.test(s)&&!/\b(?:neu|khi)\b/u.test(s))rule='notesReuse';
   else if(/viec ghi chep theo trinh tu logic/u.test(s)&&/van de.*gia thuyet.*phuong phap.*ket qua/u.test(s)&&/(?:phat hien sai lech|theo doi tien do)/u.test(s))rule='notesOrder';
   else if(positiveAssurance)rule='notes';else{parts.push(segment);continue;}
  }
  else if(offlineDraftClaim(original))rule=offlineDraftClaim(original)!;
  else if(/(?:dieu nay|viec nay) chi (?:co the )?xay ra (?:khi|neu)/u.test(s)&&/dong bo/u.test(s))rule='sync';
  else if(/cap nhat chua (?:duoc )?truyen/u.test(s)&&/ban sao/u.test(s))rule='sync';
  else if(/(?:phoi hop|chia se|trao doi)/u.test(s)&&/(?:nhom|thanh vien|thiet bi)/u.test(s)&&/hieu qua/u.test(s)&&!/kenh lien lac/u.test(s))rule='sharing';
  else if(/(?:chia se|trao doi)/u.test(s)&&/(?:khong (?:can |co |phu thuoc (?:vao )?)?(?:mang|internet)|du khong (?:co )?ket noi)/u.test(s)&&!/(?:khong the|chua the|khong du)/u.test(s)&&!/(?:kenh lien lac|mang cuc bo|\blan\b|ket noi giua|bluetooth|wi-fi direct|webrtc)/u.test(s))rule='sharing';
  else if(positiveAssurance&&/(?:khong (?:bi )?mat (?:du lieu|thong tin))/u.test(s))rule='recovery';
  else if(/(?:khoi phuc|phuc hoi)/u.test(s)&&!/(?:chua (?:du|the)|khong du can cu|da ghi.*doc duoc|ghi ben vung.*doc duoc)/u.test(s))rule='recovery';
  else if(/(?:giam|ngan|tranh)/u.test(s)&&/(?:rui ro|nguy co|mat) (?:mat )?(?:du lieu|thong tin)/u.test(s))rule='recovery';
  else if(/(?:nang cao|tang|giam|ho tro|cai thien)/u.test(s)&&/(?:nang suat|hieu suat)/u.test(s)&&!/(?:chua du|khong du|chua the ket luan)/u.test(s))rule='efficiency';
  else if(/(?:cau hinh dung|luu tru an toan|hoat dong on dinh)/u.test(s)&&/(?:tiep tuc lam viec|khong (?:bi )?gian doan)/u.test(s))rule='localWork';
  else if((/(?:nang cao|tang|giam)/u.test(s)||positiveAssurance)&&/(?:nang suat|hieu suat|tien do|tiep tuc lam viec|rui ro mat du lieu|nguy co mat du lieu|nguy co gian doan)/u.test(s))rule='localWork';
  else if(positiveAssurance&&/(?:doi chieu|y dinh|y nghia)/u.test(s))rule='intent';
  else if(/(?:xung dot noi dung|mau thuan noi dung)/u.test(s)&&!/(?:chong lan|sua doi doc lap|phu thuoc noi dung)/u.test(s))rule='intent';
  else if(/(?:dong bo|cap nhat)/u.test(s)&&/(?:mat thong tin|mat du lieu|mau thuan)/u.test(s)&&!/(?:chong lan|sua doi doc lap|phu thuoc noi dung)/u.test(s))rule='sync';
  else if(/(?:khong co|thieu|khong duoc)/u.test(s)&&/(?:ma hoa|kiem soat truy cap)/u.test(s)&&/(?:ro ri|xam pham|rui ro bao mat)/u.test(s))rule='security';
  else if(/(?:han che|rui ro|loi)/u.test(s)&&/chi (?:xuat hien|xay ra) khi/u.test(s))rule='operationalRisk';
  else if(/chi hieu qua (?:khi|neu)/u.test(s)||/gioi han chinh/u.test(s)&&/(?:thieu|khong co|he thong quan ly)/u.test(s))rule='implementation';
  if(!rule){parts.push(segment);continue;}
  if(canReflow&&seenRules.has(rule)){changes.push({before:original,after:'',rule:'DUPLICATE:'+rule});parts.push(segment.match(/\s*$/u)?.[0]??'');continue;}seenRules.add(rule);
  const choices=[wording[rule]] as string[],long=expanded[rule];if(long&&!requestedWritingPlan(input)?.sentencesPerParagraph)choices.push(long);
  parts.push({slot:slots.length,prefix:segment.match(/^\s*/u)?.[0]??'',suffix:segment.match(/\s*$/u)?.[0]??''});slots.push({before:original,rule,choices});
  }
  }
 }
 if(!slots.length)return{text:answer,changes};
 const render=(selection:number[])=>parts.map(p=>typeof p==='string'?p:p.prefix+slots[p.slot]!.choices[selection[p.slot]??0]+p.suffix).join('');
 const closest=slots.map(s=>s.choices.reduce((best,c,i)=>Math.abs(words(c)-words(s.before))<Math.abs(words(s.choices[best]!)-words(s.before))?i:best,0));
 let selection=closest;const range=input.writingRepair?{min:input.writingRepair.min,max:input.writingRepair.max}:plan?.wordRange;
 // Choose among complete, licensed phrasings. Never add filler or cut a
 // sentence. Longer alternatives make the scope explicit, not new findings.
 if(range){
  const base=words(render(slots.map(()=>0)))-slots.reduce((sum,s)=>sum+words(s.choices[0]!),0);
  let states=new Map<number,{cost:number;choices:number[]}>([[base,{cost:0,choices:[]}]]);
  for(const slot of slots){const next=new Map<number,{cost:number;choices:number[]}>();for(const [count,state] of states)for(const [i,text] of slot.choices.entries()){
   const total=count+words(text);if(total>range.max)continue;const cost=state.cost+Math.abs(words(text)-words(slot.before)),prior=next.get(total);
   if(!prior||cost<prior.cost)next.set(total,{cost,choices:[...state.choices,i]});
  }states=next;}
  const valid=[...states].filter(([count])=>count>=range.min).sort((a,b)=>a[1].cost-b[1].cost||Math.abs(a[0]-(range.min+range.max)/2)-Math.abs(b[0]-(range.min+range.max)/2));
  if(valid.length)selection=valid[0]![1].choices;
 }
 const text=render(selection);for(const [i,slot] of slots.entries()){const after=slot.choices[selection[i]??0]!;if(after!==slot.before)changes.push({before:slot.before,after,rule:slot.rule});}
 return{text,changes};
}
