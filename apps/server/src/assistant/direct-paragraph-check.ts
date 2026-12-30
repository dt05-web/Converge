// Bounded standalone paragraph-writing contract. No inference about topic
// correctness, real-world truth, or arbitrary numerical equivalence.
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().trim();
export type ParagraphContract={count:number;noNumbers:boolean;noInventedMetrics?:true};
export function parseParagraphContract(request:string):ParagraphContract|null{
 if(/["“”\x60\r\n]/u.test(request))return null;
 const s=fold(request);
 const m=/^(?:hay )?(?:viet|soan) (?:dung )?(mot|hai|ba|[123]) doan van (?:ngan,? )?(?:co lien ket,? )?ve ([^.!?;]{3,260})[.]?(?:\s+doan dau noi ve ([^.!?;]{3,180})[.;]\s+doan sau noi ve ([^.!?;]{3,180})[.])?(?:\s+(khong (?:bia so lieu(?: hay ket qua thuc nghiem)?|dua so lieu|neu so lieu))[.]?)?$/u.exec(s);
 if(!m)return null;
 const count=({mot:1,hai:2,ba:3} as Record<string,number>)[m[1]!]??Number(m[1]);
 if((m[3]||m[4])&&count!==2)return null;
 const body=[m[2],m[3],m[4]].filter(Boolean).join(' ');
 if(/\b(?:tai lieu nay|tai lieu dang mo|vung chon|boi den|ban thao|roi|sau do|dong thoi|theo yeu cau hien tai|trich nguyen van|dich sang)\b/u.test(body))return null;
 // Explicit no-number requests only. "Do not invent statistics" is not the
 // same as "no numbers"; it needs a source-aware semantic check instead.
 const noInventedMetrics=Boolean(m[5]?.includes('bia'))&&!/\p{Nd}/u.test(body)&&!/\b(?:vi du|gia dinh|minh hoa|tinh huong mau|du lieu mau|muc tieu dinh luong|nguong)\b/u.test(body);
 return{count,noNumbers:!!m[5]&&!m[5].includes('bia'),...(noInventedMetrics?{noInventedMetrics:true as const}:{})};
}
export function inspectParagraphContract(answer:string,contract:ParagraphContract){
 const text=answer.trim(),parts=text.split(/\r?\n[ \t]*\r?\n+/u).map(s=>s.trim()).filter(Boolean),issues:string[]=[];
 if(parts.length!==contract.count)issues.push('PARAGRAPH_COUNT');
 if(parts.some(p=>!/[.!?。！？]\s*$/u.test(p)))issues.push('INCOMPLETE_SENTENCE_END');
 if(/(?:^|\n)\s*(?:[-*+•]\s+|\d+[.)]\s+|#{1,6}\s+|\x60{3}|~{3}|\|)/u.test(text))issues.push('NOT_PLAIN_PARAGRAPHS');
 if(contract.noNumbers&&/\p{Nd}/u.test(text))issues.push('DIGIT_IN_NO_NUMBER_REQUEST');
 // For a source-free paragraph explicitly requesting no invented statistics,
 // numerical measurement units are unsupported. This is conservative: it
 // requests a prose-only repair, not a verdict that a claim is factually false.
 // Does not verify spelled-out numbers, general facts, or semantic quality.
 if(contract.noInventedMetrics&&/\p{Nd}+(?:[,.]\p{Nd}+)?\s*(?:%|phan tram|ms|mili giay|giay|phut|gio|ngay|tuan|thang|nam|nguoi(?: dung)?|may|thiet bi|mau|phieu|ho so|lan|mb|gb|kb|muc|truong hop|yeu cau\/giay)(?![\p{L}\p{N}])/u.test(fold(text)))issues.push('UNSUPPORTED_NUMERIC_METRIC');
 return{issues,paragraphCount:parts.length,semanticStatus:'UNKNOWN' as const};
}
