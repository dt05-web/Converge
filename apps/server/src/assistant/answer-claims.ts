import type {ContextRegion} from './context.js';
/** Presentation labels are not factual quantities. Named labels are stripped
 * only when the rest of that line is an exact source quote. All numbers inside
 * the actual assertion, identifiers, tables and code remain subject to checks. */
export function assertionText(answer:string,regions:Pick<ContextRegion,'text'>[]){
 let fence:string|undefined;
 return answer.split('\n').map(line=>{
  const marker=/^\s*(`{3,}|~{3,})/u.exec(line);if(marker){fence=fence?undefined:marker[1]![0];return line;}if(fence)return line;
  const ordered=/^(\s*(?:>\s*)?)(\d{1,3})[.)]\s+(\S.*)$/u.exec(line);if(ordered)return ordered[1]+ordered[3]!;
  const labeled=/^\s*(?:[-*+]\s+)?(?:Điều kiện|Trường hợp|Ý|Mục|Kết quả)\s+\d{1,3}\s*:\s*(\S.*)$/iu.exec(line);
  if(labeled&&regions.some(region=>region.text.includes(labeled[1]!)))return labeled[1]!;
  return line;
 }).join('\n');
}
