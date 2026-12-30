import type {ProviderInput} from './provider.js';
import {sourceFreeDraftRequest} from './writing-contract.js';
import {offlineDraftIssues} from './offline-draft-claims.js';

/** Surface errors in source-free Vietnamese note prose, not a language detector
 * or semantic verdict. Never flag names/terms quoted or supplied in a source. */
export function draftProseIssues(input:ProviderInput,text:string){
 const request=input.request.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
 if(!sourceFreeDraftRequest(input)||/\b(?:tieng anh|tieng phap|tieng trung|english|song ngu|dich)\b/u.test(request))return [];
 if(!/ghi chu/u.test(request)||!/nghien cuu|tai lieu|tieu luan/u.test(request))return offlineDraftIssues(input,text);
 const malformed=[...text.matchAll(/[\p{L}\p{M}]+/gu)].map(m=>m[0]).filter(token=>{
  const decomposed=token.normalize('NFD');if(!/\p{M}/u.test(decomposed)||!/^[\p{Script=Latin}\p{M}]+$/u.test(decomposed))return false;
  const folded=decomposed.replace(/\p{M}/gu,'').toLowerCase();
  // Vietnamese space-delimited syllables have one contiguous vowel nucleus.
  // A foreign multi-syllable token with accents is a repair signal only.
  return (folded.match(/[aeiouy]+/gu)?.length??0)>1&&!input.request.includes(token);
 });
 const issues=malformed.length?['DRAFT_VI_SURFACE: Viết lại câu có từ không phù hợp văn xuôi tiếng Việt; không đoán dữ kiện từ từ lỗi.']:[];
 const sentences=[...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(text)].map(({segment})=>segment.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase());
 const unscoped=sentences.some(s=>{
  if(/\b(?:chua du|khong du) can cu|\b(?:chua|khong) the ket luan/u.test(s))return false;
  const subject='(?:cong cu|ung dung|nen tang|phan mem)(?: dien tu)?';
  const conditional=new RegExp('(?:neu|voi dieu kien|trong truong hop) (?:su dung )?(?:(?:mot|cac) )?'+subject,'u').test(s);
  const concreteTool=/cong cu|ung dung|nen tang|phan mem|dien tu/u.test(request)||/dien tu|ung dung|nen tang|tinh nang|chuc nang|tim kiem|bo loc|tu dong/u.test(s);
  const checking=/\b(?:nen|can|co the)\b.{0,30}(?:kiem tra|xac dinh|xem xet|lua chon|chon)|^(?:hay )?(?:kiem tra|xac dinh|xem xet)/u.test(s.trim());
  const feature=new RegExp(subject+' (?:co the )?(?:cung cap|cho phep|ho tro|co (?:chuc nang|tinh nang)|tu dong)','u').exec(s);
  const featurePrefix=feature?s.slice(0,feature.index).split(/[;,]/u).at(-1)!:'';
  const deniedInference=/khong (?:chung minh|xac nhan)/u.test(featurePrefix);
  const assertedFeature=concreteTool&&Boolean(feature)&&!checking&&!deniedInference;
  const restrictedCapability=/(?:kha nang|chuc nang|tinh nang)(?: cua)? (?:cong cu|ung dung|phan mem).{0,30}(?:chi|gioi han|khong the)|(?:cong cu|ung dung|phan mem).{0,15}(?:chi gioi han|khong thay doi|khong the tao|khong tu dong)/u.test(s);
  return !conditional&&(assertedFeature||restrictedCapability||new RegExp(subject+' (?:chi (?:phan anh|ho tro|the hien|hoat dong)|khong (?:tu )?(?:danh gia|kiem tra|tao)|khong the tim lai)','u').test(s)||/(?:kha nang|chuc nang|tinh nang).{0,70}(?:chi phat huy|the hien ro|phu thuoc|quyet dinh).{0,80}(?:thoi quen|nguoi dung.{0,25}to chuc|cach (?:nguoi dung|nguoi viet))/u.test(s)||/(?:tinh|viec|kha nang) dong bo.*chi (?:co the )?(?:kiem tra|xac nhan)/u.test(s));
 });
 if(unscoped)issues.push('DRAFT_TOOL_SCOPE: Không suy ra chức năng hoặc giới hạn của mọi công cụ từ thói quen ghi chép; phân biệt chức năng được giả thiết và cách người viết tổ chức ghi chú.');
 const benefitWithoutPremise=sentences.some(sentence=>{
  // Supporting an argument is an evidence relation, just as “supporting details” describes material.
  const s=sentence
   .replace(/\b(?:chi tiet|tai lieu|thong tin) ho tro(?=\s*[,.;:!?]|\s*$)/gu,'chi tiet')
   .replace(/\bho tro\s+(?=(?:mot phan )?(?:luan diem|lap luan|nhan dinh|luan cu)\b)/gu,'');
  const benefit=/\b(?:giup|ho tro|tao nen tang|toi uu hoa|nang cao|cai thien|tranh sai lech)\b/u.exec(s);if(!benefit)return false;
  const before=s.slice(0,benefit.index),after=s.slice(benefit.index);
  if(/(?:xac dinh|kiem tra|xem xet|can nhac).{0,55}(?:lieu|dau)|\bxem lieu\b|(?:tu hoi|hoi ban than)/u.test(before)&&/hay|khong|dau/u.test(after))return false;
  // A trailing time phrase (e.g. “khi cần”) does not establish a premise for
  // an earlier benefit claim. The premise must precede the claimed benefit.
  const premise=/\b(?:neu|khi|voi dieu kien|trong truong hop)\b/u.test(s.slice(0,benefit.index));
  const proposedAction=/^(?:ghi ro|ghi lai|ghi ten|dat|chia|phan loai|sap xep|giu|tach|doi chieu|so sanh|kiem tra|cap nhat|dieu chinh|lien ket|su dung|them)\s/u.test(s.trim());
  const purpose=/\b(?:de|nham)\b/u.test(s.slice(0,benefit.index))&&(/\b(?:nen|co the|de xuat)\b/u.test(s)||proposedAction);
  return !premise&&!purpose&&!/(?:khong|chua) (?:tu |the )?(?:giup|ho tro)|(?:khong|chua) (?:du can cu|the ket luan)/u.test(s)&&!/^muc dich (?:cua .{1,100} )?la\b/u.test(s.trim());
 });
 if(benefitWithoutPremise)issues.push('DRAFT_NOTE_BENEFIT_SCOPE: Câu nêu hiệu quả cần gắn với tiền đề cụ thể; khuyến nghị nên trình bày thành thao tác người viết có thể chọn, không khẳng định hiệu quả đã được xác nhận. Giữ các ý về tổ chức, nguồn và tìm lại nội dung, viết tự nhiên, không thêm dữ kiện.');
 return issues;
}
