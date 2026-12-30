import {fold,vector} from './closed-loop-scope-v2-features.js';
import type {ScopeRow} from './closed-loop-curriculum.js';
const typoMap:Record<string,string>={giai:'giaii',thich:'thichs',kiem:'kiemm',tra:'traa',chon:'chonn',den:'denn',viet:'viets',sua:'suaw',gon:'gonn',doc:'docj',lieu:'lieuu',cach:'cachs',nhap:'nhapp'};
function v6(r:ScopeRow){const base=vector(r,5),s=fold(r.request);
 const reference=Number(/\b(?:giong|giong nhu|y nhu|y het|het|tuong tu|theo mau|theo cach) (?:nhu )?(?:lan (?:do|truoc(?: do)?)|hoi (?:nay|truoc)|bua (?:truoc|no)|luc nay)\b/u.test(s));
 const vague=Number(/\b(?:cai|phan|doan) (?:hom no|lan truoc|hoi nay|luc nay)\b/u.test(s));
 const noSubject=Number(/^(?:hay |giup toi )?(?:viet|soan|lam|sua|chinh|ke|dich|tom tat|so sanh|danh gia)(?: lai)? (?:giong|y nhu|y het|het|tuong tu|theo mau|theo cach|cai)\b/u.test(s));
 return [...base,reference,vague,noSubject,reference*noSubject];
}
const reverse=Object.fromEntries(Object.entries(typoMap).map(([k,v])=>[v,k]));
const repair=(s:string)=>fold(s).split(/\s+/u).map(w=>reverse[w]??w).join(' ');
export function features(r:ScopeRow,version:number){
 if(version===6)return v6(r);
 const s=repair(r.request),base=v6({...r,request:s});
 const creation=Number(/(?:^|\b)(?:can|muon co|soan|viet|cho (?:toi|minh|to)) (?:mot |vai )?(?:loi |tin nhan|email|thiep|buc thu|mau thu|thong bao|bai tho|doan |vi du)/u.test(s));
 const doc=Number(/\b(?:tai lieu|bao cao|ban thao|ban nhap|van ban|luan van|bang) (?:nay|dang mo|hien tai|cua toi)|\b(?:dang (?:duoc )?|vua (?:duoc )?)(?:chon|boi den|danh dau)|\b(?:vung|doan|phan|cau) (?:dang )?chon\b/u.test(s));
 const negativeDoc=Number(/\b(?:khong (?:can )?(?:doc|xem|mo|dung)|dung doc) (?:tai lieu|ban nhap|bao cao|van ban)\b/u.test(s));
 const guide=Number(/\b(?:giai thich|huong dan|cach |vi du|phan biet|muon hieu|muon biet|cho toi biet|cho minh biet)\b/u.test(s));
 const edit=Number(/\b(?:sua|chinh|rut gon|lam gon|lam ngan|trau chuot|gop y|sap xep|sap lai|to chuc lai|noi y|bo sung|lam lai|kiem tra|doi chieu|xem lai|viet lai|lam muot)\b/u.test(s));
 const qualitative=Number(/\b(?:dai qua|qua dai|hoi dai|dai dong|kho hieu|chua ro|chua hop ly|thieu |chua mach lac|nghe |hoi cung|chua trang trong|chua lich su|chua lien ket|chua hay)\b/u.test(s));
 const missing=Number(/\b(?:cai (?:ay|do|nay)|cho (?:ay|do|kia)|phan (?:ay|do|kia)|doan ay|noi dung ay)\b/u.test(s));
 const chain=Number(/\b(?:roi|sau do|dong thoi|tiep theo)\b/u.test(s));
 const activeDoc=doc*(1-negativeDoc);
 return [...base,creation,activeDoc,negativeDoc,guide,edit,qualitative,missing,chain,creation*(1-activeDoc)*(1-chain),guide*(1-activeDoc),activeDoc*edit*(1-chain),activeDoc*chain*(creation+guide),qualitative*edit*(1-activeDoc)*(1-creation),missing*edit*(1-activeDoc),negativeDoc*guide,Number(s!==fold(r.request))];
}
