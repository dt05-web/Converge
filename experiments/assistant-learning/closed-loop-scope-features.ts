import {routeTasks} from '../../packages/shared/src/assistant/route-tasks.js';
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().replace(/[^a-z0-9 ]+/gu,' ').trim();
const patterns=[
 /\b(?:giai thich|huong dan|tu van|neu vi du|tai sao|the nao la|chi toi cach|chi minh cach|khai niem|la gi)\b/u,
 /\b(?:viet|soan|tao|lap)\b.*\b(?:email|loi nhan|cau chuyen|dan y|doan van)\b/u,
 /\b(?:tai lieu|bao cao|ban thao|ban nhap|luan van) (?:nay|hien tai|dang mo)|\b(?:vung (?:duoc )?chon|(?:dang |da )?(?:duoc )?(?:chon|boi den|danh dau|lua chon)|hai nhanh|chuong \d)\b/u,
 /\b(?:doc|tim|trich|tom tat|nhan xet|doi chieu|kiem tra|phan tich|sua|dich|viet lai|rut gon|danh gia|tao dau trang|doi dinh dang)\b/u,
 /\b(?:roi|sau do|dong thoi|va)\b/u,
 /\b(?:khong (?:can )?doc|dung doc|khong sua|dung sua|khong thay doi|khong can doc)\b/u,
 /\b(?:cai (?:ay|kia|truoc|do)|phan do|nhu truoc|nhu da noi|nhu hom qua|lan truoc|cach do|cho ay|vua noi)\b/u,
 /\b(?:trong|cua) (?:tai lieu|bao cao|ban thao|ban nhap|luan van)\b/u,
 /\b(?:cach|huong dan)\b/u
];
export function scopeVector(r:{request:string}){const s=fold(r.request),x=patterns.map(p=>Number(p.test(s))),routes=routeTasks(r.request);return [...x,Number(routes.includes('GENERAL_QUESTION')),Number(routes.includes('UNKNOWN')),x[0]!*x[4]!,x[1]!*x[4]!,x[2]!*x[3]!,x[2]!*x[4]!,x[0]!*x[2]!,x[1]!*x[2]!,x[0]!*x[5]!,x[2]!*x[5]!,Math.min(1,s.split(' ').length/22)];}
