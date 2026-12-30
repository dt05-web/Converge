// Opt-in clarification for a finite set of genuinely ambiguous standalone
// imperatives. Never infer intent from assistant-authored text or perform an
// editor action; explicit context, quoted text and compound tasks go to the model.
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().trim();
export function clarifyAmbiguousIntent(request:string):string|null{
 if(/["“”\x60\r\n]/u.test(request))return null;
 const s=fold(request).replace(/[.?!]+$/u,'').trim().replace(/\s+/gu,' ');
 const match=/^(?:hay |giup toi )?dich (?:vung chon|phan dang chon|phan duoc danh dau|khung van ban|bang nay|hinh nay)(?: (?:giup toi|di|nhe))?$/u.exec(s);
 if(match)return 'Bạn muốn dịch nội dung sang ngôn ngữ khác hay di chuyển vị trí của đối tượng? Nếu dịch ngôn ngữ, cho tôi biết ngôn ngữ đích; nếu di chuyển, cho tôi biết hướng hoặc vị trí mong muốn.';
 // An editing request with an omitted object is not permission to choose a
 // document. Only the caller's empty-history, empty-context path can use this.
 const evaluation=/^(?:nghe |co ve |hoi |qua )?(?:dai|dai dong|cung|guong|chua tu nhien|chua lich su|chua mach lac|thieu lien ket|lon xon|chua hop ly|chua co can cu|thieu thong tin|chua hay|chua chat che)(?: (?:qua|lam|roi))?[,]?\s+(?:hay |giup toi )?(?:lam gon|lam ngan|rut gon|trau chuot|chinh lai|sua lai|lam tu nhien hon|lam cho muot hon|noi y lai|sap xep lai|to chuc lai|bo sung them|xem lai)(?: (?:lai|hon|mot chut|giup|giup minh|giup toi|di|nhe|duoc khong))*$/u;
 const omitted=/^(?:hay |giup toi )?(?:sua lai|viet lai|chinh lai|rut gon|lam gon|lam ngan|lam cho de hieu hon|sap xep lai|noi y lai|bo sung them)(?: (?:cai do|phan do|doan ay|cho ay|no))?(?: (?:cho hay hon|mot chut|giup|giup minh|giup toi|di|nhe|duoc khong))*$/u;
 if(evaluation.test(s)||omitted.test(s))return 'Bạn muốn tôi chỉnh sửa nội dung nào? Hãy gửi đoạn văn cần sửa hoặc chỉ rõ nội dung bạn đang nói đến.';
 return null;
}
