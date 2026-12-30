// Explicit Vietnamese requirements only. This is not general-purpose NLI.
export type TextClaim={subject:string;action:string;polarity:'allow'|'deny'|'required'|'optional'};
export function textClaim(raw:string):TextClaim|null{
 const text=raw.normalize('NFC').toLocaleLowerCase('vi').trim().replace(/[.!]$/u,'').replace(/\s+/gu,' ');
 // Do not flatten quotes, examples, conditions, exceptions or multiple statements.
 if (/[.!?;:,“”"'()]/u.test(text)||/\b(?:if|unless)\b/u.test(text)||/(?:^|\s)(?:nếu|trừ|ngoại trừ|giả sử|ví dụ|có lẽ|theo|chưa|không chỉ)(?:\s|$)/u.test(text.replace(/(?:chỉ được chỉnh sửa khi có internet|chỉ được chỉnh sửa khi có mạng)$/u,'')))return null;
 const m=text.match(/^(người dùng|thành viên|chủ sở hữu|chủ tài liệu|biên tập viên|người có quyền chỉnh sửa|người xem|hệ thống) (.+)$/u);
 if(!m)return null;
 const subject=({'chủ tài liệu':'chủ sở hữu','người có quyền chỉnh sửa':'biên tập viên'} as Record<string,string>)[m[1]!]??m[1]!;
 const predicate=m[2]!;
 if(/^(?:chỉ được chỉnh sửa khi có (?:internet|mạng)|không thể chỉnh sửa (?:ngoại tuyến|khi mất mạng)|không được phép chỉnh sửa ngoại tuyến)$/u.test(predicate))return {subject,action:'chỉnh sửa ngoại tuyến',polarity:'deny'};
 if(/^(?:được phép|có thể|được) chỉnh sửa (?:ngoại tuyến|không cần (?:internet|mạng))$/u.test(predicate))return {subject,action:'chỉnh sửa ngoại tuyến',polarity:'allow'};
 const match=predicate.match(/^(không được phép|được phép|bắt buộc phải|phải|không bắt buộc phải|không cần phải) (.+)$/u);
 if(!match||/(?:^|\s)(?:và|hoặc|nhưng|không|chỉ)(?:\s|$)/u.test(match[2]!))return null;
 // Closed action vocabulary: do not infer synonymy for arbitrary prose.
 if(!/^(?:chỉnh sửa tài liệu|xóa tài liệu|chia sẻ tài liệu|tải xuống tài liệu|xem tài liệu|đăng nhập|xác minh email|kết nối internet|kết nối máy chủ)$/u.test(match[2]!))return null;
 const mode=match[1]!;
 return {subject,action:match[2]!,polarity:mode==='không được phép'||mode==='không thể'?'deny':mode==='phải'||mode==='bắt buộc phải'?'required':mode==='không bắt buộc phải'||mode==='không cần phải'?'optional':'allow'};
}
export function compareTextClaims(a:TextClaim|null,b:TextClaim|null){
 if(!a||!b||a.subject!==b.subject||a.action!==b.action)return null;
 if(a.polarity===b.polarity)return 'EQUIVALENT' as const;
 if([a.polarity,b.polarity].includes('deny')&&[a.polarity,b.polarity].some(p=>p==='allow'||p==='required'))return 'CONTRADICTORY' as const;
 if([a.polarity,b.polarity].includes('required')&&[a.polarity,b.polarity].includes('optional'))return 'CONTRADICTORY' as const;
 return null;
}
