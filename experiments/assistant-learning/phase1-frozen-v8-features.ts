import {fold} from './closed-loop-scope-v2-features.js';
import {features as frozenFeatures} from './phase1-frozen-v7-features.js';
import type {ScopeRow} from './closed-loop-curriculum.js';
export function features(r:ScopeRow,v:number){
 const b=frozenFeatures(r,v===10?9:v);if(v!==10)return b;
 // Quotes are a linguistic reference, not an editor target. Retain all
 // original v9 features; use the unquoted clause as extra evidence.
 const unquoted=r.request.replace(/“[^”\n]{1,160}”|"[^"\n]{1,160}"/gu,' ');
 const s=fold(unquoted).replace(/\s+/gu,' ');
 const normalized=s.split(' ').map(w=>({ktra:'kiem tra',xac:'xac',minhh:'minh',gia:'giai',thihc:'thich',thichs:'thich',lys:'ly',traa:'tra',kim:'kiem'} as Record<string,string>)[w]??w).join(' ');
 const doc=Number(/\b(?:tai lieu|bao cao|ban thao|ban nhap|van ban|luan van|bang) (?:nay|dang mo|hien tai|cua toi)|\b(?:dang (?:duoc )?|vua (?:duoc )?)(?:chon|boi den|danh dau)|\b(?:vung|doan|phan|cau) (?:dang )?chon\b/u.test(normalized));
 const exclude=Number(/\b(?:khong (?:can )?(?:doc|xem|mo|dung)|dung (?:doc|mo)) (?:tai lieu|ban nhap|ban thao|bao cao|van ban)\b/u.test(normalized));
 const active=doc*(1-exclude);
 const chain=Number(/\b(?:roi|sau do|tiep theo|dong thoi)\b/u.test(normalized));
 const verify=Number(/\b(?:xac minh|xac thuc|kiem tra|doi chieu|nhan xet|danh gia|gop y|phan tich|tim|doc|sua|chinh|thay|trau chuot)\b/u.test(normalized));
 const general=Number(/\b(?:nguyen ly|nguyen tac|co che|khai niem|vi sao|tai sao|cach |giai thich|phan biet|giai nghia|nghia gi|y nghia|the nao)\b/u.test(normalized));
 const quote=Number(unquoted!==r.request);
 const meta=Number(/\b(?:cum tu|dong tu|thuat ngu|tu ngu|nghia den|nghia bong|cach dung)\b/u.test(normalized));
 const create=Number(/\b(?:tang (?:minh|to|toi)|cho (?:minh|to|toi)|xin|viet|soan) (?:vai |may |mot )?(?:cau |loi |doan |bai |email|tin nhan|thiep|buc thu|vi du)/u.test(normalized));
 const vague=Number(/\b(?:cai|phan|doan|cau|cum tu|tu|y|noi dung|con so|mo ta|phat bieu|nhan dinh|loi chuc|dieu kien|nguyen ly) (?:ay|kia|do|hom truoc|hom no|hom kia|luc do|vua noi|vua nhac)|\b(?:hom truoc|hom no|hom kia|lan truoc|lan hom kia|buoi truoc|nhu vay|nhu the)\b/u.test(normalized));
 return [...b,active,exclude,chain,verify,general,quote,meta,create,vague,active*verify*(1-chain),active*general*(1-chain),active*chain*(general+create),quote*meta*(1-active),general*(1-active)*(1-vague),create*(1-active),vague*(1-active),exclude*general];
}
