import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,open,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {freemem} from 'node:os';
import {fitLogistic,predictLogit,sigmoid,type Logistic} from '../arsm/learning.js';
import {routeTasks,isStandaloneAssistantFollowup,isStandaloneAssistantRequest} from '@converge/shared';
type Label='GENERAL'|'CONTINUE'|'DOCUMENT'|'CLARIFY';
type Prior='general'|'document'|'none';
type Row={id:string;family:string;split:'train'|'calibration'|'development'|'test';day:number;request:string;prior:Prior;previous:string;label:Label;humanReviewed:false};
const labels:Label[]=['GENERAL','CONTINUE','DOCUMENT','CLARIFY'];
// Each family has multiple contexts when the same utterance is ambiguous.
// Prior and previous are observable application state, not annotation labels.
const rows:Row[]=[];
const add=(split:Row['split'],family:string,day:number,request:string,variants:[Prior,string,Label][])=>variants.forEach(([prior,previous,label],i)=>rows.push({id:family+'/'+i,family,split,day,request,prior,previous,label,humanReviewed:false}));
const t=(family:string,request:string,variants:[Prior,string,Label][],day=1)=>add('train',family,day,request,variants);
const e=(split:'calibration'|'development'|'test',family:string,request:string,variants:[Prior,string,Label][])=>add(split,family,1,request,variants);
const g=(p:string):[Prior,string,Label]=>['general',p,'CONTINUE'];
const d=(p:string):[Prior,string,Label]=>['document',p,'DOCUMENT'];
const n: [Prior,string,Label]=['none','','CLARIFY'];
const a: [Prior,string,Label]=['none','','GENERAL'];
t('tr-short','Rút ngắn lại',[g('Viết lời chúc sinh nhật'),d('Tóm tắt phần kết quả'),n]);
t('tr-translation','Chuyển sang tiếng Pháp',[g('Viết thư mời bằng tiếng Việt'),d('Dịch đoạn đã chọn sang tiếng Anh'),n]);
t('tr-subject','Còn mùa hè?',[g('Miêu tả mùa xuân'),n]);
t('tr-explain','Giải thích ý thứ ba',[g('Liệt kê ba lợi ích của đọc sách'),d('Trích các ý chính từ báo cáo'),n]);
t('tr-format','Đổi sang dạng danh sách',[g('Viết đoạn văn về bảo vệ môi trường'),d('Tóm tắt chương 1'),n]);
t('tr-state','Nếu bớt thêm 2 thì còn mấy?',[g('Có 15 mẫu, loại 3 mẫu; còn 12'),d('Đọc bảng số mẫu còn lại'),n]);
t('tr-style','Trang trọng hơn nhé',[g('Soạn lời mời họp'),d('Viết lại đoạn đang chọn'),n]);
t('tr-ambiguous','Làm phần đó đi',[n,['general','Xin chào','CLARIFY'],['document','Đã tìm thấy hai đoạn khác nhau','CLARIFY']]);
t('tr-knowledge','Tại sao bộ nhớ đệm giúp tăng tốc?',[a,['document','Tóm tắt tài liệu','GENERAL']]);
t('tr-code','Cho ví dụ Python về danh sách',[a,['general','Mô tả cảnh biển','GENERAL']]);
t('tr-letter','Soạn một thư xin phép nghỉ học',[a,['document','Tìm thông tin chương 3','GENERAL']]);
t('tr-greeting','Chào buổi tối, bạn khỏe không?',[a,['document','Đọc bảng số liệu','GENERAL']]);
t('tr-summary','Tóm tắt tài liệu đang mở',[d('Trích nội dung'),['general','Viết về cây xanh','DOCUMENT'],['none','','DOCUMENT']]);
t('tr-extract','Trích nguyên văn phần giới hạn của báo cáo',[['none','','DOCUMENT'],['general','Giải thích JavaScript','DOCUMENT']]);
t('tr-select','Dịch đoạn đang bôi đen sang tiếng Hàn',[['none','','DOCUMENT'],['general','Viết email','DOCUMENT']]);
t('tr-compare','Đối chiếu số liệu ở hai chương của bản thảo',[['none','','DOCUMENT'],['general','Cho ví dụ CRDT','DOCUMENT']]);
t('tr-create-doc','Viết thêm vào vùng chọn',[['none','','DOCUMENT'],['general','Viết lời cảm ơn','DOCUMENT']]);
t('tr-merge','Hợp nhất nhánh nguồn vào nhánh đích',[['none','','DOCUMENT'],['general','Giải thích xung đột','DOCUMENT']]);
t('tr-new-topic','Giải thích thuật toán tìm kiếm nhị phân',[a,['document','Tóm tắt báo cáo','GENERAL']]);
t('tr-hypothetical','Giả sử hai tác giả đề xuất hai hạn nộp khác nhau, có nên tự chọn một bên?',[a,['document','Đọc kết luận','GENERAL']]);
t('tr-correction','Không phải 7 mà là 9, tính lại giúp tôi',[g('Tính tổng số mẫu'),d('Đọc số liệu trong bảng'),n]);
t('tr-example','Cho thêm một ví dụ khác',[g('Giải thích cơ chế khóa'),d('Trích ví dụ từ tài liệu'),n]);
t('tr-refer','Nói rõ hơn về cái thứ hai',[g('Hai phương án thiết kế'),d('Hai luận điểm trong tài liệu'),n]);
t('tr-missing','Thay cái kia hộ mình',[n,['general','Chào bạn','CLARIFY']]);
// Round two: new scenario families for failure categories, not copied diagnostic rows.
t('tr-r2-format','Trình bày bằng các ý riêng biệt',[g('Giải thích các ưu điểm của đọc sách'),d('Tóm lược phần mục tiêu'),n]);
t('tr-r2-language','Chuyển nội dung vừa trả lời sang tiếng Trung',[g('Mẫu đoạn giới thiệu'),d('Tóm tắt phương pháp'),n]);
t('tr-r2-ref','Làm rõ nhận xét cuối cùng',[g('Ba nhận xét về học nhóm'),d('Ba nhận xét về bản báo cáo'),n]);
t('tr-r2-general-why','Vì sao cần sao lưu dữ liệu thường xuyên?',[a,['document','Đọc phần thiết kế','GENERAL'],['general','Viết thư mời','GENERAL']]);
t('tr-r2-general-create','Hãy sáng tác một truyện ngắn về sự kiên trì',[a,['document','Trích kết quả','GENERAL']]);
t('tr-r2-general-genre','Làm thơ ca ngợi cảnh núi rừng',[a,['document','Tóm lược chương hai','GENERAL']]);
t('tr-r2-general-technical','Cho tôi biết SQL hoạt động như thế nào',[a,['document','Đọc bảng số liệu','GENERAL']]);
t('tr-r2-document-find','Tìm phương pháp lấy mẫu trong phần thực nghiệm của tài liệu',[['none','','DOCUMENT'],['general','Kể chuyện','DOCUMENT']]);
t('tr-r2-document-quote','Trích đoạn nêu mục đích trong chương mở đầu',[['none','','DOCUMENT'],['general','Soạn email','DOCUMENT']]);
t('tr-r2-document-select','Sửa cách diễn đạt ở câu hiện được bôi đen',[['none','','DOCUMENT'],['general','Giải thích Java','DOCUMENT']]);
t('tr-r2-ambiguous','Cứ làm vậy đi',[n,['general','Xin chào','CLARIFY'],['document','Hai đề xuất chưa được chọn','CLARIFY']]);
t('tr-r2-state','Cập nhật lại số lượng theo thông tin mới vừa cung cấp',[g('Bài toán số lượng'),d('Số liệu trong bảng'),n]);
// Round three: diverse phrasing, contrastive document/standalone meanings,
// and explicit references. No development/holdout utterance copied.
t('tr-r3-bullets','Liệt kê phần vừa trả lời bằng các dấu đầu dòng',[g('Nêu lợi ích của luyện tập'),d('Tóm tắt mục đích nghiên cứu'),n]);
t('tr-r3-translate','Chuyển lời giải vừa nêu thành tiếng Anh',[g('Giải thích thuật toán'),d('Trích đoạn phương pháp'),n]);
t('tr-r3-translate-pronoun','Dịch nội dung ấy sang tiếng Hàn',[g('Mẫu lời chào'),d('Trích câu trong tài liệu'),n]);
t('tr-r3-why','Vì sao phải phân chia chương trình thành các hàm?',[a,['document','Đọc bảng kết quả','GENERAL'],['general','Soạn email','GENERAL']]);
t('tr-r3-concept','Vì sao chuẩn hóa giúp tránh dữ liệu dư thừa?',[a,['document','Trích phần giới hạn','GENERAL']]);
t('tr-r3-general-creative','Sáng tác vài câu thơ về cơn mưa',[a,['document','Đọc phương pháp','GENERAL']]);
t('tr-r3-general-story','Kể chuyện về một chuyến đi xa',[a,['document','Phân tích dữ liệu','GENERAL']]);
t('tr-r3-general-poetry','Viết bài thơ ngắn ca ngợi tình mẹ',[a,['document','Đọc phần kết luận','GENERAL']]);
t('tr-r3-find','Tìm yêu cầu nghiệm thu ở phần cuối của bản thảo',[['none','','DOCUMENT'],['general','Giải thích HTTP','DOCUMENT']]);
t('tr-r3-numbered-section','Đọc mục 3.1 và lấy các điều kiện áp dụng',[['none','','DOCUMENT'],['general','Hỏi kiến thức lập trình','DOCUMENT']]);
t('tr-r3-selected','Chỉnh câu văn hiện đang được đánh dấu',[['none','','DOCUMENT'],['general','Viết mẫu thư','DOCUMENT']]);
t('tr-r3-edit','Hãy sửa nội dung ở phần văn bản đã chọn',[['none','','DOCUMENT'],['general','Kể chuyện','DOCUMENT']]);
t('tr-r3-correction','Không đúng, số ban đầu là 32, hãy tính lại',[g('Tính lượng hàng còn lại'),d('Đối chiếu bảng số liệu'),n]);
t('tr-r3-order','Giải thích nhận định thứ hai bạn đã đưa ra',[g('Nêu ba nguyên nhân'),d('Trích các luận điểm'),n]);
t('tr-r3-independent-docword','Giải thích tài liệu kỹ thuật là gì và thường dùng để làm gì',[a,['document','Đọc bảng','GENERAL']]);
t('tr-r3-independent-selection','Vì sao trình soạn thảo cần hỗ trợ vùng chọn?',[a,['document','Tóm tắt báo cáo','GENERAL']]);
t('tr-r3-ambiguous','Cái đó sửa được chưa',[n,['general','Chào buổi sáng','CLARIFY'],['document','Có nhiều đề xuất chưa chọn','CLARIFY']]);
// Round four: broaden question forms and distinguish prior social exchanges.
t('tr-r4-howto','Bạn hướng dẫn tôi cách tạo khóa SSH nhé',[a,['document','Đọc phần triển khai','GENERAL']]);
t('tr-r4-compare-general','Nêu điểm giống và khác nhau giữa mảng và danh sách liên kết',[a,['document','Đọc phần phương pháp','GENERAL']]);
t('tr-r4-explain','Mình chưa hiểu khái niệm tính nhất quán cuối cùng',[a,['document','Tóm tắt nội dung','GENERAL']]);
t('tr-r4-poetry','Sáng tác thể thơ bốn chữ về buổi sáng',[a,['document','Kiểm tra tài liệu','GENERAL']]);
t('tr-r4-message','Soạn tin nhắn báo rằng tôi không thể tham dự buổi họp',[a,['document','Đọc biên bản','GENERAL']]);
t('tr-r4-why-math','Tại sao phép chia cho số không không được xác định?',[a,['general','Viết đoạn văn về cây xanh','GENERAL']]);
t('tr-r4-hypothetical','Giả sử một thành viên chỉ được xem bản nháp thì có quyền xóa không?',[a,['document','Đọc phần quyền hạn','GENERAL']]);
t('tr-r4-appendix','Đọc phụ lục để xác định các công cụ được liệt kê',[['none','','DOCUMENT'],['general','Hỏi kiến thức chung','DOCUMENT']]);
t('tr-r4-inconsistency','Tìm điểm không nhất quán giữa kết luận và phần khảo sát',[['none','','DOCUMENT'],['general','Viết bài thơ','DOCUMENT']]);
t('tr-r4-unaccented','giai thich phan 3 cua ban thao dang mo',[['none','','DOCUMENT'],['general','Hỏi về SQL','DOCUMENT']]);
t('tr-r4-social-ambiguous','Làm tiếp theo cách ấy nhé',[n,['general','Xin chào bạn','CLARIFY'],['general','Viết đoạn giới thiệu rồi đưa ra cách rút gọn','CONTINUE']]);
t('tr-r4-social-thanks','Cứ tiếp tục như vậy',[n,['general','Cảm ơn bạn','CLARIFY'],['general','Viết từng phần của dàn ý','CONTINUE']]);
t('tr-r4-unresolved','Chọn giúp mình bản đó',[n,['general','Xin chào','CLARIFY'],['document','Hai bản đối nghịch chưa xác định đối tượng','CLARIFY']]);
t('tr-r4-no-referent','Còn ý kế tiếp?',[g('Danh sách năm đề xuất cải tiến'),d('Các luận điểm trong chương 2'),n]);
t('tr-r4-ellipsis','Tiếp tục phần còn lại',[g('Viết hai phần trong dàn bài đã thống nhất'),d('Đọc lần lượt các mục của tài liệu'),n]);
t('tr-r4-ref-social','Bạn nói tiếp đi',[g('Đang giải thích ba bước cài đặt'),['general','Chúc bạn ngày mới vui vẻ','CLARIFY'],n]);
t('tr-day2-tone','Viết mềm mại hơn',[g('Bản lời cảm ơn'),d('Đề xuất sửa đoạn văn'),n],2);
t('tr-day2-language','Bằng tiếng Đức thì sao?',[g('Mẫu lời chúc'),d('Dịch đoạn trích'),n],2);
t('tr-day3-continue','Mở rộng ý cuối cùng',[g('Dàn ý học tập'),d('Các điểm chính trong báo cáo'),n],3);
t('tr-day3-scope','Còn trong bảng ở chương 4 thì sao?',[['general','So sánh hai công nghệ','DOCUMENT'],['none','','DOCUMENT']],3);
t('tr-day4-fact','Tôi đính chính số gốc là 42, tính lại',[g('Bài toán số mẫu'),d('Số liệu kết quả'),n],4);
t('tr-day4-new','Tư vấn cách chuẩn bị phỏng vấn',[a,['document','Đọc phương pháp','GENERAL']],4);
t('tr-day5-example','Minh họa thêm bằng một tình huống',[g('Giải thích thuật toán'),d('Ví dụ trong bản thảo'),n],5);
t('tr-day5-absence','Cái này là sao nhỉ',[n,['general','Chào bạn','CLARIFY']],5);
t('tr-day6-doc','Lấy câu kết luận đúng nguyên văn trong báo cáo',[['none','','DOCUMENT'],['general','Viết bài thơ','DOCUMENT']],6);
t('tr-day6-general','Cho mình một mẫu thư cảm ơn bằng tiếng Anh',[a,['document','Kiểm tra dữ kiện','GENERAL']],6);
t('tr-day7-ordinal','Nhắc lại lựa chọn đầu tiên',[g('Hai lựa chọn xây dựng hệ thống'),d('Hai phương án trong tài liệu'),n],7);
t('tr-day7-edit','Thay số ở đoạn bôi đen thành 25',[['none','','DOCUMENT'],['general','Tính toán','DOCUMENT']],7);
e('calibration','cal-format','Viết dưới dạng bảng',[g('So sánh ba loại cây'),d('Tóm tắt số liệu'),n]);
e('calibration','cal-elaboration','Bạn giải thích thêm được không?',[g('Khái niệm hệ điều hành'),d('Phân tích chương 2'),n]);
e('calibration','cal-create','Kể một chuyện ngắn về tình bạn',[a,['document','Đọc kết luận','GENERAL']]);
e('calibration','cal-doc','Tìm trong bản thảo các giới hạn thử nghiệm',[['none','','DOCUMENT'],['general','Chào bạn','DOCUMENT']]);
e('calibration','cal-correct','Đổi lại thành 6 rồi tính tiếp',[g('Bài toán mua hàng'),d('Bảng số liệu'),n]);
e('calibration','cal-vague','Bạn làm cái ấy đi',[n,['general','Cảm ơn','CLARIFY']]);
e('development','dev-bullet','Chuyển câu trả lời thành gạch đầu dòng',[g('Giải thích lợi ích của thể thao'),d('Tóm lược báo cáo'),n]);
e('development','dev-topic','Thế còn con chim?',[g('Miêu tả con cá'),n]);
e('development','dev-language','Dịch nó sang tiếng Nhật',[g('Lời giới thiệu bản thân'),d('Trích đoạn trong văn bản'),n]);
e('development','dev-why','Vì sao phải chuẩn hóa cơ sở dữ liệu?',[a,['document','Tóm tắt kết luận','GENERAL']]);
e('development','dev-poem','Hãy làm bài thơ về quê hương',[a,['document','Kiểm tra số liệu','GENERAL']]);
e('development','dev-doc','Tìm điều kiện được nêu ở mục 2.3 trong báo cáo',[['none','','DOCUMENT'],['general','Viết thư','DOCUMENT']]);
e('development','dev-select','Chỉnh sửa câu đang được chọn cho mạch lạc',[['none','','DOCUMENT'],['general','Trò chuyện','DOCUMENT']]);
e('development','dev-amb','Làm như thế nhé',[n,['general','Chào bạn','CLARIFY']]);
e('development','dev-correction','Không, số đã bán là 8. Tính lại.',[g('Tính hàng còn trong kho'),d('Đọc bảng bán hàng'),n]);
e('development','dev-ordinal','Ý cuối bạn vừa nêu nghĩa là gì?',[g('Ba lý do dùng kiểm thử tự động'),d('Ba ý chính của chương mở đầu'),n]);
e('test','test-shorten','Bớt dài dòng một chút',[g('Mẫu lời xin lỗi'),d('Bản tóm tắt kết quả'),n]);
e('test','test-animal','Nếu là con ngựa thì thế nào?',[g('Mô tả con chó'),n]);
e('test','test-tone','Đổi giọng văn sang thân mật',[g('Soạn thư mời'),d('Viết lại vùng chọn'),n]);
e('test','test-math','Vậy nếu thêm 5 nữa?',[g('Số hàng còn lại là 17'),d('Số mẫu trong báo cáo'),n]);
e('test','test-knowledge','Vì sao cây cần ánh sáng?',[a,['document','Tìm số liệu','GENERAL']]);
e('test','test-creative','Viết lời chúc cho người vừa nhận việc mới',[a,['document','Phân tích bảng','GENERAL']]);
e('test','test-quote','Trích đoạn ghi giới hạn của đề tài đang mở',[['none','','DOCUMENT'],['general','Kể chuyện','DOCUMENT']]);
e('test','test-compare','So sánh số liệu ở phần mở đầu với phần kết luận',[['none','','DOCUMENT'],['general','Giải thích thuật toán','DOCUMENT']]);
e('test','test-vague','Cái lúc nãy cơ',[n,['general','Xin chào','CLARIFY']]);
e('test','test-clarify','Làm nốt giúp mình',[n,['general','Cảm ơn','CLARIFY']]);
e('test','test-explain','Nói kỹ hơn về phương án thứ nhất',[g('So sánh hai cách triển khai'),d('Trích hai phương án trong bản thảo'),n]);
e('test','test-change','Cho ví dụ khác tương tự',[g('Giải thích cách dùng hàm'),d('Nêu ví dụ trong báo cáo'),n]);
const root=fileURLToPath(new URL('./.runtime/continuous-training/dialogue-routing-v1/',import.meta.url));
const start=Date.parse('2026-12-06T08:15:00+07:00'),deadline=Date.parse('2026-12-13T08:15:00+07:00');
const norm=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().replace(/[^a-z0-9]+/gu,' ').trim();
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const read=async(p:string)=>JSON.parse(await readFile(p,'utf8'));
async function atomic(p:string,x:unknown){await writeFile(p+'.tmp',JSON.stringify(x,null,2));await rename(p+'.tmp',p);}
const status=(x:object)=>atomic(resolve(root,'status.json'),{time:new Date().toISOString(),productionPromotion:false,qwenFineTuned:false,...x});
export function validate(data:Row[]){const families=new Map<string,string>(),seen=new Set<string>();for(const r of data){if(families.has(r.family)&&families.get(r.family)!==r.split)throw Error('FAMILY_LEAKAGE');families.set(r.family,r.split);const k=norm(r.request)+'|'+r.prior+'|'+norm(r.previous);if(seen.has(k))throw Error('DUPLICATE_ROW '+r.id);seen.add(k);}}
export function baseline(r:Row):Label{const tasks=routeTasks(r.request);if(isStandaloneAssistantRequest(r.request))return 'GENERAL';if(r.prior==='general'&&isStandaloneAssistantFollowup(r.request))return 'CONTINUE';if(tasks.includes('UNKNOWN'))return 'CLARIFY';return 'DOCUMENT';}
const docRef=/\b(?:tai lieu|ban thao|bao cao|van ban|chuong|muc|bang|nhanh|vung chon|boi den)\b/u;
const cues=[/\b(?:ngan|dai|trang trong|than mat|mem mai|gon|dai dong|chi tiet|mach lac|ro hon)\b/u,/\b(?:dich|chuyen|doi|viet lai|sua|rut|mo rong|nhac lai|noi ky|giai thich them)\b/u,/\b(?:no|cai do|cai kia|cai ay|vua roi|vua neu|luc nay|phan do|y cuoi|thu nhat|thu hai|thu ba|nhu the)\b/u,/^(?:con |the con |vay |neu |khong |khong phai |toi dinh chinh|bang tieng)/u,/\b(?:thi sao|thi the nao|them|tiep|tinh lai|vi du khac|tuong tu)\b/u,docRef,/\b(?:trich|tom tat|tom luoc|doi chieu|so sanh|hop nhat|tim trong|dang mo|dang chon)\b/u,/^(?:xin )?chao|^cam on|^chuc|^ban khoe/u,/\b(?:vi sao|tai sao|thuat toan|python|javascript|kien thuc|tu van)\b/u,/\b(?:soan|viet|ke|lam)\b/u,/\b(?:thu|email|bai tho|cau chuyen|loi chuc|loi cam on|bai van)\b/u,/\b(?:gia su|bao nhieu|co nen|nguoi dung)\b/u,/^(?:lam|sua|thay|thu|cai|giup|xu ly|doi)\b/u];
type Model={vocab:string[];heads:Record<string,Logistic>;margin:number;semantic:boolean};
function grams(s:string){const w=norm(s).split(' '),x=' '+w.join(' ')+' ',f=[...w.map(v=>'w:'+v),...w.slice(1).map((v,i)=>'b:'+w[i]+' '+v)];for(const k of [3,4])for(let i=0;i+k<=x.length;i++)f.push('c:'+x.slice(i,i+k));return new Set(f);}
export function vector(r:Row,m:Model){const f=grams(r.request),x=m.vocab.map(v=>Number(f.has(v))),scale=Math.sqrt(x.reduce((a,b)=>a+b,0))||1,c=cues.map(v=>Number(v.test(norm(r.request)))),prior=[Number(r.prior==='general'),Number(r.prior==='document'),Number(r.prior==='none')],social=Number(/^(?:xin )?chao|^cam on|^xin chao/u.test(norm(r.previous))),dep=Number(c.slice(0,5).some(Boolean));
return [...x.map(v=>4*v/scale),...prior.map(v=>2*v),...(m.semantic?[...c,social,Number(isStandaloneAssistantRequest(r.request)),Number(isStandaloneAssistantFollowup(r.request)),...prior.map(v=>v*dep),...prior.map(v=>v*c[2]!),c[9]!*c[10]!,c[5]!*c[6]!,social*c[12]!,Math.min(1,norm(r.request).split(' ').length/20)].map(v=>2*v):[])];}
export function predict(r:Row,m:Model):Label{const x=vector(r,m),rank=labels.filter(l=>l!=='CONTINUE'||r.prior==='general').map(label=>({label,p:sigmoid(predictLogit(m.heads[label]!,x))})).sort((a,b)=>b.p-a.p);return rank[0]!.p-rank[1]!.p<m.margin?'CLARIFY':rank[0]!.label;}
function measure(data:Row[],fn:(r:Row)=>Label){const result=data.map(r=>({id:r.id,request:r.request,prior:r.prior,expected:r.label,predicted:fn(r)}));return {total:result.length,correct:result.filter(r=>r.expected===r.predicted).length,documentAsGeneral:result.filter(r=>r.expected==='DOCUMENT'&&['GENERAL','CONTINUE'].includes(r.predicted)).length,generalAsDocument:result.filter(r=>['GENERAL','CONTINUE'].includes(r.expected)&&r.predicted==='DOCUMENT').length,ambiguousAsDocument:result.filter(r=>r.expected==='CLARIFY'&&r.predicted==='DOCUMENT').length,errors:result.filter(r=>r.expected!==r.predicted)};}
function fit(train:Row[],cal:Row[],semantic:boolean,reg:number,fixedVocab?:string[]){const df=new Map<string,number>();for(const r of train)for(const g of grams(r.request))df.set(g,(df.get(g)??0)+1);const vocab=fixedVocab??[...df].filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,360).map(([g])=>g),m:Model={vocab,heads:{},margin:0,semantic},xs=train.map(r=>vector(r,m));for(const label of labels){const examples=train.map((r,i)=>({x:xs[i]!,y:Number(r.label===label),family:r.family,category:r.label,sampleId:r.id}));m.heads[label]=fitLogistic(examples,240,.14,reg).model;}const options=[0,.05,.1,.15,.2].map(margin=>({margin,metrics:measure(cal,r=>predict(r,{...m,margin}))})).sort((a,b)=>a.metrics.documentAsGeneral-b.metrics.documentAsGeneral||a.metrics.ambiguousAsDocument-b.metrics.ambiguousAsDocument||b.metrics.correct-a.metrics.correct);m.margin=options[0]!.margin;return{model:m,cal:options[0]!.metrics,reg};}
export type ReviewedDialogueSample={request:string;previous:string;prior:Prior;label:Label};
const minimumReviewed=20,minimumPerLabel=3;
function prepareReviewedDialogue(samples:ReviewedDialogueSample[]){
 const reserved=new Set(rows.map(r=>norm(r.request))),unique=new Map<string,ReviewedDialogueSample>(),conflicts=new Set<string>();
 let reservedRows=0,duplicateRows=0;
 for(const s of samples){if(reserved.has(norm(s.request))){reservedRows++;continue;}const k=norm(s.request)+'|'+s.prior+'|'+norm(s.previous);if(unique.has(k)){duplicateRows++;if(unique.get(k)!.label!==s.label)conflicts.add(k);}else unique.set(k,s);}
 const fresh=[...unique].filter(([k])=>!conflicts.has(k)).map(([,s],i):Row=>({...s,id:'reviewed-'+i,family:'reviewed-'+i,split:'train',day:1,humanReviewed:false}));
 const counts=Object.fromEntries(labels.map(l=>[l,fresh.filter(r=>r.label===l).length]));
 const missingByLabel=Object.fromEntries(labels.map(l=>[l,Math.max(0,minimumPerLabel-counts[l]!) ]));
 const missingCount=Math.max(0,minimumReviewed-fresh.length,Object.values(missingByLabel).reduce((a,b)=>a+b,0));
 return {fresh,quality:{reviewedRows:fresh.length,counts,reservedRows,duplicateRows,conflictingGroups:conflicts.size,minimumReviewed,minimumPerLabel,missingByLabel,missingCount,ready:missingCount===0}};
}
export function inspectReviewedDialogue(samples:ReviewedDialogueSample[]){return prepareReviewedDialogue(samples).quality;}
export function fitReviewedDialogue(samples:ReviewedDialogueSample[]){
 const seed=rows.filter(r=>r.split==='train'&&r.day===1),cal=rows.filter(r=>r.split==='calibration'),dev=rows.filter(r=>r.split==='development');
 const {fresh,quality}=prepareReviewedDialogue(samples),{counts}=quality;
 if(!quality.ready)return {state:'INSUFFICIENT_DATA' as const,reviewedRows:fresh.length,counts,model:null,report:null};
 // Vocabulary comes exclusively from synthetic seeds; no donor text is
 // written to the model vocabulary. Review labels are not semantic gold.
 const base=fit(seed,cal,true,.05);
 // Select regularization on calibration only. Development is reserved for
 // the acceptance gate; the final week holdout remains untouched.
 const candidate=[.05,.15,.01].map(reg=>fit([...seed,...fresh],cal,true,reg,base.model.vocab))
  .sort((a,b)=>a.cal.documentAsGeneral-b.cal.documentAsGeneral||a.cal.generalAsDocument-b.cal.generalAsDocument||a.cal.ambiguousAsDocument-b.cal.ambiguousAsDocument||b.cal.correct-a.cal.correct)[0]!;
 const b=measure(dev,r=>predict(r,base.model)),c=measure(dev,r=>predict(r,candidate.model));
 const accepted=c.correct>b.correct&&c.documentAsGeneral<=b.documentAsGeneral&&c.generalAsDocument<=b.generalAsDocument&&c.ambiguousAsDocument<=b.ambiguousAsDocument;
 const compact=(m:typeof b)=>({total:m.total,correct:m.correct,documentAsGeneral:m.documentAsGeneral,generalAsDocument:m.generalAsDocument,ambiguousAsDocument:m.ambiguousAsDocument});
 return {state:accepted?'DEVELOPMENT_IMPROVED' as const:'NO_MEASURABLE_IMPROVEMENT' as const,reviewedRows:fresh.length,counts,model:accepted?candidate.model:null,report:{baseline:compact(b),candidate:compact(c),scope:'reviewed user contributions plus synthetic seeds; development only; no production promotion'}};
}
export function dataForDay(day:number){return rows.filter(r=>r.split!=='train'||r.day<=day).map(r=>({...r}));}
export async function runDialogueRouting(){
 await mkdir(root,{recursive:true});let lock;try{lock=await open(resolve(root,'worker.lock'),'wx');}catch(e:any){if(e.code==='EEXIST')return;throw e;}
 try{await lock.writeFile(JSON.stringify({pid:process.pid}));validate(rows);
 const cpPath=resolve(root,'checkpoint.json'),cp=await read(cpPath).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});
 const test=rows.filter(r=>r.split==='test');
 if(Date.now()>=deadline){const final=await read(resolve(root,'final-report.json')).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});await status(final??{state:'DEADLINE_REACHED',lastReport:cp?.lastReport??null,finalEvaluation:'NOT_RUN'});return;}
 if(Date.now()>=deadline-30*60000){const finalPath=resolve(root,'final-report.json');const old=await read(finalPath).catch((e:any)=>{if(e.code==='ENOENT')return null;throw e;});if(old){await status(old);return;}if(!cp?.bestModelPath){await status({state:'INSUFFICIENT_DATA',reason:'no research champion'});return;}if(cp.holdoutHash!==hash(test))throw Error('HOLDOUT_CHANGED');const m:Model=await read(cp.bestModelPath);if(hash(m)!==cp.bestModelHash)throw Error('MODEL_CHANGED');const candidate=measure(test,r=>predict(r,m)),base=measure(test,baseline),report={state:'DEADLINE_EVALUATED',targetMet:candidate.correct/candidate.total>=.95&&candidate.documentAsGeneral===0&&candidate.ambiguousAsDocument===0,scope:'authored held-out dialogue families, not independent human benchmark',baseline:base,candidate,holdoutHash:hash(test),modelHash:hash(m),humanReviewed:0,productionPromotion:false,qwenFineTuned:false};await writeFile(finalPath,JSON.stringify(report,null,2),{flag:'wx'});await status(report);return report;}
 if(freemem()<2*1024**3){await status({state:'RESOURCE_LIMIT_REACHED'});return;}
 const day=Math.max(1,Math.min(7,Math.floor((Date.now()-start)/86400000)+1)),train=rows.filter(r=>r.split==='train'&&r.day<=day),cal=rows.filter(r=>r.split==='calibration'),dev=rows.filter(r=>r.split==='development'),dataHash=hash({train,cal,dev}),holdoutHash=hash(test);
 if(cp&&cp.holdoutHash!==holdoutHash)throw Error('HOLDOUT_CHANGED');
 if(cp?.dataHash===dataHash){const last=await read(cp.lastReport);await status({...last,...cp,state:'INSUFFICIENT_DATA',reason:'unchanged corpus; no repeated fit; research champion retained'});return;}
 const begin=performance.now(),fits=[false,true].flatMap(s=>[.01,.05].map(reg=>fit(train,cal,s,reg))).sort((a,b)=>a.cal.documentAsGeneral-b.cal.documentAsGeneral||a.cal.ambiguousAsDocument-b.cal.ambiguousAsDocument||b.cal.correct-a.cal.correct),picked=fits[0]!,base=measure(dev,baseline),candidate=measure(dev,r=>predict(r,picked.model)),previous=cp?.bestDevelopment??base;
 const better=(a:typeof candidate,b:typeof candidate)=>a.correct>b.correct&&a.documentAsGeneral<=b.documentAsGeneral&&a.generalAsDocument<=b.generalAsDocument&&a.ambiguousAsDocument<=b.ambiguousAsDocument;
 if(cp?.bestModelPath){const old:Model=await read(cp.bestModelPath);if(hash(old)!==cp.bestModelHash)throw Error('CHAMPION_HASH_MISMATCH');if(hash(measure(dev,r=>predict(r,old)))!==hash(cp.bestDevelopment))throw Error('CHAMPION_REGRESSION_PROTOCOL_CHANGED');}
 const accepted=better(candidate,base)&&better(candidate,previous),dir=resolve(root,'run-'+Date.now());await mkdir(dir);
 const report={state:accepted?'DEVELOPMENT_IMPROVED':'NO_MEASURABLE_IMPROVEMENT',scope:'four-way dialogue routing on authored synthetic cases; no actual generation/semantic memory improvement measured',trainRows:train.length,trainFamilies:new Set(train.map(r=>r.family)).size,calibrationRows:cal.length,developmentRows:dev.length,developmentFamilies:new Set(dev.map(r=>r.family)).size,holdoutRows:test.length,holdoutHash,modelHash:hash(picked.model),dataHash,baseline:base,candidate,calibration:picked.cal,config:{semantic:picked.model.semantic,reg:picked.reg,margin:picked.model.margin},fitMs:Math.round(performance.now()-begin),humanReviewed:0,productionPromotion:false,qwenFineTuned:false};
 await writeFile(resolve(dir,'dataset.json'),JSON.stringify({train,cal,dev},null,2),{flag:'wx'});await writeFile(resolve(dir,'model.json'),JSON.stringify(picked.model),{flag:'wx'});await writeFile(resolve(dir,'report.json'),JSON.stringify(report,null,2),{flag:'wx'});
 const next={dataHash,holdoutHash,day,lastState:report.state,lastReport:resolve(dir,'report.json'),bestModelPath:accepted?resolve(dir,'model.json'):cp?.bestModelPath??null,bestModelHash:accepted?hash(picked.model):cp?.bestModelHash??null,bestDevelopment:accepted?candidate:previous};await atomic(cpPath,next);await status({...next,...report});console.log(JSON.stringify({state:report.state,trainRows:train.length,calibrationRows:cal.length,baseline:base,candidate,holdoutRows:test.length,report:next.lastReport}));return report;
 }catch(e:any){await status({state:'FAILED',error:String(e.message??e)});throw e;}finally{await lock.close();await rm(resolve(root,'worker.lock'),{force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await runDialogueRouting();
