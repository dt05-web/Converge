import type {ProviderInput} from './provider.js';
import {sourceFreeDraftRequest} from './writing-contract.js';
/** AI prose only: bind a proposed purpose to its adjacent recommendation,
 * without asserting an observed effect or inferring author intent. */
export function joinProposedNotePurpose(input:ProviderInput,text:string){
 if(!sourceFreeDraftRequest(input)||!/ghi chú/iu.test(input.request)||/lợi ích|hiệu quả|tác động|ảnh hưởng/iu.test(input.request))return{text,joined:0};
 const parts=[...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(text)].map(s=>s.segment);let joined=0;
 for(let i=1;i<parts.length;i++){
  const m=/^(?:Việc này|Cách này|Cách tổ chức này|Việc tổ chức này) giúp (.+?)([.!?])(\s*)$/u.exec(parts[i]!),previous=parts[i-1]!;
  if(!m||/\n/u.test(previous)||!/nên|có thể|cần/iu.test(previous)||!/^(?:tra cứu|theo dõi|đối chiếu)(?=\s|$)/iu.test(m[1]!)||/nhanh|chính xác|chân thực|đảm bảo|mất thông tin|dữ liệu|thời gian thực/iu.test(m[1]!))continue;
  parts[i-1]=previous.trimEnd().replace(/[.!?]$/u,'')+' nhằm '+m[1]+m[2]+m[3];parts[i]='';joined++;
 }
 return{text:parts.join(''),joined};
}
