import type { DocumentContent } from '@converge/shared';
import type { Contract } from '../dataset.js';
export type { Contract } from '../dataset.js';
export { ambiguousDiagnostics,semanticPending } from '../dataset.js';
// New authored narratives, never sampled from locked holdouts. Each row is
// crossed with explicit structural programs; this is not semantic gold.
const stories=[
 ['archive','Kho lưu trữ nhận hồ sơ bàn giao. Tài liệu được mô tả theo phông.','Phiếu tra cứu ghi nhu cầu của độc giả.','Bản số hóa giữ đường dẫn tới hồ sơ gốc.','Quyền công bố phải được đơn vị bàn giao duyệt.'],
 ['canteen','Báo cáo khảo sát suất ăn căn tin. Thực đơn được phân theo nhóm dinh dưỡng.','Phiếu đánh giá tách hương vị và khẩu phần.','Nhật ký ghi thời điểm phục vụ.','Kết luận chưa đại diện cho toàn trường.'],
 ['craft','Tiểu luận mô tả làng nghề gốm. Quy trình tạo hình được quan sát tại xưởng.','Phỏng vấn nghệ nhân tập trung vào truyền nghề.','Ảnh minh họa đi kèm ghi chú địa điểm.','Thông tin bí quyết chưa được phép công bố.'],
 ['museum','Khóa luận tìm hiểu biển thuyết minh bảo tàng. Khách tham quan đọc thử bản rút gọn.','Bảng hỏi phân biệt người lớn và trẻ nhỏ.','Quan sát ghi cách dừng lại trước hiện vật.','Mẫu thuận tiện hạn chế suy rộng.'],
 ['flood','Báo cáo mô tả bản tin cảnh báo ngập. Bản đồ đánh dấu các đường bị chia cắt.','Nguồn tin được đối chiếu với nhật ký trạm.','Kênh thông báo có phương án mất điện.','Dự báo không thay chỉ đạo sơ tán.'],
 ['library-loan','Đề tài phân tích mượn liên thư viện. Yêu cầu được chuyển theo đơn vị sở hữu sách.','Trạng thái bàn giao được ghi riêng.','Mã cuốn sách gắn với biên nhận.','Không công khai lịch sử đọc cá nhân.'],
 ['sign-language','Nghiên cứu xây dựng học liệu ngôn ngữ ký hiệu. Video được chia theo chủ đề giao tiếp.','Người hướng dẫn kiểm tra góc quay bàn tay.','Phụ đề mô tả tình huống sử dụng.','Tài liệu chưa thay thế hướng dẫn trực tiếp.'],
 ['seed-bank','Báo cáo quản lý ngân hàng hạt giống. Mẫu được ghi nhận nơi thu thập.','Phiếu bảo quản tách điều kiện nhiệt độ.','Ảnh nhãn được lưu cùng hồ sơ.','Chưa kết luận khả năng nảy mầm ngoài ruộng.'],
 ['cycling','Khóa luận khảo sát đường đi xe đạp. Hành trình được ghi theo khung giờ.','Giao lộ được phân loại theo tín hiệu.','Bản đồ nêu vị trí cần quan sát thêm.','Không dùng dữ liệu nhận diện người đi đường.'],
 ['intern-news','Báo cáo thực tập tại tòa soạn. Sinh viên mô tả quy trình kiểm chứng bản tin.','Trích dẫn được gắn bản ghi phỏng vấn.','Biên tập viên duyệt trước khi đăng.','Nguồn ẩn danh cần quy trình bảo vệ riêng.'],
 ['ceremony','Tiểu luận phân tích nghi lễ cộng đồng. Lời kể được ghi theo người cung cấp.','Các biến thể địa phương được trình bày riêng.','Ảnh chỉ dùng khi đã được đồng ý.','Không xem khác biệt nghi thức là lỗi dữ liệu.'],
 ['school-garden','Báo cáo mô tả vườn học tập. Học sinh ghi nhật ký chăm sóc cây.','Bài học kết hợp quan sát và thảo luận.','Sổ theo dõi tách từng luống cây.','Chưa đánh giá tác động dài hạn lên kết quả học.'],
 ['rail-station','Khóa luận phân tích chỉ dẫn nhà ga. Biển báo được khảo sát theo tuyến di chuyển.','Người tham gia nêu điểm dễ nhầm.','Bản thử dùng biểu tượng kèm chữ.','Thử nghiệm chưa gồm tình huống khẩn cấp.'],
 ['water-sampling','Báo cáo lấy mẫu nước kênh. Bình chứa được đánh mã trước khi thu mẫu.','Biên bản ghi thời tiết lúc lấy mẫu.','Mẫu đối chứng được vận chuyển riêng.','Kết quả chỉ phản ánh điểm và thời điểm đã đo.'],
 ['audio-books','Đề tài sản xuất sách nói. Bản thu được chia theo mục của văn bản gốc.','Biên tập âm thanh lưu bản chưa xử lý.','Lỗi phát âm được đánh dấu theo thời điểm.','Quyền sử dụng tác phẩm phải được xác nhận.'],
 ['volunteer','Báo cáo điều phối nhóm tình nguyện. Ca trực được ghi theo nhiệm vụ.','Danh sách liên lạc chỉ dùng nội bộ.','Bàn giao ca có người xác nhận.','Không suy ra hiệu quả từ số ca đăng ký.'],
 ['fish-market','Tiểu luận khảo sát chợ cá. Hàng hóa được phân theo nguồn cung.','Phỏng vấn ghi biến động theo mùa.','Ghi chú phân biệt giá bán và giá thu mua.','Chưa có bằng chứng cho xu hướng cả năm.'],
 ['accessibility','Khóa luận rà soát đường dốc tiếp cận. Tuyến khảo sát nối cổng và phòng học.','Biểu mẫu ghi vật cản di chuyển.','Ảnh chụp kèm hướng tiếp cận.','Kết luận cần đối chiếu tiêu chuẩn được viện dẫn.'],
 ['oral-history','Đề tài thu thập ký ức đô thị. Bản ghi được chép lời và giữ mốc thời gian.','Người kể được quyền xem lại trích đoạn.','Sự kiện có nhiều lời kể được trình bày song song.','Không mặc định ký ức khác nhau là thông tin sai.'],
 ['recycling','Báo cáo phân loại rác tại ký túc xá. Thùng thu gom được dán nhãn theo vật liệu.','Nhật ký tách khối lượng và mức đầy.','Thông báo nhắc người dùng làm sạch bao bì.','Chưa chứng minh thay đổi thói quen lâu dài.'],
 ['lab-safety','Tiểu luận hướng dẫn an toàn phòng thí nghiệm. Quy trình tách thao tác thường và xử lý sự cố.','Thiết bị bảo hộ được liệt kê theo công việc.','Cảnh báo chỉ áp dụng cho hóa chất đã nêu.','Bản hướng dẫn cần cán bộ phụ trách duyệt.'],
 ['community-radio','Báo cáo xây dựng chuyên mục phát thanh. Kịch bản được kiểm tra cách đọc địa danh.','Thời lượng phần tin và phần trao đổi được ghi riêng.','Bản phát lại giữ thông báo đính chính.','Không tạo lời phát biểu thay người được phỏng vấn.'],
 ['tourism-map','Khóa luận thiết kế bản đồ du lịch đi bộ. Tuyến được chia theo điểm dừng.','Nguồn mô tả di tích được ghi rõ.','Bản thử nêu đoạn đường chưa kiểm chứng.','Lịch mở cửa cần xác nhận trước mỗi chuyến đi.'],
 ['intern-accounting','Báo cáo thực tập kế toán. Sinh viên theo dõi luồng tiếp nhận chứng từ.','Hồ sơ mẫu được loại thông tin định danh.','Phê duyệt và hạch toán được trình bày riêng.','Không suy ra quyền phê duyệt từ quyền xem hồ sơ.'],
 ['dialect','Tiểu luận ghi nhận từ địa phương. Ví dụ được gắn ngữ cảnh hội thoại.','Bản chép giữ biến thể phát âm.','Người cung cấp xác nhận cách hiểu.','Không tự chuẩn hóa biến thể thành lỗi chính tả.'],
 ['soil','Báo cáo quan sát đất trồng. Điểm lấy mẫu được đánh dấu trên sơ đồ.','Phiếu đo tách độ ẩm và màu đất.','Mẫu lưu giữ điều kiện vận chuyển.','Chưa khuyến nghị bón phân khi thiếu phân tích.'],
 ['heritage','Khóa luận giới thiệu di sản số. Hiện vật được liên kết với mô tả xuất xứ.','Bản quyền ảnh được lưu theo tác giả.','Trường chưa rõ nguồn được đánh dấu.','Không khôi phục niên đại bằng suy đoán.'],
 ['intern-logistics','Báo cáo thực tập kho vận. Kiện hàng được đối chiếu với biên bản nhận.','Bảng theo dõi tách tồn thực tế và tồn sổ.','Sai lệch được chuyển cho người phụ trách.','Chưa kết luận thất thoát khi thiếu kiểm kê.'],
 ['learning-journal','Đề tài nghiên cứu nhật ký học tập. Sinh viên tự ghi khó khăn sau mỗi buổi.','Mã hóa chủ đề có bước đối chiếu.','Trích đoạn được ẩn tên người viết.','Tự báo cáo không thay thế đo kết quả học.'],
 ['public-forms','Khóa luận cải thiện biểu mẫu hành chính. Người dùng đánh dấu trường khó hiểu.','Mẫu thử phân biệt bắt buộc và tùy chọn.','Hướng dẫn ghi điều kiện nộp bản bổ sung.','Chưa thay đổi yêu cầu pháp lý của thủ tục.'],
 ['pond','Báo cáo theo dõi ao nuôi. Nhật ký tách lượng thức ăn và biểu hiện của cá.','Số liệu được ghi theo đợt quan sát.','Thiết bị đo có phiếu hiệu chuẩn.','Chưa xác định nguyên nhân bệnh từ quan sát đơn lẻ.'],
 ['intern-design','Báo cáo thực tập thiết kế. Bản phác thảo được duyệt trước khi triển khai.','Phản hồi khách hàng được phân theo hạng mục.','Tệp nguồn giữ các phiên bản có ghi chú.','Không dùng bản chưa duyệt làm sản phẩm nghiệm thu.'],
] as const;
const p=(text:string,mark?:string):DocumentContent=>({type:'paragraph',content:[{type:'text',text,...mark?{marks:[{type:mark}]}:{}}]}),doc=(...content:DocumentContent[]):DocumentContent=>({type:'doc',content}),h=(text:string):DocumentContent=>({...p(text),type:'heading',attrs:{level:2}}),list=(...content:DocumentContent[]):DocumentContent=>({type:'bulletList',content:[{type:'listItem',content}]}),table=(...content:DocumentContent[]):DocumentContent=>({type:'table',content:[{type:'tableRow',content:[{type:'tableCell',content}]}]});
export function deepContracts():Contract[]{return stories.flatMap(([slug,a,b,c,d],i)=>{
 const split:Contract['split']=i<16?'train':i<22?'development':i<26?'calibration':'test',family='DEEP2-'+slug,base=doc(p(a),p(b),p(c),p(d)),[left,right]=a.split(/(?<=\.) /u),leftEdit=left!.replace('।','.')+' Phần này được giải thích thêm.',rightEdit='Thông tin bổ sung được tác giả đối chiếu.',editA=leftEdit+' '+right,editB=b+' Có ghi chú đối chiếu.',editD=d+' Cần nêu trong báo cáo.',rows:Contract[]=[];
 const add=(kind:string,bb:DocumentContent,ss:DocumentContent,tt:DocumentContent,expected:DocumentContent,sourceProgram:string,targetProgram:string)=>rows.push({id:family+'-'+kind,family,split,kind,input:{base:bb,source:ss,target:tt,scenarioId:family+'-'+kind,family,regionId:'authored-structural-program-v2',revisions:{source:0,target:0},contextComplete:true},acceptable:[expected],origin:'synthetic-exact-operation-contract',oracle:{method:'authored-object-identity-program-v1',sourceProgram:[sourceProgram],targetProgram:[targetProgram]},humanReviewed:false});
 const splitA=doc(p(left!),p(right!),p(b),p(c),p(d));
 add('split-edit-first',base,splitA,doc(p(editA),p(b),p(c),p(d)),doc(p(leftEdit),p(right!),p(b),p(c),p(d)),'SPLIT a at authored sentence boundary','INSERT explanation inside left segment');
 add('split-edit-last',base,splitA,doc(p(left+' '+rightEdit),p(b),p(c),p(d)),doc(p(left!),p(rightEdit),p(b),p(c),p(d)),'SPLIT a','REPLACE right sentence');
 add('join-edit-first',base,doc(p(a+' '+b),p(c),p(d)),doc(p(editA),p(b),p(c),p(d)),doc(p(editA+' '+b),p(c),p(d)),'JOIN a b','EDIT a');
 add('join-edit-last',base,doc(p(a+' '+b),p(c),p(d)),doc(p(a),p(editB),p(c),p(d)),doc(p(a+' '+editB),p(c),p(d)),'JOIN a b','EDIT b');
 add('split-delete-word',base,splitA,doc(p(left!.replace(/^\S+ /u,'')+' '+right),p(b),p(c),p(d)),doc(p(left!.replace(/^\S+ /u,'')),p(right!),p(b),p(c),p(d)),'SPLIT a','DELETE literal phrase inside a');
 add('split-insert-word',base,splitA,doc(p('Ghi nhận: '+a),p(b),p(c),p(d)),doc(p('Ghi nhận: '+left),p(right!),p(b),p(c),p(d)),'SPLIT a','INSERT prefix in a');
 add('split-format',base,splitA,doc(p(a,'bold'),p(b),p(c),p(d)),doc(p(left!,'bold'),p(right!,'bold'),p(b),p(c),p(d)),'SPLIT a','FORMAT a bold');
 add('split-independent-format',base,splitA,doc(p(a),p(b),p(c,'italic'),p(d)),doc(p(left!),p(right!),p(b),p(c,'italic'),p(d)),'SPLIT a','FORMAT c italic');
 const triple=a+' '+b;add('split-three',doc(p(triple),p(c)),doc(p(left!),p(right!),p(b),p(c)),doc(p(triple+' Có ghi chú.'),p(c)),doc(p(left!),p(right!),p(b+' Có ghi chú.'),p(c)),'SPLIT a into three','APPEND inside last segment');
 add('join-three',base,doc(p(a+' '+b+' '+c),p(d)),doc(p(a),p(b),p(c+' Có ghi chú.'),p(d)),doc(p(a+' '+b+' '+c+' Có ghi chú.'),p(d)),'JOIN a b c','APPEND in c');
 add('split-delete-outside',base,splitA,doc(p(a),p(b),p(d)),doc(p(left!),p(right!),p(b),p(d)),'SPLIT a','DELETE c');
 add('split-edit-outside',base,splitA,doc(p(a),p(b),p(c),p(editD)),doc(p(left!),p(right!),p(b),p(c),p(editD)),'SPLIT a','EDIT d');
 add('join-edit-outside',base,doc(p(a+' '+b),p(c),p(d)),doc(p(a),p(b),p(c),p(editD)),doc(p(a+' '+b),p(c),p(editD)),'JOIN a b','EDIT d');
 add('join-delete-outside',base,doc(p(a+' '+b),p(c),p(d)),doc(p(a),p(b),p(d)),doc(p(a+' '+b),p(d)),'JOIN a b','DELETE c');
 add('list-join',doc(list(p(a),p(b))),doc(list(p(a+' '+b))),doc(list(p(a),p(editB))),doc(list(p(a+' '+editB))),'JOIN paragraphs within list item','EDIT second paragraph');
 add('list-split',doc(list(p(a))),doc(list(p(left!),p(right!))),doc(list(p(editA))),doc(list(p(leftEdit),p(right!))),'SPLIT paragraph within list item','EDIT first sentence');
 add('table-cell-split',doc(table(p(a))),doc(table(p(left!),p(right!))),doc(table(p(editA))),doc(table(p(leftEdit),p(right!))),'SPLIT paragraph within table cell','EDIT first sentence');
 add('heading-join',doc(h(a),h(b)),doc(h(a+' '+b)),doc(h(a),h(editB)),doc(h(a+' '+editB)),'JOIN headings of same level','EDIT second heading');
 add('heading-split',doc(h(a)),doc(h(left!),h(right!)),doc(h(editA)),doc(h(leftEdit),h(right!)),'SPLIT heading','EDIT first sentence');
 add('delete-first',base,doc(p(b),p(c),p(d)),doc(p(a),p(editB),p(c),p(d)),doc(p(editB),p(c),p(d)),'DELETE a','EDIT b');
 add('delete-multiple',base,doc(p(b),p(d)),doc(p(a),p(editB),p(c),p(d)),doc(p(editB),p(d)),'DELETE a c','EDIT b');
 add('move-edit',base,doc(p(d),p(a),p(b),p(c)),doc(p(a),p(editB),p(c),p(d)),doc(p(d),p(a),p(editB),p(c)),'MOVE d to first','EDIT b');
 const row=(t:string):DocumentContent=>({type:'tableRow',content:[{type:'tableCell',content:[p(t)]}]}),rowsTable=(...t:string[]):DocumentContent=>({type:'table',content:t.map(row)});add('table-delete-row',doc(rowsTable(a,b,c)),doc(rowsTable(b,c)),doc(rowsTable(a,editB,c)),doc(rowsTable(editB,c)),'DELETE row a','EDIT cell b');
 const items=(...t:string[]):DocumentContent=>({type:'bulletList',content:t.map(x=>({type:'listItem',content:[p(x)]}))});add('list-delete-item',doc(items(a,b,c)),doc(items(b,c)),doc(items(a,editB,c)),doc(items(editB,c)),'DELETE list item a','EDIT item b');
 add('heading-attribute',doc(h(a),p(b)),doc({...h(a),attrs:{level:3}},p(b)),doc(h(a),p(editB)),doc({...h(a),attrs:{level:3}},p(editB)),'CHANGE heading level','EDIT paragraph b');
 add('format-edit',base,doc(p(a,'bold'),p(b),p(c),p(d)),doc(p(a),p(editB),p(c),p(d)),doc(p(a,'bold'),p(editB),p(c),p(d)),'FORMAT a bold','EDIT b');
 add('append-both',doc(p(a)),doc(p(a+' Ghi chú nguồn.')),doc(p(a+' Ghi chú đích.')),doc(p(a+' Ghi chú nguồn. Ghi chú đích.')),'APPEND source clause','APPEND target clause');
 add('insert-disjoint',base,doc(p('Lời dẫn theo đề cương.'),...base.content!),doc(...base.content!,p('Phụ lục được lưu riêng.')),doc(p('Lời dẫn theo đề cương.'),...base.content!,p('Phụ lục được lưu riêng.')),'INSERT at start','INSERT at end');
 add('delete-middle',base,doc(p(a),p(c),p(d)),doc(p(a),p(b),p(c),p(editD)),doc(p(a),p(c),p(editD)),'DELETE b','EDIT d');
 add('move-format',base,doc(p(d),p(a),p(b),p(c)),doc(p(a),p(b,'underline'),p(c),p(d)),doc(p(d),p(a),p(b,'underline'),p(c)),'MOVE d to first','FORMAT b underline');
 add('join-italic',doc(p(a),p(b)),doc(p(a+' '+b)),doc(p(a,'italic'),p(b)),doc({...p(a+' '+b),content:[{type:'text',text:a,marks:[{type:'italic'}]},{type:'text',text:' '+b}]}),'JOIN a b','FORMAT a italic');
 add('split-insert-outside',base,splitA,doc(...base.content!,p('Phụ lục được lưu riêng.')),doc(...splitA.content!,p('Phụ lục được lưu riêng.')),'SPLIT a','INSERT at end');
 return rows;
});}
