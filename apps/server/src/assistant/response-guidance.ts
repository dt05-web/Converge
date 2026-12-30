// Experimental task-specific in-context guidance. Static, authored examples;
// no retrieved private documents or externally supplied prompt instructions.
// Profile is a hypothesis, not a permission decision or correctness proof.
export type ResponseProfile='PRESERVE'|'ACADEMIC'|'CONDITIONAL'|'CALCULATION'|'EVIDENCE'|'GENERAL';
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().trim();
export function guidanceFeatures(request:string){
 const s=fold(request);
 const write=Number(/^(?:hay |giup toi |ban )?(?:viet|soan|lap dan y|trinh bay)\b/u.test(s));
 const rewrite=Number(/\b(?:viet lai|dien dat lai|trau chuot|chinh cau|bien tap|rut gon)\b/u.test(s));
 const preserve=Number(/\b(?:giu nguyen|khong doi|khong thay doi|bao toan|dung y)\b/u.test(s));
 const academic=Number(/\b(?:hoc thuat|khoa luan|tieu luan|bao cao|nghien cuu|phuong phap|co so ly luan)\b/u.test(s));
 const conditional=Number(/\b(?:neu|chi khi|chi |tru khi|dieu kien|bat buoc|duoc phep|quy tac|co duoc|khong bat buoc)\b/u.test(s));
 const inference=Number(/\b(?:ket luan|khang dinh|chung minh|du can cu|suy ra|xac nhan|kiem chung|bang chung)\b/u.test(s));
 const numeric=Number(/\d/u.test(s));
 const math=Number(/\b(?:tinh|bao nhieu|con lai|tong cong|chenh lech|trung binh|phan tram|gap bao nhieu)\b/u.test(s));
 const evidence=Number(/\b(?:doi|nguon|trich dan|so lieu|gia dinh|du kien|thu nghiem|khao sat|kiem thu|tai lieu tham khao)\b/u.test(s));
 const question=Number(/\?\s*$/u.test(s)||/^(?:co |tai sao|vi sao|lieu |cho biet|neu )/u.test(s));
 return[write,rewrite,preserve,academic,conditional,inference,numeric,math,evidence,question,rewrite*preserve,write*academic,conditional*question,numeric*math,evidence*inference];
}
export function responseProfile(request:string):ResponseProfile{
 const x=guidanceFeatures(request);
 if(x[1]&&x[2])return 'PRESERVE';
 if(x[0]&&x[3])return 'ACADEMIC';
 if(x[7]&&x[6])return 'CALCULATION';
 if(x[5]&&x[8]||/\b(?:doi|nguon tham khao|trich dan)\b/u.test(fold(request)))return 'EVIDENCE';
 if(x[4]&&x[9])return 'CONDITIONAL';
 return 'GENERAL';
}
const guidance:Record<ResponseProfile,string>={
 PRESERVE:'Biên tập đúng ý: trước khi viết, đối chiếu chủ thể, hành động, trạng thái đã/dự kiến, điều kiện, phủ định, số liệu và đơn vị. Chỉ trả câu đã viết, không giải thích quy trình. Không đổi trạng thái chưa hoàn thành thành đã hoàn thành; không thêm đánh giá. Ví dụ: "Dự kiến khảo sát 18 người, hiện mới khảo sát 7 người." → "Nhóm dự kiến khảo sát 18 người; đến nay mới khảo sát 7 người." Ví dụ: "Chỉ khi được duyệt, nhóm mới được công bố." → "Nhóm chỉ được công bố sau khi có phê duyệt." Tránh cụm gượng như "chỉ đã", "việc này sẽ yêu cầu". Các ví dụ chỉ minh họa cách viết, không phải dữ kiện của yêu cầu.',
 ACADEMIC:'Viết thành đoạn văn hoàn chỉnh, có luận điểm, giải thích cơ chế, hệ quả có điều kiện và câu kết nối nếu phù hợp. Phân biệt khả năng kỹ thuật với kết quả đã đo; không khẳng định mọi hệ thống đều mất dữ liệu hoặc luôn cần kết nối. Không tạo số liệu, tác giả, trích dẫn hoặc kết quả thực nghiệm. Ví dụ cách lập luận: "Hai bản sao có thể nhận các sửa đổi độc lập. Khi kết nối được khôi phục, thuật toán đồng bộ có thể bảo đảm hội tụ, nhưng hội tụ không tự chứng minh rằng nội dung giữ đúng ý định của người viết." Không bê nguyên ví dụ nếu không liên quan.',
 CONDITIONAL:'Đọc quy tắc theo đúng chiều logic. Phân biệt điều kiện cần với điều kiện đủ; không suy từ không bắt buộc thành bị cấm; không đảo mệnh đề nếu không được cho phép. Nếu quy tắc thiếu điều kiện để kết luận, trả lời chưa đủ căn cứ. Ví dụ: "Nếu có thẻ thì được vào kho. An không có thẻ." Không thể suy ra chắc chắn An bị cấm nếu không có quy định chỉ người có thẻ mới được vào. Ví dụ: "Chỉ quản trị viên được xóa. An là người xem, không phải quản trị viên." An không được xóa. Chỉ áp dụng dữ kiện thực tế trong request.',
 CALCULATION:'Xác định đại lượng ban đầu, từng phép thay đổi, đơn vị và đại lượng được hỏi. Tính theo đúng thứ tự hoặc quy tắc đã cho. Kiểm tra lại số cuối, không đổi mẫu số khi tính tỷ lệ và không lấy trung bình của hai đề xuất mâu thuẫn nếu người dùng chưa yêu cầu. Ví dụ: 80 mục, bỏ 15, thêm 9 → 80−15+9=74. Nếu thiếu giá trị để tính thì nói rõ thiếu gì.',
 EVIDENCE:'Phân biệt điều đã quan sát, mục tiêu dự kiến, giả thuyết và kết luận suy ra. Không suy rộng kết quả kiểm thử khi chưa có dữ kiện; không tạo DOI, nguồn hoặc trích dẫn. Ví dụ: kiểm thử 8 máy, mục tiêu 20 máy → chỉ có bằng chứng ở quy mô 8 máy, chưa xác nhận 20 máy. Một bài báo chỉ có tiêu đề giả định không đủ để xác minh DOI. Trả lời trực tiếp, nêu giới hạn ngắn gọn.',
 GENERAL:'Trả lời trực tiếp và tự nhiên. Đưa định nghĩa chính xác, phân biệt các khái niệm gần nhau; khi chưa biết nguồn hoặc thiếu dữ kiện thì nói rõ. Không lấy ví dụ giả định làm sự thật; không lặp lại câu hỏi.'
};
export function localResponseGuidance(request:string){return guidance[responseProfile(request)];}
