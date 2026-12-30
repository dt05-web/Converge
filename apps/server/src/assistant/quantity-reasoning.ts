// Exact, deliberately bounded arithmetic contracts. Unsupported language
// returns null, never a guessed interpretation. No eval, no document access.
export type ReceivedCount={unit:'phiếu'|'hồ sơ'|'mẫu';initial:number;invalid:number;addedValid:number;denominator:number;numerator:number;percentHundredths:number};
const normalize=(s:string)=>s.normalize('NFC').toLocaleLowerCase('vi').trim().replace(/[ \t]+/gu,' ');
const pattern=/^(?:một nhóm|nhóm khảo sát|nhóm nghiên cứu|nhóm kiểm thử) (?:thu được|đã thu được|nhận được|đã nhận|thu thập được) (\d{1,7}) (phiếu|hồ sơ|mẫu), (?:loại|loại bỏ) (\d{1,7}) (phiếu|hồ sơ|mẫu) không hợp lệ (?:rồi|sau đó|và) (?:nhận thêm|thu thêm|thu được thêm) (\d{1,7}) (phiếu|hồ sơ|mẫu) hợp lệ\.\s+tính tỷ lệ (phiếu|hồ sơ|mẫu) hợp lệ trên tổng số (phiếu|hồ sơ|mẫu) đã nhận, kể cả (phiếu|hồ sơ|mẫu) bị loại[.?]?$/u;
export function parseReceivedRatio(request:string):ReceivedCount|null{
 if(/[\r\n]/u.test(request))return null;
 const m=pattern.exec(normalize(request));if(!m)return null;
 const unit=m[2] as ReceivedCount['unit'];
 if([m[4],m[6],m[7],m[8],m[9]].some(u=>u!==unit))return null;
 const initial=Number(m[1]),invalid=Number(m[3]),addedValid=Number(m[5]);
 if(initial>1_000_000||invalid>initial||addedValid>1_000_000||initial+addedValid===0)return null;
 const denominator=initial+addedValid,numerator=initial-invalid+addedValid;
 // All inputs are bounded integer counts. Round to two decimal places, using
 // integer arithmetic rather than floating point rounding.
 const percentHundredths=Math.floor((numerator*20000+denominator)/(2*denominator));
 return{unit,initial,invalid,addedValid,denominator,numerator,percentHundredths};
}
export function formatReceivedRatio(r:ReceivedCount){
 const f=(n:number)=>n.toLocaleString('vi-VN');
 const percent=(r.percentHundredths/100).toLocaleString('vi-VN',{maximumFractionDigits:2});
 return 'Theo số liệu đã nêu, nếu toàn bộ '+r.unit+' còn lại sau khi loại đều hợp lệ:\n\n- Tổng số '+r.unit+' đã nhận: '+f(r.initial)+' + '+f(r.addedValid)+' = '+f(r.denominator)+'.\n- Số '+r.unit+' hợp lệ: '+f(r.initial)+' − '+f(r.invalid)+' + '+f(r.addedValid)+' = '+f(r.numerator)+'.\n- Tỷ lệ hợp lệ: '+f(r.numerator)+' / '+f(r.denominator)+' × 100% '+(r.numerator*10000===r.percentHundredths*r.denominator?'= ':'≈ ')+'**'+percent+'%**.\n\nMẫu số vẫn tính cả '+r.unit+' bị loại vì yêu cầu là tính trên toàn bộ số đã nhận.';
}
