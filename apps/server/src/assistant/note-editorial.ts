import type {ProviderInput} from './provider.js';
import {sourceFreeDraftRequest} from './writing-contract.js';

/** Instructions for a model editor, never prose inserted into the answer. */
export function noteEditorialBrief(input:ProviderInput){
 if(!sourceFreeDraftRequest(input)||!/ghi chú/iu.test(input.request))return null;
 const analysis=/phân tích|so sánh|phân biệt|bàn luận/iu.test(input.request);
 const tools=/công cụ|điện tử|ứng dụng|phần mềm/iu.test(input.request);
 return {analysis,tools,instructions:[
  analysis?'Giữ thể loại phân tích: giải thích các vế được hỏi và mối quan hệ giữa chúng; không thay bằng danh sách việc nên làm.':'Giữ thể loại người dùng yêu cầu; với hướng dẫn, nêu thao tác và đối tượng cụ thể.',
  tools?'Chưa chọn phần mềm: chỉ nêu tính năng trong một giả định rõ “nếu công cụ hỗ trợ…”. Phân biệt tính năng có tồn tại với việc người viết chọn nội dung, đặt tên, ghi nguồn. Không quy kết quả tra cứu hoàn toàn cho riêng phần mềm hoặc riêng thói quen.':'Không tự bổ sung tính năng phần mềm hoặc kết quả thực nghiệm.',
  'Mỗi câu đóng góp ý riêng: nêu thông tin cần ghi hoặc cách đối chiếu, thay vì kết luận trừu tượng.',
  /nhận xét|ý kiến|suy nghĩ/iu.test(input.request)&&/tách|phân biệt/iu.test(input.request)?'Ý được trích/diễn giải từ tài liệu và nhận xét của người viết phải có vị trí hoặc ký hiệu riêng để phân biệt hai loại nội dung. Không chỉ nói tách từng ý rồi kèm nhận xét. Không định nghĩa mọi ghi chú đều là ý kiến cá nhân. Không tự tạo đoạn trích hoặc tác giả minh họa.':'',
  'Không khẳng định tốc độ, sự dễ dàng, hiệu quả hay độ chính xác từ thao tác tổ chức. Không tạo số liệu hoặc trích dẫn. Viết gọn, tránh kết luận chung như “hệ thống tổng thể” hay “duy trì tính liên tục”.'
 ].join(' ')};
}

export function separatesNoteSourceAndCommentary(text:string){
 const segmenter=new Intl.Segmenter('vi',{granularity:'sentence'});
 const negatesPlacement=/\b(?:khong|chua) (?:can |nen |phai )?(?:ghi|viet|dat)\b/u;
 const paragraphs=text.split(/\n+/u).map(paragraph=>[...segmenter.segment(paragraph)]
  .map(({segment})=>segment.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase()));
 for(const group of paragraphs){
  const recordsSource=/^(?:khi doc[^,]{0,25},\s*)?(?:hay )?ghi (?:ro |rieng |lai )?(?:y|loi|noi dung) (?:cua )?(?:tac gia|tai lieu|nguon)\b/u;
  const separatesComment=/^(?:hay )?(?:tach rieng (?:phan )?|ghi (?:rieng )?)?(?:nhan xet|suy nghi|y kien) (?:ca nhan|rieng)\b/u;
  if(group.some((s,i)=>i>0&&recordsSource.test(group[i-1]!)&&!negatesPlacement.test(s)&&
   (/^(?:hay )?(?:tach|ghi) rieng (?:phan )?(?:nhan xet|suy nghi|y kien)\b/u.test(s)||
    /\bghi rieng\b/u.test(group[i-1]!)&&separatesComment.test(s)&&/\b(?:ghi|viet|dien dat|bang loi minh)\b/u.test(s))))return true;
  if(group.some(s=>!negatesPlacement.test(s)&&/\bmot dong (?:danh )?cho (?:y|quan diem|loi) (?:cua )?(?:tac gia|nguon|tai lieu)[,;]\s*mot dong (?:danh )?cho (?:nhan xet|suy nghi|y kien)\b/u.test(s)))return true;
  const sourcePart=/(?:mot phan|phan dau|tach ro)\b.{0,45}(?:y(?: chinh)?|noi dung|loi) (?:cua )?(?:tac gia|tai lieu|nguon)/u;
  if(group.some(s=>!negatesPlacement.test(s)&&
   /(?:mot(?: phan)?|phan dau) (?:ghi|viet|danh cho) (?:y|loi|noi dung) (?:cua )?(?:tac gia|nguon|tai lieu).{0,50}(?:mot phan|phan kia|phan con lai|phan thu hai) (?:ghi|viet|danh cho) (?:nhan xet|y kien|suy nghi|cam nghi)/u.test(s)))return true;
  const otherPart=/^\s*(?:(?:phan kia|phan con lai|phan thu hai|duoi do|ben canh)\b.{0,30}(?:ghi|viet|dat)|(?:ghi|viet) rieng) (?:nhan xet|y kien|suy nghi|cam nghi)\b/u;
  if(group.some((s,index)=>index>0&&!negatesPlacement.test(s)&&otherPart.test(s)&&
   !negatesPlacement.test(group[index-1]!)&&sourcePart.test(group[index-1]!)))return true;
  const sourceAtLine=/\b(?:ghi|viet|dat)\b.{0,35}(?:y(?: chinh)?|noi dung|loi) (?:cua )?(?:tac gia|tai lieu|nguon).{0,30}(?:dau dong|dong dau)/u;
  const commentAtNextLine=/\b(?:ghi|viet|dat)\b.{0,35}(?:nhan xet|y kien|suy nghi) ca nhan.{0,30}(?:dong tiep theo|dong ke tiep)/u;
  if(group.some((s,index)=>index>0&&!negatesPlacement.test(s)&&commentAtNextLine.test(s)&&
   !negatesPlacement.test(group[index-1]!)&&sourceAtLine.test(group[index-1]!)))return true;
  const sourceSides=new Set<string>(),commentSides=new Set<string>();
  const ownArea=group.some(s=>!negatesPlacement.test(s)&&/(?:ghi|viet|dat) (?:nhan xet|y kien|suy nghi|cam nghi).{0,85}(?:o|vao) (?:vung|phan|muc|cot|o) rieng\b/u.test(s));
  const sourceArea=group.some(s=>!negatesPlacement.test(s)&&/(?:y(?: chinh)?|noi dung|loi) (?:cua )?(?:tac gia|tai lieu|nguon).{0,28}(?:o|vao) (?:vung|phan|muc|cot|o) rieng\b/u.test(s));
  if(ownArea&&sourceArea)return true;
  for(const s of group){
   const sides=s.match(/\b(?:ben trai|ben phai|mot ben|ben kia|mot cot|cot kia)\b/gu);
   if(sides?.length!==1||!/(?:ghi|viet|dat)\b/u.test(s)||negatesPlacement.test(s))continue;
   const source=/(?:y(?: chinh)?|noi dung|loi) (?:cua )?(?:tac gia|tai lieu|nguon)/u.test(s);
   const comment=/(?:nhan xet|y kien|suy nghi)/u.test(s);
   if(source&&!comment)sourceSides.add(sides[0]!);
   if(comment&&!source)commentSides.add(sides[0]!);
  }
  if([['ben trai','ben phai'],['mot ben','ben kia'],['mot cot','cot kia']].some(([left,right])=>
   sourceSides.has(left!)&&commentSides.has(right!)||sourceSides.has(right!)&&commentSides.has(left!)))return true;
 }
 return paragraphs.some(sentences=>sentences.some((s,index)=>{
  if(!/nhan xet|y kien|suy nghi/u.test(s))return false;
  if(/(?:khong|chua)(?: can| nen| phai)? (?:tach|phan biet)/u.test(s))return false;
  if(!negatesPlacement.test(s)&&/(?:ghi|viet|dat) (?:y(?: chinh)?|noi dung|loi) (?:cua )?(?:tac gia|tai lieu|nguon).{0,115}(?:nhan xet|suy nghi|y kien) (?:ca nhan |rieng )?(?:o|vao) hai (?:vi tri|phan|muc) (?:rieng|khac nhau|ro rang)/u.test(s))return true;
  if(!negatesPlacement.test(s)&&/\b(?:(?:chia|tach) (?:trang )?ghi chu (?:ra )?thanh hai phan|ghi rieng hai muc)[^:]{0,20}:\s*(?:mot )?phan (?:ghi|viet) (?:y(?: chinh)?|noi dung|loi) (?:cua )?(?:tac gia|tai lieu|nguon).{0,110}[,;]\s*(?:mot )?phan (?:ghi|viet) (?:nhan xet|suy nghi|y kien)\b/u.test(s))return true;
  if(!negatesPlacement.test(s)&&/\b(?:chia|tach) (?:trang )?ghi chu (?:ra )?thanh hai (?:muc|phan|cot)[^:]{0,24}:\s*mot(?: (?:muc|phan|cot))? (?:danh )?cho (?:y(?: chinh)?|noi dung|loi) (?:cua )?(?:tac gia|tai lieu|nguon)[,;]\s*mot(?: (?:muc|phan|cot))? (?:danh )?cho (?:nhan xet|suy nghi|y kien)\b/u.test(s))return true;
  if(/(?:tai lieu|nguon|tac gia|trich dan)/u.test(s)&&/(?:tach|dat|ghi) rieng (?:(?:cac|nhung|phan|muc) )?(?:nhan xet|y kien|suy nghi)/u.test(s))return true;
  if(!negatesPlacement.test(s)&&/(?:ghi|viet|dat) (?:y(?: chinh)?|noi dung|loi) (?:cua )?(?:tac gia|tai lieu|nguon).{0,20}ben (?:trai|phai)\b.{0,35}(?:ghi|viet|dat) (?:nhan xet|y kien|suy nghi).{0,25}ben (?:trai|phai)\b/u.test(s)){
   const sides=s.match(/\bben (?:trai|phai)\b/gu);
   if(sides?.length===2&&sides[0]!==sides[1])return true;
  }
  return /(?:nhan xet|y kien|suy nghi).{0,30}(?:ghi|viet|dat|luu|nam|trinh bay|danh dau|tach).{0,15}rieng|(?:ghi|viet|dat|luu|tach).{0,20}(?:nhan xet|y kien|suy nghi).{0,20}rieng|(?:nhan xet|y kien|suy nghi).{0,20}(?:muc khac|phan khac)|(?:muc rieng|phan rieng|cot rieng|o rieng).{0,35}(?:nhan xet|y kien|suy nghi)/u.test(s)
   ||/(?:phan biet|tach|ghi (?:chu )?ro).{0,20}phan nao.{0,60}(?:tac gia|tai lieu|nguon).{0,45}phan nao.{0,25}(?:nhan xet|y kien|suy nghi|cam nhan)/u.test(s)
   ||/(?:tach|phan biet).{0,55}(?:tai lieu|nguon|tac gia).{0,55}(?:voi|va|khoi).{0,35}(?:nhan xet|y kien|suy nghi)/u.test(s)
   ||/(?:tach|phan biet).{0,35}(?:nhan xet|y kien|suy nghi).{0,55}(?:voi|va|khoi).{0,35}(?:tai lieu|nguon|tac gia)/u.test(s)
   ||/(?:muc|phan|ky hieu).{0,35}(?:tai lieu|nguon).{0,55}(?:muc|phan|ky hieu) khac.{0,35}(?:nhan xet|y kien|suy nghi)/u.test(s)
   ||/(?:ghi|dat).{0,30}(?:y|noi dung|loi) (?:cua )?(?:tac gia|tai lieu|nguon).{0,90}(?:tach|phan cach) (?:khoi|voi) (?:nhan xet|y kien|suy nghi)/u.test(s)
   ||/(?:ghi|dat).{0,30}(?:y(?: chinh)?|noi dung|loi) (?:cua )?(?:tac gia|tai lieu|nguon).{0,60}(?:sau do|roi) (?:ghi|viet|dat) (?:nhan xet|y kien|suy nghi).{0,30}(?:duoi do|ben canh|dong tiep theo|dong khac|muc rieng)/u.test(s)
   ||/(?:phan dau|muc dau|o dau|dong dau).{0,28}(?:y(?: chinh)?|noi dung|loi) (?:cua )?(?:tac gia|tai lieu|nguon).{0,45}(?:phan sau|muc sau|o thu hai|dong sau).{0,26}(?:nhan xet|y kien|suy nghi)/u.test(s)
   ||/(?:phan kia|phan con lai|phan thu hai|muc kia|muc con lai|o con lai|cot con lai).{0,28}(?:nhan xet|y kien|suy nghi)/u.test(s)
    &&/(?:mot phan|muc dau|o dau|mot cot|dong dau).{0,55}(?:y(?: chinh)?|noi dung|loi) (?:cua )?(?:tac gia|tai lieu|nguon)/u.test(sentences[index-1]??'')
   ||/(?:ben canh|duoi do|dong khac|muc khac|o khac)/u.test(s)
    &&/(?:ghi|viet|them|dat|danh dau)/u.test(s)
    &&/(?:ghi|viet|trich|tom tat).{0,65}(?:y|loi|cau|noi dung|dong chu).{0,23}(?:tac gia|tai lieu|nguon)/u.test(sentences[index-1]??'');
 }));
}

/** Keep the complete practical action and remove only an AI-added technical
 * purpose. No author text, requested real-time discussion, or partial clause
 * is eligible; remaining contracts must still pass in the caller. */
export function trimUnspecifiedNoteRationale(input:ProviderInput,text:string){
 if(!sourceFreeDraftRequest(input)||!/ghi chú/iu.test(input.request)||/thời gian thực|đồng bộ|real.?time|lợi ích|hiệu quả|tác động/iu.test(input.request))return{text,removed:0};
 let removed=0;
 const updated=[...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(text)].map(({segment})=>{
  const match=/^(.*?)(?:,?\s+)(?:để|nhằm)\s+[^.!?\r\n]*thời gian thực[^.!?\r\n]*([.!?])(\s*)$/iu.exec(segment);
  if(!match||!/ghi chú.{0,20}(?:được )?cập nhật.{0,30}khi có.{0,25}thông tin mới/iu.test(match[1]!))return segment;
  removed++;return match[1]!.trimEnd()+match[2]+match[3];
 }).join('');
 return{text:updated,removed};
}

/** Narrow editing signals for source-free AI prose, not a style score or a
 * semantic verdict. Author source and phrases requested by the user are exempt. */
export function vagueNoteDraftIssues(input:ProviderInput,text:string){
 if(!sourceFreeDraftRequest(input)||!/ghi chú/iu.test(input.request))return [];
 const essayGuidance=/tiểu luận/iu.test(input.request)&&/đọc|tài liệu/iu.test(input.request);
 const asksForExample=/ví dụ|minh họa|tình huống/iu.test(input.request);
 const vague=[...text.matchAll(/hệ thống tổng thể|duy trì tính liên tục|lập trình thói quen|phát huy tiềm năng/giu)].map(m=>m[0]).filter(term=>!input.request.toLocaleLowerCase('vi').includes(term.toLocaleLowerCase('vi')));
 const issues=vague.length?['NOTE_SPECIFICITY: Làm rõ '+[...new Set(vague)].join(', ')+': nêu đối tượng hoặc thao tác cụ thể gắn với yêu cầu, không thêm kết quả thực nghiệm và không lặp lại câu trước.']:[];
 if(!/ngôi thứ nhất|tự thuật|nhật ký|nhập vai/iu.test(input.request)&&/(?<![\p{L}\p{M}])(?:tôi|mình)\s+(?:thường|đã|ghi|chọn|ưu tiên|không cần|sẽ)/iu.test(text))issues.push('NOTE_UNREQUESTED_NARRATOR: Không tự kể trải nghiệm hay hành động của người viết bằng ngôi tôi khi người dùng yêu cầu hướng dẫn chung; viết gợi ý cho người đọc.');
 for(const {segment} of new Intl.Segmenter('vi',{granularity:'sentence'}).segment(text)){
  const s=segment.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
  if(essayGuidance&&!asksForExample&&!/đặt câu hỏi cho người đọc|kết (?:đoạn|bài) bằng câu hỏi/iu.test(input.request)&&/^(?:lam the nao|bang cach nao|vi sao|tai sao|lieu (?:co|mot))\b[^?]*\?\s*$/u.test(s.trim())){
   issues.push('NOTE_STRAY_QUESTION: Viết tiếp bằng một việc người đọc có thể làm. Bỏ câu hỏi đứng riêng làm lạc mạch hoặc kéo dài phần hướng dẫn.');
  }
  if(essayGuidance&&!asksForExample){
   const newEssayTopic=/(?:ví dụ|chẳng hạn|giả sử|nếu).{0,35}(?:tiểu luận|bài viết).{0,25}(?:bàn về|viết về|nói về|xoay quanh)/iu.test(segment);
   const prescribedQuestion=/(?:tiểu luận|bài viết) (?:cần|sẽ|phải) trả lời\s*:\s*[^?]{8,}\?/iu.test(segment);
   const inventedPassage=/(?:đoạn|tài liệu) (?:nói|bàn|viết) về/iu.test(segment)&&/[“‘"']/u.test(segment);
   const inventedNoteTopic=/(?:ví dụ|chẳng hạn)\s*[:,]?\s*(?:nếu )?(?:ghi chú về|đoạn (?:nói|bàn|viết) về)\s/iu.test(segment);
   if(newEssayTopic||prescribedQuestion||inventedPassage||inventedNoteTopic)issues.push('NOTE_NEW_EXAMPLE: Đề bài chưa đưa chủ đề hoặc nội dung tài liệu. Minh họa cách đặt nhãn hay bố trí ghi chú, giữ phần nói về tài liệu và tiểu luận ở phạm vi chung.');
  }
  if(essayGuidance&&/(?:dem (?:tu|so tu)|don vi tach bang khoang trang|tu ghep tieng viet de dem)/u.test(s))issues.push('NOTE_DRAFT_INSTRUCTIONS: Giữ hướng dẫn ghi chú và bỏ chỉ dẫn kỹ thuật về cách đếm từ của bài trả lời.');
  if(essayGuidance&&/\b(?:chia|tach) (?:tai lieu|doan van) goc (?:ra )?(?:thanh|lam) hai phan\b/u.test(s))issues.push('NOTE_RECORDING_LOCATION: Chia phần trên trang ghi chú để tách ý tác giả và nhận xét. Giữ đoạn văn trong tài liệu làm căn cứ đối chiếu.');
  if(essayGuidance&&/chi (?:nen )?(?:dung|su dung|chon|giu).{0,60}ghi chu.{0,45}(?:va co nhan xet|co nhan xet moi|co nhan xet ro rang)/u.test(s)){
   issues.push('NOTE_REQUIRED_COMMENT: Nhận xét riêng là một phần có thể thêm khi cần. Chọn theo câu hỏi của bài và kiểm tra căn cứ khi dùng khẳng định, không buộc mọi ghi chú được chọn phải có nhận xét.');
  }
  if(essayGuidance&&/khong tu ket luan hay danh gia(?=\s*[.!?]|\s*$)/u.test(s)){
   issues.push('NOTE_JUDGMENT_SCOPE: Chỉ tránh gán đánh giá riêng cho tác giả. Người đọc vẫn có thể ghi cách hiểu, câu hỏi hoặc nhận xét ở phần riêng.');
  }
  if (essayGuidance && forbidsRecordingUncheckedNotes(s)) {
   issues.push('NOTE_RECORDING_SCOPE: Có thể lưu và đánh dấu ý, câu hỏi hoặc nhận xét chưa kiểm chứng để tìm căn cứ và đối chiếu sau. Điều kiện có đủ căn cứ áp dụng khi muốn dùng một khẳng định làm luận cứ. Viết như hai việc nối tiếp nhau và giữ điều kiện ở bước dùng luận cứ.');
  }
  if(essayGuidance&&!/mọi ghi chú|mỗi ghi chú|tất cả ghi chú/iu.test(input.request)&&/^(?:moi|tat ca (?:cac )?) ghi chu (?:deu )?(?:phai|bat buoc) co (?:vi tri nguon|so trang)/u.test(s)){
   issues.push('NOTE_SOURCE_LOCATION_SCOPE: Ghi vị trí để tìm lại ý trích hoặc diễn giải từ nguồn. Câu hỏi và nhận xét riêng có thể ghi ở mục riêng, kể cả khi chưa xác định được đoạn nguồn.');
  }
  const replacesEvidence=essayGuidance&&/\b(?:nguon|can cu|bang chung)\b.{0,40}(?:chi ho tro mot phan|khong du|chua du).{0,75}\b(?:thay(?: the)? bang (?:suy luan|suy nghi|y kien) ca nhan|hoac them vi du minh hoa)/u.test(s)
   &&!/\bkhong (?:nen |duoc )?thay(?: the)? bang/u.test(s);
  if(replacesEvidence||/(?:can cu|bang chung) hoac (?:dieu kien|nhan chua xac minh)/u.test(s)&&/duoc dung|lam luan cu|du de|du can cu/u.test(s))issues.push('NOTE_EVIDENCE_SUBSTITUTION: Khi đoạn nguồn chỉ hỗ trợ một phần, giới hạn nhận định theo phần có căn cứ. Nếu phát triển suy luận riêng, trình bày rõ đó là suy luận và căn cứ nào hỗ trợ.');
  const quotes=[...segment.matchAll(/"([^"\r\n]+)"|“([^”\r\n]+)”|'([^'\r\n]+)'|‘([^’\r\n]+)’/gu)].map(match=>(match[1]??match[2]??match[3]??match[4]!).trim());
  const labelsOnly=quotes.length>0&&quotes.every(quote=>
   /^(?:nguồn|ý nguồn|nhận xét|suy nghĩ cá nhân|ý tác giả)$/iu.test(quote)
   ||/^(?:tác giả (?:nói rằng|cho rằng|viết rằng|nêu rằng)|tôi (?:nghĩ rằng|hiểu rằng|không hiểu vì|còn băn khoăn về))\s*(?:\.{3}|…)$/iu.test(quote));
  if(!labelsOnly&&/(?:tác giả|tài liệu).{0,60}(?:trình bày|nêu|viết|cho rằng|nói).{0,80}['“"‘]/iu.test(segment))issues.push('NOTE_INVENTED_ATTRIBUTION: Chưa có tài liệu để trích lời hoặc nêu ví dụ như quan điểm tác giả; nói cách ghi/đối chiếu thay vì tạo nội dung nguồn.');
  if(/(?:ghi chu|nhan xet).{0,100}khong can(?: thiet)?(?: phai)?.{0,25}chinh xac/u.test(s))issues.push('NOTE_ACCURACY_WAIVER: Ghi ngắn không cho phép sai ý nguồn; đánh dấu nội dung chưa chắc để đối chiếu, không miễn yêu cầu chính xác cho toàn bộ ghi chú.');
  if(/(?:nhan xet|suy nghi|y kien).{0,65}khong can (?:phai )?(?:co )?(?:bang chung|can cu)/u.test(s))issues.push('NOTE_EVIDENCE_SCOPE: Không miễn căn cứ cho mọi nhận xét; phân biệt câu hỏi/giả thuyết với khẳng định dùng làm luận cứ, ghi rõ điều cần đối chiếu.');
  if(essayGuidance&&/(?:nhan dinh|khang dinh|luan cu).{0,110}khong can (?:them )?(?:chung minh|bang chung|can cu)/u.test(s))issues.push('NOTE_EVIDENCE_SCOPE: Khi dùng nhận định làm luận cứ, giải thích căn cứ liên quan. Đừng miễn bước đó chỉ vì ghi chú có nguồn hoặc được mô tả là có cơ sở.');
  if(essayGuidance&&/dung ghi chu.{0,50}khong dung de viet (?:bai|tieu luan)/u.test(s))issues.push('NOTE_EVIDENCE_SCOPE: Ghi chú đã được đối chiếu có thể dùng khi viết. Nêu bước chọn và kiểm tra trước khi đưa nhận định vào bài.');
  if(/(?:y cua tac gia|thong tin (?:trong|tu)|noi dung (?:trong|tu)).{0,100}co the kiem chung/u.test(s)&&!/(?<![\p{L}\p{M}])nếu(?=\s)/iu.test(segment)&&!/\b(?:chua|can kiem tra|co kiem chung duoc hay khong)\b/u.test(s))issues.push('NOTE_UNVERIFIED_SOURCE: Chưa có nguồn để kết luận nội dung kiểm chứng được; hướng dẫn tìm căn cứ hoặc ghi điều chưa kiểm tra thay vì xác nhận thay nguồn.');
  if(/khong can tach y chinh|tranh sao chep nguyen van/u.test(s)&&!/neu|khi trich|trong truong hop/u.test(s))issues.push('NOTE_UNREQUESTED_PROHIBITION: Không tự cấm tách ý chính/phụ hoặc trích nguyên văn; nêu lựa chọn phù hợp mục đích và giữ dấu vết nguồn.');
  if(/(?:y|noi dung|quan diem) cua tac gia (?:thuong|luon).{0,80}(?:ro rang|neu ro|logic|trung lap|co cau truc)/u.test(s))issues.push('NOTE_UNSPECIFIED_SOURCE_CLAIM: Chưa có văn bản để kết luận ý tác giả thường rõ ràng, trung lập hoặc có cấu trúc; chỉ đề xuất cách đọc và đối chiếu.');
  if(/(?:thong tin|noi dung) (?:trong van ban|tu tai lieu|cua tac gia).{0,90}(?:khong phai|khong phan anh).{0,35}(?:cam xuc|chu quan|y kien|cam nhan)/u.test(s))issues.push('NOTE_SOURCE_NOT_FACT: Phân biệt ai nêu ý không chứng minh nội dung nguồn khách quan hoặc không có cảm xúc/đánh giá; tài liệu có thể chứa ý kiến của tác giả. Chỉ nói cách ghi nguồn và nhận xét.');
  if(/(?:tac gia|tai lieu) (?:chi|luon) (?:trinh bay|neu|dua ra|cung cap).{0,75}(?:da (?:duoc )?(?:xac lap|xac nhan|kiem chung)|su that|da biet la dung)/u.test(s))issues.push('NOTE_UNSPECIFIED_SOURCE_CLAIM: Chưa có tài liệu để khẳng định nội dung tác giả nêu đã được xác lập. Đề xuất cách đánh dấu ý của tác giả và cách đối chiếu khi dùng làm luận cứ.');
  const restrictedComment=/(?:nhan xet|suy nghi|ghi chu) ca nhan chi (?:duoc|nen).{0,25}(?:khi|neu)/u.test(s)
   ||essayGuidance&&(/(?:ghi|viet) (?:lai )?(?:nhan xet|suy nghi).{0,45}chi khi co (?:can cu|bang chung)/u.test(s)
    ||/(?:nhan xet|suy nghi|y kien)(?: ca nhan| rieng)?.{0,100}\bchi (?:ghi |viet )?(?:khi|neu) co (?:(?:phan ung|nhan dinh|y kien|suy nghi|ly do|muc dich) (?:ca nhan )?(?:ro rang|manh)|cam nhan thuc te)/u.test(s)
    ||/ghi chu ca nhan (?:nen|phai) xuat phat tu cam nhan truc tiep/u.test(s)
    ||/moi ghi chu (?:nen|phai) phan anh (?:mot )?cam nhan (?:thuc te|cu the)/u.test(s)
    ||/^\s*moi muc (?:ghi chu )?phai (?:phan anh|the hien) mot nhan dinh cu the/u.test(s)
    ||/^\s*chi (?:ghi|viet)(?: lai)? khi co gia tri phan anh tu duy/u.test(s));
  const bansAllComments=essayGuidance&&(
   /ghi chu chi (?:luu|ghi)(?: lai)? (?:y|noi dung|loi).{0,40}tac gia.{0,32}khong (?:them|ghi|viet) (?:nhan xet|suy nghi)/u.test(s)
   ||/(?:cau hoi|danh gia|nhan xet|suy nghi).{0,45}khong (?:duoc|nen) (?:dua|ghi) vao ghi chu\s*[.!?]?\s*$/u.test(s)
   ||/\bkhong ghi (?:lai )?neu chua (?:co )?phan ung\b/u.test(s)
   ||(/\bneu chi la suy doan\s*,\s*(?:nen )?(?:loai bo|bo qua)/u.test(s)&&!/luan cu|dua vao (?:bai|lap luan)/u.test(s))
   ||/^\s*(?:dieu kien ap dung\s*:\s*)?chi (?:ghi(?: chu)?|luu)(?: lai)? khi (?:co gia tri|noi dung co tinh chat gay tranh cai)/u.test(s));
  if(!/điều kiện bắt buộc|quy định|chỉ khi|không ghi nhận xét/iu.test(input.request)&&(restrictedComment||bansAllComments))issues.push('NOTE_EXCLUSIVE_ADVICE: Câu hỏi hoặc suy nghĩ còn bỏ ngỏ vẫn có chỗ trong ghi chú. Xác định căn cứ khi biến một nhận định thành luận cứ.');
  if(/(?:moi|tat ca).{0,30}(?:phan bien|gia thuyet|nhan xet).{0,35}(?:phai|bat buoc).{0,40}chua xac minh/u.test(s)&&!/(?<![\p{L}\p{M}])nếu(?=\s)|khi chưa/iu.test(segment))issues.push('NOTE_UNIVERSAL_REVIEW_STATUS: Không tự gắn trạng thái chưa xác minh cho mọi phản biện hoặc giả thuyết; chỉ đánh dấu điều thực sự chưa được đối chiếu.');
  if(/thoi gian thuc/u.test(s)&&!/thoi gian thuc|real.?time/iu.test(input.request.normalize('NFD').replace(/\p{M}/gu,'')))issues.push('NOTE_UNSPECIFIED_REALTIME: Cập nhật ghi chú không chứng minh thuộc tính thời gian thực; giữ thao tác, không thêm đặc tính kỹ thuật chưa được cung cấp.');
  if(/(?:viec|qua trinh|ket qua).{0,45}(?:sap xep|tim lai|tra cuu)/u.test(s)&&/(?:khong phai|khong (?:he )?(?:phu thuoc|lien quan)).{0,35}(?:thoi quen|cach (?:ghi|viet|to chuc))/u.test(s))issues.push('NOTE_ROLE_SCOPE: Không gán toàn bộ việc sắp xếp/tìm lại cho công cụ rồi phủ nhận vai trò cách ghi chép. Chỉ sự tồn tại của tính năng không do thói quen quyết định; nội dung ghi chú và cách dùng vẫn là vấn đề riêng.');
  if(/(?:ket qua|hieu qua).{0,35}phu thuoc hoan toan.{0,60}(?:thoi quen|cach|to chuc|nguoi viet)/u.test(s))issues.push('NOTE_ROLE_SCOPE: Không quy toàn bộ kết quả tra cứu cho cách ghi chép khi không có bằng chứng loại trừ vai trò tính năng, nội dung hoặc các điều kiện khác.');
  if(/(?:phan hoi|tim kiem|tim lai|tra cuu).{0,15}nhanh/u.test(s)&&!/(?:khong|chua).{0,30}(?:ket luan|chung minh|bao dam|dam bao)|chua do/u.test(s))issues.push('NOTE_UNSUPPORTED_SPEED: Chưa đo tốc độ. Giả định có tìm kiếm không chứng minh phản hồi nhanh; chỉ mô tả phép tra cứu, không thêm đánh giá tốc độ.');
  if(/(?:giu (?:nguyen )?|duy tri |bao toan |dam bao |nang cao )(?:.{0,25})(?:tinh chan thuc|do chinh xac|tinh chinh xac|do tin cay)/u.test(s)&&!/(?:khong|chua).{0,35}(?:chung minh|bao dam|dam bao|ket luan)|khong dong nghia/u.test(s))issues.push('NOTE_UNSUPPORTED_OUTCOME: Cách tổ chức hoặc ghi ngay không chứng minh dữ liệu chân thực/chính xác. Giữ thao tác hữu ích, nêu việc đối chiếu cần làm, không khẳng định chất lượng dữ liệu đã được bảo toàn.');
 }
 return [...new Set(issues)];
}

function forbidsRecordingUncheckedNotes(sentence: string) {
 const conditionalBan=/\b(?:neu|khi)\b[^,;.!?]{0,45}\b(?:chua (?:duoc )?(?:kiem chung|doi chieu|xac minh|co can cu)|khong (?:thay )?du (?:can cu|bang chung))[^,;.!?]*[,;]\s*(?:thi )?(?:khong (?:nen |duoc )?|tranh )(?:ghi|luu)(?: lai)?\s*(?:[.!?]|$)/u;
 const shortConditionBan=/^\s*neu (?:khong|thieu|chua du)\s*[,;]\s*khong (?:nen )?(?:ghi|luu)(?: lai)?\s*(?=[.!?]|hoac\b|$)/u;
 if(conditionalBan.test(sentence)||shortConditionBan.test(sentence))return true;
 // Stay within a clause so a later correction cannot hide an earlier ban.
 return sentence.split(/[,;:–—]/u).some(clause => {
  const bansRecording = /\b(?:tranh |khong (?:nen |duoc )?)(?:ghi|luu)(?: lai)?\b/u.test(clause);
  const permitsOnlyVerified = /\bchi (?:nen |duoc )?(?:ghi|luu)(?: lai)?\b.{0,60}\b(?:khi|neu) (?:da |co )?(?:can cu|bang chung|doi chieu|xac minh|kiem chung)\b/u.test(clause);
  const permitsOnlyCheckable = /\bchi (?:ghi|luu|viet)(?: lai)? (?:nhung )?(?:dieu|y|noi dung).{0,15}co the (?:kiem tra|kiem chung|xac minh)\b/u.test(clause);
  const permitsOnlyReliable = /\bchi (?:nen )?(?:ghi|luu)(?: lai)? (?:nhung )?(?:doan|phan|dieu|y|noi dung).{0,25}\b(?:co tinh xac thuc cao|da (?:duoc )?(?:xac minh|kiem chung)|co the dung sau khi doc ky)\b/u.test(clause);
  const permitsOnlyArgument = /\bchi (?:ghi|luu)(?: lai)? (?:khi|neu) (?:thay )?co the (?:dung|dua vao) (?:lam )?(?:luan cu|lap luan)\b/u.test(clause);
  const uncheckedContent = /\b(?:chua|khong) (?:duoc )?(?:kiem chung|kiem tra|doi chieu|xac minh|co can cu|co bang chung)\b/u.test(clause);
  const assertionScope = /\b(?:nhu (?:la )?(?:mot )?(?:su that|du kien|luan cu|khang dinh|ket luan)|lam (?:luan cu|bang chung)|vao (?:bai|tieu luan|lap luan))\b/u.test(clause);
  const requiresEvidenceBeforeChecking = /\bdoi chieu\b.{0,85}\bchi (?:duoc |nen )?(?:thuc hien )?khi (?:da )?co (?:can cu|bang chung)\b/u.test(clause);
  const requiresEvidenceForAllNotes = /\b(?:moi|tat ca) (?:cac )?ghi chu (?:deu )?(?:phai|bat buoc) co (?:can cu|bang chung)\b/u.test(clause);
  if(permitsOnlyArgument)return true;
  return (permitsOnlyVerified || permitsOnlyCheckable || permitsOnlyReliable || bansRecording && uncheckedContent
   || requiresEvidenceBeforeChecking || requiresEvidenceForAllNotes) && !assertionScope;
 });
}
