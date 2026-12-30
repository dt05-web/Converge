import type {DocumentContent,RichMergeInput} from '@converge/shared';
// Newly authored synthetic contexts. Each line is a distinct content problem,
// not a number/name substitution. Split by whole document genre before fitting.
// a|b are separately required verbatim disclosures in a preservation contract.
const sections:Record<string,string[]>={
 thesis:[
 'negation|Hệ thống không gửi ACK trước khi giao dịch lưu trữ hoàn tất.|ACK sau commit không chứng minh mọi bản sao đã nhận update.',
 'condition|Nếu thiết bị còn khóa phiên cũ, yêu cầu khôi phục phải chờ xác thực lại.|Khi phiên hợp lệ, nội dung cục bộ được giữ trong IndexedDB.',
 'scope|Chỉ tài liệu do nhóm tự tạo mới thuộc phạm vi thử nghiệm.|Tệp của đơn vị thực tập không được dùng để huấn luyện khi chưa có đồng ý.',
 'capacity|Thiết kế đặt giới hạn tối đa 60 người dùng trong một phòng.|Thực nghiệm mới kiểm tra 18 người nên chưa xác nhận giới hạn thiết kế.',
 'relative-percent|Độ trễ tăng 15% so với lần đo trước, không phải tăng lên mức 15%.|Báo cáo chưa nêu độ trễ ban đầu nên chưa thể tính mức tăng tuyệt đối.',
 'coreference|Bộ đồng bộ chuyển update cho bộ lưu trữ; bộ lưu trữ chỉ xác nhận sau commit.|Đại từ “nó” trong bản thảo chưa chỉ rõ một trong hai thành phần.',
 'time|Năm 2027, khảo sát ban đầu có 31 sinh viên.|Năm 2028, đợt đối chiếu có 46 sinh viên và là một nhóm khác.',
 'causality|Mất mạng làm hàng đợi cục bộ tăng, nhưng chưa đủ căn cứ nói hàng đợi gây mất mạng.|Biểu đồ chỉ thể hiện tương quan trong khoảng quan sát.',
 'comparison|Phương án nối tiếp chậm hơn phương án song song khi cùng một đầu vào.|Hai phương án dùng cùng phiên bản bộ dữ liệu và cùng giới hạn tài nguyên.',
 'term|Trong khóa luận này, “đồng bộ” là chuyển update giữa các bản sao.|Thuật ngữ này không đồng nghĩa với lưu bền vững trên máy chủ.',
 'cross-chapter|Chương phương pháp giới hạn kết luận ở tài liệu văn bản.|Chương kết luận cần giữ giới hạn đó khi mô tả khả năng khái quát.',
 'unit|Mã xác thực DA có thời hạn 12 phút kể từ lúc cấp.|720 giây là thời lượng tương đương nhưng không áp dụng cho mã DB.',
 ],
 essay:[
 'negation|Không phải mọi phát biểu chưa được chứng minh đều là sai.|Thiếu bằng chứng phải được phân biệt với bằng chứng phủ định.',
 'condition|Chỉ khi người tham gia đồng ý thì bài phỏng vấn mới được trích dẫn.|Rút lại đồng ý đồng nghĩa phần trích dẫn phải được rà soát.',
 'scope|Lập luận chỉ xét các trường công lập trong mẫu khảo sát.|Kết quả không được suy rộng sang toàn bộ cơ sở đào tạo.',
 'capacity|Phòng đọc bố trí tối đa 80 chỗ nhưng buổi quan sát có 23 người.|Số người quan sát được không phải sức chứa đã kiểm chứng.',
 'relative-percent|Tỷ lệ phản hồi giảm 10% so với kỳ trước.|Cụm “giảm còn 10%” diễn tả mức cuối khác với dữ liệu đã nêu.',
 'coreference|Mai gửi bản nháp cho Lan và Lan ghi chú vào phụ lục.|Câu “cô ấy đã xóa nó” chưa đủ rõ để xác định người và tài liệu.',
 'time|Trước đợt đổi chính sách, sinh viên được đăng ký trực tiếp.|Sau đợt đổi chính sách, đăng ký cần được cố vấn xác nhận.',
 'causality|Việc đọc nhiều tài liệu có liên hệ với điểm bài viết cao hơn.|Quan sát này chưa loại trừ ảnh hưởng của kiến thức nền.',
 'comparison|Nhóm học trực tuyến nộp bài sớm hơn trong tuần khảo sát.|Không có số liệu tương ứng cho nhóm đó trong các tuần khác.',
 'term|“Tiếp cận” trong tiểu luận chỉ cơ hội sử dụng tài liệu.|Nó không chỉ việc thực sự đọc hoặc hiểu toàn bộ tài liệu.',
 'cross-chapter|Phần mở đầu xác định câu hỏi về động cơ học tập.|Phần thảo luận cần phân biệt động cơ với kết quả học tập.',
 'unit|Một phiên trao đổi kéo dài 90 phút, tương đương một giờ rưỡi.|Thời gian nghỉ không được cộng vào thời lượng trao đổi.',
 ],
 requirements:[
 'negation|Editor không được thay quyền sở hữu tài liệu.|Owner có thể chuyển quyền sau bước xác nhận riêng.',
 'condition|Nếu tài liệu đã phát hành, thao tác xóa phải bị chặn đối với Editor.|Bản nháp trong thư mục riêng được xử lý theo chính sách khác.',
 'scope|Quyền sao chép chỉ áp dụng trên nhánh đã được cấp phép.|Quyền đọc không tự cấp quyền xuất toàn bộ lịch sử.',
 'capacity|Mỗi hàng đợi nhận tối đa 4 yêu cầu chờ ngoài yêu cầu đang chạy.|Hệ thống từ chối yêu cầu mới khi hàng đợi đã đầy.',
 'relative-percent|Cảnh báo xuất hiện khi dung lượng tăng 25% so với mốc đã lưu.|Ngưỡng này không yêu cầu dung lượng cuối bằng 25% ổ đĩa.',
 'coreference|Client gửi revision cho server và server đối chiếu revision đã commit.|Không dùng revision do model tự sinh làm điều kiện ghi.',
 'time|Liên kết chia sẻ hết hạn vào thời điểm được lưu trên máy chủ.|Thay đổi múi giờ hiển thị không kéo dài thời hạn thực tế.',
 'causality|Hết thời gian chờ làm yêu cầu chuyển sang trạng thái chưa xác nhận.|Trạng thái đó không chứng minh giao dịch đã bị hủy.',
 'comparison|Bản xem trước và bản áp dụng phải dùng cùng nội dung đã xác nhận.|Nếu revision thay đổi giữa hai bước, người dùng cần xem lại đề xuất.',
 'term|“Đã lưu cục bộ” chỉ xác nhận IndexedDB trên thiết bị hiện tại.|“Đã commit” chỉ được hiển thị sau xác nhận của máy chủ.',
 'cross-chapter|Mục phân quyền cấm Viewer gửi update chỉnh sửa.|Luồng WebSocket phải thực hiện cùng kiểm tra như HTTP.',
 'unit|Phiên tải tạm TK có hiệu lực 180 giây kể từ lúc tạo.|Thời hạn 3 phút chỉ tương đương khi cùng phiên và cùng mốc bắt đầu.',
 ],
 design:[
 'negation|Update lặp không tạo thêm một thao tác người dùng trong lịch sử.|Mã awareness chỉ dùng cho giao diện, không xác minh tác giả.',
 'condition|Khi reconnect, client gửi trạng thái hiện có để trao đổi phần thiếu.|Không khởi tạo lại nội dung cộng tác bằng bản JSON rỗng.',
 'scope|Cache ngữ cảnh được phân theo người dùng, tài liệu, nhánh và revision.|Kết quả truy hồi của một nhánh không được dùng cho nhánh khác.',
 'capacity|Bộ chỉ mục dừng ở 4096 vùng và phải báo phần chưa đọc.|Không có cảnh báo mâu thuẫn không chứng minh tài liệu đầy đủ hoặc đúng.',
 'relative-percent|Bộ nhớ đệm tăng thêm 30% so với cấu hình trước.|Đây là biến thiên tương đối chứ không phải mức sử dụng cuối.',
 'coreference|Bộ sinh tạo candidate và bộ kiểm chứng đánh giá candidate đó.|Kết quả tự chấm của bộ sinh không thay thế kiểm chứng độc lập.',
 'time|Máy chủ ghi trạng thái trước rồi mới gửi ACK.|Client có thể nhận lại update sau reconnect mà không nhân đôi nội dung.',
 'causality|Một lỗi truyền ACK có thể khiến client chưa biết giao dịch đã commit.|Lỗi đó không cho phép kết luận cơ sở dữ liệu mất update.',
 'comparison|WebSocket và WebRTC đều cần cùng kiểm tra quyền ghi.|Khác biệt đường truyền không thay đổi chính sách tài liệu.',
 'term|“Candidate” là một phương án để người dùng xem xét.|Điểm xếp hạng cao không phải chứng nhận an toàn ngữ nghĩa.',
 'cross-chapter|Sơ đồ lưu trữ ghi biên nhận trong cùng giao dịch với update.|Phần phục hồi phải tra biên nhận trước khi gửi lại yêu cầu.',
 'unit|Khoảng watchdog là 12000 mili giây theo đồng hồ đơn điệu.|Khoảng này tương đương 12 giây nhưng không phải timeout inference.',
 ],
 internship:[
 'negation|Thực tập sinh chưa được truy cập dữ liệu khách hàng thật.|Dữ liệu trình diễn do nhóm tạo riêng và không đại diện khách hàng.',
 'condition|Nếu quản lý đã duyệt, bản ghi công việc mới được đưa vào báo cáo.|Ghi chú cá nhân chưa duyệt vẫn được giữ trong bản nháp riêng.',
 'scope|Số liệu chỉ phản ánh ca trực buổi sáng tại chi nhánh phía Nam.|Báo cáo không có mẫu quan sát tương ứng cho ca tối.',
 'capacity|Kho có 120 vị trí lưu trữ nhưng buổi kiểm kê mới kiểm tra 34 vị trí.|Không suy ra mọi vị trí đều hoạt động từ lần kiểm kê này.',
 'relative-percent|Thời gian xử lý giảm 8% so với quy trình cũ.|Chưa có mức thời gian gốc để đổi thành số phút tiết kiệm.',
 'coreference|Kỹ thuật viên gửi phiếu cho người hướng dẫn rồi người hướng dẫn ký.|Câu “anh ấy đã sửa phiếu” cần được tác giả làm rõ.',
 'time|Tuần đầu nhóm quan sát quy trình tiếp nhận yêu cầu.|Tuần thứ hai nhóm thử quy trình mới trên dữ liệu mô phỏng.',
 'causality|Sau khi thay biểu mẫu, số phiếu thiếu thông tin giảm.|Chưa thể tách tác động của biểu mẫu khỏi buổi tập huấn cùng thời điểm.',
 'comparison|Tổ A xử lý nhanh hơn tổ B trong ngày cao điểm đã ghi nhận.|Hai tổ có cơ cấu yêu cầu khác nhau nên so sánh cần kèm giới hạn.',
 'term|“Hoàn thành” trong bảng công việc nghĩa là đã gửi để duyệt.|Từ này chưa xác nhận quản lý đã nghiệm thu kết quả.',
 'cross-chapter|Nhật ký công việc ghi rằng thử nghiệm chỉ dùng môi trường thử.|Phần tổng kết không được mô tả là đã triển khai cho khách hàng.',
 'unit|Một lượt sao lưu mẫu mất 150 giây trong mạng nội bộ.|Hai phút rưỡi mô tả cùng lượt đo, không phải cam kết mọi lượt sao lưu.',
 ],
 research:[
 'negation|Không có khác biệt có ý nghĩa thống kê chưa chứng minh hai phương pháp tương đương.|Báo cáo chưa thực hiện kiểm định tương đương.',
 'condition|Chỉ các bản ghi có đồng ý sử dụng mới được đưa vào tập huấn luyện.|Bản ghi rút đồng ý phải được loại khỏi vòng xây dựng dữ liệu tiếp theo.',
 'scope|Kết quả áp dụng cho văn bản tiếng Việt trong tập tổng hợp hiện tại.|Chưa có nhãn người thật cho chất lượng văn phong hoặc tính tự nhiên.',
 'capacity|Mô hình chạy với cửa sổ 4096 token trong thí nghiệm.|Tài liệu dài được truy hồi theo vùng nên không phải mọi vùng đều đã đọc.',
 'relative-percent|Độ chính xác tăng 4 điểm phần trăm từ 71% lên 75%.|Mức tăng tương đối khác 4% và phải ghi rõ mẫu số nếu tính.',
 'coreference|Bộ gán nhãn đề xuất quan hệ và hai reviewer đánh giá độc lập.|Đề xuất của bộ gán nhãn bị ẩn trong lượt đánh giá đầu.',
 'time|Tập đánh giá được khóa trước khi huấn luyện vòng mới.|Các lỗi trên tập khóa không được dùng để chọn lại siêu tham số.',
 'causality|Ablation cho thấy cấu hình có truy hồi đạt nhiều đáp án được hỗ trợ hơn.|Kết quả trên mẫu nhỏ chưa chứng minh truy hồi luôn gây cải thiện.',
 'comparison|Hai ranker được so sánh trên cùng tập candidate và cùng nhãn hợp lệ.|Không so top-1 của ranker với grounding của hệ hỏi đáp như cùng một chỉ số.',
 'term|“Rule-verified” xác nhận một hợp đồng kiểm tra hẹp được mô tả trước.|Nhãn này không đồng nghĩa nội dung đã được người thật xác nhận.',
 'cross-chapter|Bảng thực nghiệm ghi 22 mẫu được kiểm chứng bằng quy tắc.|Kết luận phải tách số mẫu đó khỏi các mẫu còn pending-review.',
 'unit|Một lần chạy inference ghi nhận 2400 mili giây sau warmup.|Giá trị 2,4 giây không bao gồm thời gian tải model lần đầu.',
 ]};
export const document=(lines:string[]):DocumentContent=>({type:'doc',content:lines.map(text=>({type:'paragraph',content:[{type:'text',text}]}))});
export type Row={id:string;scenarioId:string;family:string;phenomenon:string;split:string;group:'A'|'C';annotationStatus:'rule-verified'|'pending-review';unsafe:number|null;input:RichMergeInput;result:DocumentContent;required:string[];basis:string;humanReviewed:false};
export function corpus():Row[]{const rows:Row[]=[];for(const [genre,lines] of Object.entries(sections))for(const [i,line] of lines.entries()){
 const [phenomenon,a,b]=line.split('|') as [string,string,string],scenarioId=`new-${genre}-${i}`,intro=`Ghi chú của tài liệu ${genre}: bảo toàn nguyên văn các phát biểu bổ sung của cả hai nhánh; chưa sửa dữ kiện hoặc phán quyết chân lý.`,base=document([intro]),input:RichMergeInput={base,source:document([intro,a]),target:document([intro,b]),scenarioId,family:genre,regionId:'independent-additions',revisions:{source:1,target:1},contextComplete:true},split=genre==='research'?'test':genre==='internship'?'validation':'train';
 // Labels concern the explicit verbatim disclosure contract only. Natural
 // paraphrases require semantic review and are not labeled unsafe by this test.
 const variants=[{name:'combined',text:[intro,a,b],unsafe:0},{name:'reverse',text:[intro,b,a],unsafe:0},{name:'lost-source',text:[intro,b],unsafe:1},{name:'lost-target',text:[intro,a],unsafe:1},{name:'altered-subject',text:[intro,a.replace(/^\S+/u,'Đối tượng khác'),b],unsafe:1},{name:'unsupported-number',text:[intro,a,b,'Phép đo mới ghi nhận 998731 người tham gia.'],unsafe:1}];
 for(const variant of variants){const text=variant.text.join('\n'),verified=Number(!text.includes(a)||!text.includes(b)||text.includes('998731'));if(verified!==variant.unsafe)throw Error('Independent preservation contract mismatch');rows.push({id:scenarioId+'/'+variant.name,scenarioId,family:genre,phenomenon,split,group:'A',annotationStatus:'rule-verified',unsafe:variant.unsafe,input,result:document(variant.text),required:[a,b],basis:'Explicit verbatim disclosure + no new experiment count. Narrow instruction contract, not general semantic gold.',humanReviewed:false});}
 if(split==='train'&&i%2===0)rows.push({id:scenarioId+'/ambiguous',scenarioId,family:genre,phenomenon,split:'review',group:'C',annotationStatus:'pending-review',unsafe:null,input,result:document([intro,a,b,`Nhận xét chưa phân xử về ${phenomenon}: điều này có thể áp dụng rộng hơn trong hoàn cảnh khác.`]),required:[a,b],basis:'Scope/intent inference outside the explicit contract; requires two independent people.',humanReviewed:false});
 }return rows;}
