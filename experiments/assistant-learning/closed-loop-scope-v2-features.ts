import {scopeVector} from './closed-loop-scope-features.js';
import {predictLogit,sigmoid,type Logistic} from '../arsm/learning.js';
import type {ScopeRow,ScopeLabel} from './closed-loop-curriculum.js';
export type Model={heads:Record<string,Logistic>;margin:number;featureVersion:number};
export const labels:ScopeLabel[]=['GENERAL','DOCUMENT','MIXED','CLARIFY'];
export const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().replace(/[^a-z0-9 ]+/gu,' ').trim();
export function vector(r:ScopeRow,v:number){
 const x=scopeVector(r),s=fold(r.request),comparison=Number(/\b(?:so sanh|phan biet|doi chieu)\b/u.test(s)),vague=Number(/\b(?:cai (?:hom qua|hom truoc|lan truoc|lan no|da ban|cu)|nhu (?:da ban|da noi|cu)|phan kia)\b/u.test(s)),multi=Number(/\b(?:roi|sau do|dong thoi|tiep theo)\b/u.test(s));
 const a=[...x,comparison,vague,multi,comparison*multi,vague*x[2]!,comparison*x[2]!];
 if(v===3)return a;
 const concrete=Number(/\b(?:tai lieu|bao cao|ban thao|ban nhap|luan van|bang|tep) (?:nay|dang mo|hien tai|cua toi)|\b(?:cau|doan|phan|noi dung|van ban|khoi chu) (?:dang |da )?(?:duoc )?(?:chon|boi den|danh dau)\b/u.test(s));
 const conceptual=Number(/\b(?:co nghia gi|khai niem|vi sao|the nao la|khac nhau o dau|cach |huong dan|neu vi du|cho vi du|giai thich|phan biet|so sanh)\b/u.test(s));
 const indirect=Number(/\b(?:cai ay|cai kia|cai do|phan ay|phan do|nhu truoc|nhu lan truoc|nhu vua noi|viec do|nhu hom qua)\b/u.test(s));
 const exclusion=Number(/\b(?:khong can|khong duoc|khong|dung|chi)\b/u.test(s));
 const noDoc=Number(/\b(?:khong (?:can )?(?:doc|mo|dung|su dung|tham chieu)|dung (?:doc|mo)) (?:tai lieu|bao cao|ban thao|ban nhap|tep)\b/u.test(s));
 const act=Number(/\b(?:xem|doc|tim|trich|sua|chinh|kiem tra|doi chieu|phan tich|tom tat|dich|chuyen ngu|viet lai|rut gon|danh gia|nhan xet|thay|xoa)\b/u.test(s));
 const b=[...a,concrete,conceptual,indirect,exclusion,noDoc,act,concrete*act,concrete*multi,conceptual*multi,indirect*(1-concrete),noDoc*conceptual,concrete*conceptual];
 if(v===4)return b;
 const standalone=Number(/^(?:hay |giup toi |cho toi |ban )?(?:viet|soan|tao|lap|ke)(?: cho toi| cho minh)? (?:mot |vai )?(?:loi moi|loi nhan|loi chuc|thong bao|bai tho|cau chuyen|buc thu|email|doan van|dan y)\b/u.test(s));
 const openRef=Number(/\b(?:dang xem|dang mo|cua minh|cua toi|phia tren|vua boi den|vua chon|dang chon|duoc danh dau|duoc chon|duoc boi den|noi dung nay|van ban nay|doan nay)\b/u.test(s));
 const connector=Number(/\b(?:sau do|roi|dong thoi|tiep theo|sau khi|ke den|cuoi cung|va)\b/u.test(s));
 const help=Number(/\b(?:co the|giup minh|giup toi|cho minh hoi|cho toi hoi|minh muon biet|ban chi minh|ban chi toi)\b/u.test(s));
 return [...b,standalone,openRef,connector,help,standalone*openRef,standalone*connector,conceptual*connector,openRef*connector,openRef*act];
}
export function predict(r:ScopeRow,m:Model):ScopeLabel{const x=vector(r,m.featureVersion),a=labels.map(label=>({label,p:sigmoid(predictLogit(m.heads[label]!,x))})).sort((a,b)=>b.p-a.p);return a[0]!.p-a[1]!.p<m.margin?'CLARIFY':a[0]!.label;}
