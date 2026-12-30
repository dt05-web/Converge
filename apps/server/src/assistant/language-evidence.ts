// Evidence-backed, finite proposition recognizer. Not an open-domain
// fact checker. Unrecognized statements remain UNKNOWN; no claims of
// truth are made about the rest of the answer.
export const languageEvidence={
 'PYTHON-QUEUE-ORDER':{url:'https://docs.python.org/3.13/tutorial/datastructures.html#using-lists-as-queues',section:'5.1.2',retrieved:'2026-12-06',fact:'Phần tử thêm sớm nhất được lấy ra trước trong hàng đợi FIFO.'},
 'PYTHON-STACK-ORDER':{url:'https://docs.python.org/3.13/tutorial/datastructures.html#using-lists-as-stacks',section:'5.1.1',retrieved:'2026-12-06',fact:'Phần tử thêm muộn nhất được lấy ra trước trong ngăn xếp LIFO.'},
 'MDN-HTTP-NO-CACHE':{url:'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control#no-cache',section:'Response directives — no-cache',retrieved:'2026-12-06',fact:'Chỉ thị no-cache của phản hồi HTTP cho phép lưu phản hồi nhưng yêu cầu xác thực lại trước khi tái sử dụng.'},
 'MDN-HTTP-NO-STORE':{url:'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control#no-store',section:'Response directives — no-store',retrieved:'2026-12-06',fact:'Chỉ thị no-store của phản hồi HTTP yêu cầu cache không lưu phản hồi.'},
 'AZURE-CACHE-ASIDE':{url:'https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside',section:'Problems and considerations — Consistency',retrieved:'2026-12-06',fact:'Cache-Aside không bảo đảm tính nhất quán giữa cache và kho dữ liệu.'}
} as const;
type EvidenceId=keyof typeof languageEvidence;
export type EvidenceFinding={claim:string;status:'SUPPORTED'|'CONTRADICTED'|'UNKNOWN';sourceId:EvidenceId|null};
const clean=(s:string)=>s.normalize('NFC').toLocaleLowerCase('vi').trim().replace(/[.!?]+$/u,'').replace(/\s+/gu,' ');
// No accent folding or deleting qualifiers. A full-clause parse is
// required to avoid treating a shared phrase as an identical proposition.
export function simpleProposition(text:string):{subject:'fifo'|'lifo';order:'first'|'last'}|null{
 const s=clean(text).replace(/^(?:[-*+•]\s+)/u,'');
 const m=/^(fifo|lifo)(?:\s*\([^()]+\))?\s*(?::|là)?\s*(.+)$/u.exec(s);
 if(!m)return null;
 const first=/^(?:vào trước ra trước|đầu vào trước thì ra trước|(?:phần tử )?(?:được )?(?:thêm|đưa vào|nhập vào) (?:đầu tiên|sớm nhất|trước nhất|trước) (?:sẽ )?(?:được )?lấy ra trước|lấy phần tử (?:theo thứ tự thêm vào|theo thứ tự được thêm vào))$/u;
 const last=/^(?:vào sau ra trước|đầu vào sau thì ra trước|(?:phần tử )?(?:được )?(?:thêm|đưa vào|nhập vào) (?:cuối cùng|muộn nhất|sau cùng|sau) (?:sẽ )?(?:được )?lấy ra trước|lấy phần tử (?:theo thứ tự ngược lại với thứ tự thêm vào|ngược thứ tự thêm vào))$/u;
 return first.test(m[2]!)?{subject:m[1] as 'fifo'|'lifo',order:'first'}:last.test(m[2]!)?{subject:m[1] as 'fifo'|'lifo',order:'last'}:null;
}
export function inspectEvidenceClaim(claim:string):EvidenceFinding{
 const order=simpleProposition(claim);
 if(order)return{claim,status:(order.subject==='fifo')===(order.order==='first')?'SUPPORTED':'CONTRADICTED',sourceId:order.subject==='fifo'?'PYTHON-QUEUE-ORDER':'PYTHON-STACK-ORDER'};
 const s=clean(claim).replace(/^(?:[-*+•]\s+)/u,'');
 const cache=/^(?:mô hình |mẫu |phương thức )?cache-aside (không |luôn )?(?:bảo đảm|đảm bảo) tính nhất quán giữa (?:cache|bộ nhớ đệm) và (?:kho dữ liệu|nguồn dữ liệu|cơ sở dữ liệu)$/u.exec(s);
 if(cache&&cache[1])return{claim,status:cache[1]==='không '?'SUPPORTED':'CONTRADICTED',sourceId:'AZURE-CACHE-ASIDE'};
 // Explicit HTTP response directive scope is required; Fetch API cache
 // modes and historical navigation are not evaluated here.
 const http=/^chỉ thị (no-cache|no-store) của phản hồi http (cho phép|không cho phép|cấm) (?:cache|bộ nhớ đệm) lưu phản hồi$/u.exec(s);
 if(http){
  const allow=http[2]==='cho phép',expected=http[1]==='no-cache';
  return{claim,status:allow===expected?'SUPPORTED':'CONTRADICTED',sourceId:expected?'MDN-HTTP-NO-CACHE':'MDN-HTTP-NO-STORE'};
 }
 const revalidate=/^chỉ thị no-cache của phản hồi http (yêu cầu|không yêu cầu) xác thực lại phản hồi đã lưu trước khi tái sử dụng$/u.exec(s);
 if(revalidate)return{claim,status:revalidate[1]==='yêu cầu'?'SUPPORTED':'CONTRADICTED',sourceId:'MDN-HTTP-NO-CACHE'};
 return{claim,status:'UNKNOWN',sourceId:null};
}
// A small compositional semantic duplicate check: map entire simple
// statements to a canonical predicate while preserving subject, scope,
// polarity, numeric modifiers, and conditions by abstaining otherwise.
export function boundedMeaningKey(text:string):string|null{
 const order=simpleProposition(text);
 if(order)return 'order:'+order.subject+':'+order.order;
 const s=clean(text);
 const recovery=/^(?:sao lưu dữ liệu|việc sao lưu dữ liệu|bản sao lưu) (?:giúp|hỗ trợ|cho phép) (?:khôi phục|phục hồi) (?:dữ liệu|thông tin) (?:khi|sau khi) (?:xảy ra sự cố|có sự cố)$/u;
 if(recovery.test(s))return 'backup:recovery:incident';
 const cacheCapacity=/^(?:bộ nhớ đệm|cache) (?:có dung lượng hữu hạn|có dung lượng giới hạn|chỉ lưu được lượng dữ liệu giới hạn|không thể lưu trữ dữ liệu vô hạn)$/u;
 if(cacheCapacity.test(s))return 'cache:finite-capacity';
 return null;
}
