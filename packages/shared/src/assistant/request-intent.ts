/** Conservative routing for self-contained requests. Never rewrite the user's
 * actual prompt, or infer permission to edit a document from a typing mistake. */
/** Carry the prior conversational task only for short, dependent turns.
 * Explicit document/selection references always take precedence. */
export function isStandaloneAssistantFollowup(request:string,previousRequest?:string):boolean {
 const text=request.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().trim().replace(/[.!?]+$/u,'').trim();
 if(previousRequest&&/^(?:(?:xin )?chao(?: ban| buoi sang| buoi trua| buoi chieu| buoi toi)?|cam on(?: ban)?|hi|hello|thanks)[!.?\s]*$/u.test(previousRequest.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().trim()))return false;
 if(!text||text.length>180||/\b(?:tai lieu|ban thao|vung chon|boi den|chuong|nhanh|hop nhat|dong bo|ban da luu|doan dang mo|trong bang|trong bao cao|trong muc)\b/u.test(text))return false;
 return /^(?:(?:hay |ban |giup toi |giup minh )?(?:dich|chuyen|viet lai|trinh bay|doi) (?:no|phan (?:ay|vua viet|vua tra loi)|cau tra loi(?: truoc)?|noi dung (?:ay|tren|vua tra loi)) (?:sang |bang |thanh |duoi dang )\S.{0,90}|(?:viet|noi|trinh bay)(?: lai)? (?:bang |theo )?(?:giong |van phong )?(?:trang trong|than mat|hai huoc|tu nhien)(?: hon)?|(?:hay )?cho (?:them )?(?:mot )?vi du khac|(?:hay )?(?:giai thich|noi ro) (?:y|luan diem|nhan xet) (?:thu (?:nhat|hai|ba)|cuoi)(?: .{1,50})?)$/u.test(text)
 ||/^(?:con |the con |vay con |neu la |the neu |vay neu |what about |and what about )\S.{0,110}$/u.test(text)
 ||/^.{1,100}\b(?:thi sao|thi the nao|thi nhu the nao|thi co gi khac)$/u.test(text)
 ||/^(?:(?:hay |ban |giup toi |giup minh )?(?:viet|noi|giai thich|trinh bay|dien dat|tra loi|lam|ke)(?: lai| tiep| them)? )?(?:ngan gon|ngan hon|dai hon|chi tiet hon|ro hon|de hieu hon|tu nhien hon|hay hon|tiep di|tiep tuc|giai thich them|cho vi du|vi du khac|viet tiep|viet lai|noi them)(?: (?:nhe|di|voi|mot chut|nua|cho toi|cho minh))?$/u.test(text)
 ||/^(?:tai sao|vi sao|the nao|nhu the nao|nghia la gi|dich sang tieng [a-z ]{2,30}|doi sang tieng [a-z ]{2,30})$/u.test(text);
}
export function requestedWordCheck(request:string):number|null {
 const text=request.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().trim();
 const match=/^(?:(?:doan van|bai viet|bai van|cau tra loi|doan nay|bai nay|no|bai vua viet|doan vua viet) )?(?:da |co )?du (\d{1,6}|\d{1,3}[.,]\d{3}) tu (?:chua|khong|khong vay|roi chua)[?.!]*$/u.exec(text)
  ??/^(?:(?:is|was) (?:it|this|that|the (?:essay|answer|text))|does (?:it|this|that|the (?:essay|answer|text)) (?:have|contain)|did you write) (?:at least |exactly )?(\d{1,6}|\d{1,3},\d{3}) words?(?: yet| long)?[?.!]*$/u.exec(text);
 return match?Number(match[1]!.replace(/[.,]/u,'')):null;
}

export function isStandaloneAssistantRequest(request:string):boolean {
 if(requestedWordCheck(request)!==null)return true;
 const text=request.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().trim();
 if(/^(?:please )?(?:write|compose|draft) (?:me )?(?:(?:a|an) )?(?:(?:\d[\d,]*[- ]words?) )?(?:essay|story|article|paragraph|piece|report|code|python|javascript|typescript|function|script)\b/u.test(text)&&!/\b(?:this document|selected text|current file|the attached|my document|the document)\b/u.test(text))return true;
 // Explicit source references/selected content take precedence over greetings
 // and creative verbs. "đoạn văn" alone describes a format, not a reference.
 const independent=/(?:^|\b)(?:kien thuc chung|khong (?:can )?(?:doc|dung|dua (?:vao|tren)) (?:tai lieu|ban thao)|khong lien quan den tai lieu)\b/u.test(text);
 // A request containing an explicit second document operation must not
 // lose its document scope merely because another clause says knowledge only.
 const mixed=/(?:;|\b(?:sau do|dong thoi|roi|tiep theo|va)\s+)(?:hay\s+)?(?:doc|tom tat|trich|sua|viet lai|dich|kiem tra|phan tich|hop nhat)\b.{0,100}\b(?:tai lieu|ban thao|bao cao|vung chon|boi den|doan dang chon|nhanh)\b/u.test(text);
 if(mixed)return false;
 if(independent)return true;
 const body=text.replace(/^(?:(?:xin )?chao(?: ban| tro ly)?|hi|hello|cam on(?: ban)?|thanks)[!.,;:\s]+/u,'').trim();
 // Educational questions about editor functions are not requests to
 // operate on an active document. Require generic explanatory wording and
 // no concrete source/selection reference; never grant editing authority.
 const concrete=/\b(?:tai lieu|ban thao|ban nhap|van ban|bao cao|luan van|bang|chuong|muc|doan|cau|noi dung) (?:nay|do|kia|tren|hien tai|dang mo|cua toi|cua chung ta|dang chon|da chon|dang duoc chon|da duoc chon)\b|\b(?:trong|theo) (?:tai lieu|ban thao|ban nhap|bao cao)\b|\b(?:trong|o) (?:chuong|muc|phan) \d|\b(?:dua (?:vao|tren|theo)|theo|trich tu) (?:tai lieu|bao cao|ban thao|van ban)\b/u.test(body);
 const educational=/^(?:(?:hay|ban|cho toi|cho minh|minh|toi muon|ban co the) )*(?:giai thich (?:cach|khai niem|y nghia|vi sao|tai sao)|huong dan cach|lam the nao de|lam sao de|lam cach nao de|tu van cach|vi sao (?:can|phai|nen|phan mem|trinh soan thao|nguoi ta)|tai sao (?:can|phai|nen|phan mem|trinh soan thao|nguoi ta)|khai niem)\b/u.test(body)||/^[a-z0-9 ]{2,75} la gi(?: trong (?:nlp|xu ly ngon ngu tu nhien|lap trinh|tin hoc))?[?.!]*$/u.test(body);
 if(concrete)return false;
 if(educational)return true;
 if(/\b(?:tai lieu|ban thao|van ban|bao cao|bang|chuong|muc|doan|cau) (?:nay|do|kia|tren|vua roi|hien tai|dang mo|da chon|dang chon|dang boi den|cua toi|cua chung ta)\b|\b(?:vung chon|boi den|da danh dau|trong tai lieu|trong ban thao|theo tai lieu|dua (?:vao|tren|theo) (?:tai lieu|ban thao|noi dung|doan|bang)|noi dung (?:tren|nay|vua roi)|cau vua roi|viet lai|viet tiep)\b/u.test(body))return false;
 if(/^(?:(?:xin )?chao(?: ban| tro ly| buoi sang| buoi toi)?|hi|hello|cam on(?: ban| nhe)?|thanks|thank you|tam biet)[!.?\s]*$/u.test(text))return true;
 if(/^(?:chao|xin chao) (?:buoi sang|buoi trua|buoi chieu|buoi toi)(?:[, !.?]+(?:ban khoe khong|ban the nao))?[!.?\s]*$/u.test(text))return true;
 if(/^(?:ban (?:la ai|khoe khong|ten la gi|lam duoc gi|co the ho tro|co the giup)|hom nay ban the nao)\b/u.test(body))return true;
 // New writing requests with an explicit standalone artifact and purpose.
 if(/^(?:hay |ban |giup minh |giup toi )?(?:viet|ciet|veit|viets|soan|tao|ke)(?: (?:cho|giup|ho) (?:toi|minh|em|chung toi))? (?:mot |vai |[0-9]+ )?(?:buc thu|la thu|thu|email|tin nhan|loi cam on|loi chuc|bai tho|cau chuyen|truyen ngan)\s+\S/u.test(body))return true;
 // Common adjacent-key / transposition typo at the imperative only.
 // Require a concrete output format and topic; don't catch ambiguous edits.
 if(/^(?:hay |ban |giup minh |giup toi )?(?:viet|ciet|veit|viets|soan|tao|ke)(?: (?:cho|giup) (?:toi|minh|em|chung toi))? (?:mot |vai |[0-9]+ )?(?:doan van|bai van|bai viet|bai luan|bai phan tich|tieu luan|bao cao|khoa luan|bai tho|cau chuyen|truyen ngan|loi gioi thieu|loi chuc|mau email|email|thu|dan y|ban nhap)(?:\s+.{1,120})?\s*(?:noi ve|ke ve|viet ve|ve|chu de|mo ta|ta|gioi thieu|cho chu de)\s+\S/u.test(body))return true;
 // Self-contained hypothetical/knowledge prompts, not a merge mutation.
 if(/^(?:gia su|vi du|neu|tinh huong gia dinh)\b/u.test(body)&&/\?|\b(?:vi sao|tai sao|nen|nhu the nao|bao nhieu)\b/u.test(body))return true;
 return /^(?:[\p{L}\d][\p{L}\d ._-]{0,45} la gi[?.!]?|giai thich khai niem .+)$/u.test(body);
}
