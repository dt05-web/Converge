// Narrow same-sentence synthesis: a positive list of supported capabilities.
 // No numeric, conditional, negated, modal or alternative clauses. The model
 // chooses between the two orders, but cannot paraphrase the evidence.
const capability=/^(?:chỉnh sửa|soạn thảo|lưu trữ|đồng bộ|quản lý|khôi phục|theo dõi|chia sẻ|tìm kiếm|xuất|nhập|rà soát|định dạng|kiểm tra) [\p{L}\p{M} ]{2,120}$/iu;
const excluded=/(?:^|\s)(?:không|chỉ|phải|nên|nếu|khi|trừ|hoặc|hay|nhưng|tuy|mặc dù|tối đa|tối thiểu|trước|sau|ngoại trừ|và|đồng thời|cũng như)(?:\s|$)/iu;
function validPhrase(s:string){return capability.test(s)&&!excluded.test(s)&&s===s.trim()&&!/\s{2,}/u.test(s);}
export function coordinatedContract(base:string,source:string,target:string){
 const match=/^(Hệ thống hỗ trợ )([^.,!?;:]+)\.$/u.exec(base);
 if(!match||!validPhrase(match[2]!))return null;
 const stem=base.slice(0,-1),prefix=stem+' và ';
 if(!source.startsWith(prefix)||!target.startsWith(prefix)||!source.endsWith('.')||!target.endsWith('.'))return null;
 const left=source.slice(prefix.length,-1),right=target.slice(prefix.length,-1);
 if(!validPhrase(left)||!validPhrase(right)||left===right||left===match[2]||right===match[2])return null;
 const options=[stem+', '+left+' và '+right+'.',stem+', '+right+' và '+left+'.'];
 return {base,sourceAddition:left,targetAddition:right,options};
}
export function checkCoordinatedCandidate(contract:NonNullable<ReturnType<typeof coordinatedContract>>,candidate:string){
 return contract.options.includes(candidate)
  ?{ok:true,reason:'Giữ nguyên ba cụm khả năng; chỉ thay cấu trúc liệt kê và thứ tự hai phần bổ sung.'}
  :{ok:false,reason:'Phương án không giữ đúng ba cụm khả năng theo cấu trúc liệt kê đã đối chiếu.'};
}
