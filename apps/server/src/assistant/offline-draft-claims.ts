import type {ProviderInput} from './provider.js';
import {sourceFreeDraftRequest} from './writing-contract.js';
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
export function offlineFreeDraft(input:ProviderInput){return sourceFreeDraftRequest(input)&&/\b(?:ngoai tuyen|offline)\b/u.test(fold(input.request));}
/** A repair signal for untrusted, source-free prose. It does not establish
 * any actual product's transfer mode, and is not a general semantic parser. */
export function offlineDraftClaim(sentence:string):'transferTrigger'|'localScope'|'sync'|null{
 const s=fold(sentence);
 if(/\b(?:chua|khong) (?:the ket luan|du can cu)|\b(?:chua du|khong du) (?:de|can cu)|can phan biet/u.test(s))return null;
 const scopedManual=/\b(?:neu|trong|voi)\b[^.!?;]*\b(?:che do|co che|chuc nang|he thong)\b[^.!?;]*\bthu cong\b/u.test(s);
 const scopedAutomatic=/\b(?:neu|trong|voi)\b[^.!?;]*\b(?:che do|co che|chuc nang|he thong)\b[^.!?;]*\btu dong\b/u.test(s);
 const contingent=/\b(?:tuy|phu thuoc)\b.{0,40}\b(?:thiet ke|cau hinh|che do)\b/u.test(s);
 const transfer=/(?:truyen|gui|trao doi|dong bo|lan toa|lan truyen|cap nhat)/u.test(s);
 const manual=/(?:nguoi dung.{0,45}(?:chu dong|thu cong|nhan|bam)|(?:thao tac|hanh dong) (?:cua )?nguoi dung|thu cong)/u.test(s);
 const required=/\b(?:can|phai|bat buoc|doi hoi|chi khi)\b/u.test(s.replace(/\b(?:khong|chua) (?:can|phai|bat buoc)\b/gu,''));
 const fixedAutomatic=/(?:khong (?:bao gio )?tu dong|luon (?:duoc )?tu dong|tu dong (?:ngay|trong moi)|khong can.{0,35}(?:nguoi dung|thao tac))/u.test(s);
 const inventedAutomatic=/(?:he thong|ung dung|thiet bi|may khach) (?:se )?tu dong (?:phat hien|gui|truyen|khoi phat|trao doi)|(?:cap nhat|thay doi) (?:se )?duoc tu dong (?:gui|truyen)/u.test(s);
 if(transfer&&!contingent&&(manual&&required&&!scopedManual||(fixedAutomatic||inventedAutomatic)&&!scopedManual&&!scopedAutomatic))return 'transferTrigger';
 const noChannel=/\b(?:neu|khi)\b.*khong (?:co |con )?(?:bat ky )?(?:kenh lien lac|kenh truyen|ket noi giua cac thiet bi)/u.test(s);
 if(!contingent&&!noChannel&&/(?:ngoai tuyen|cuc bo)/u.test(s)&&/(?:chi anh huong|khong (?:lan toa|lan truyen|truyen sang))/u.test(s))return 'localScope';
 if(/(?:dong bo|kenh truyen|truyen cap nhat)/u.test(s)&&/(?:mat (?:hoac sai lech )?|sai lech )(?:du lieu|thong tin|noi dung)/u.test(s)&&!/(?:chua tu chung minh|khong tu (?:chung minh|xac nhan)|khong co nghia)/u.test(s))return 'sync';
 return null;
}
export function offlineDraftIssues(input:ProviderInput,text:string){
 if(!offlineFreeDraft(input))return [];
 const kinds=new Set([...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(text)].map(p=>offlineDraftClaim(p.segment)).filter(Boolean));
 return [...kinds].map(kind=>kind==='transferTrigger'?'DRAFT_TRANSFER_MODE: Không mặc định việc gửi luôn thủ công hoặc luôn tự động. Cách khởi phát phụ thuộc thiết kế/cấu hình; phân biệt với kênh liên lạc, việc gửi và việc bản sao nhận đủ cập nhật.':kind==='sync'?'DRAFT_DELIVERY_SCOPE: Việc truyền bị trì hoãn hoặc chưa nhận cập nhật chưa tự chứng minh mất hoặc sai lệch nội dung; giữ riêng kiểm tra nhận đủ dữ liệu và kiểm tra ý nghĩa.':'DRAFT_LOCAL_SCOPE: Phân biệt thao tác sửa bản cục bộ với việc truyền cập nhật. Ngoại tuyến chưa tự chứng minh mọi kênh liên lạc đều mất; không suy ra rằng thay đổi không thể tới thiết bị khác.');
}
export const offlineTransferPolicy='Khi phân tích sửa bản cục bộ và truyền thay đổi, giữ riêng các ý: điều kiện chỉnh sửa bản sẵn có, kênh liên lạc khả dụng, cách khởi phát gửi, và việc bản sao nhận cập nhật. Chưa biết thiết kế thì không chọn rằng truyền luôn cần người dùng chủ động hoặc luôn tự động. Có thể phân tích hai khả năng tự động/thủ công như những phương án phụ thuộc thiết kế và cấu hình, không báo như thuộc tính đã có. Ngoại tuyến không tự cho biết mọi kênh liên lạc đều mất. Việc gửi, nhận đủ cập nhật và giữ đúng ý nghĩa là các tiêu chí riêng; không biến “đồng bộ đúng cách” thành lời bảo đảm chung. Viết thành bài hoàn chỉnh, giữ chủ đề và các ý đã hỏi, không thêm công nghệ, phép đo hoặc kết quả thực nghiệm.';
