import type { DocumentContent } from '@converge/shared';
import type { Contract } from '../dataset.js';
export type { Contract } from '../dataset.js';
export { ambiguousDiagnostics,semanticPending } from '../dataset.js';
// New authored narratives, never sampled from locked holdouts. Each row is
// crossed with explicit structural programs; this is not semantic gold.
const stories=[
 ['theater','Khóa luận xây dựng phụ đề sân khấu. Lời thoại được đối chiếu với bản diễn.','Chú giải phân biệt âm thanh và lời nói.','Người xem thử phản hồi độ dễ đọc.','Chưa đánh giá tác động với mọi nhóm khán giả.'],
 ['honey','Báo cáo theo dõi đàn ong. Nhật ký ghi thời điểm quan sát tổ.','Nguồn hoa được mô tả theo khu vực.','Mẫu mật được lưu nhãn xuất xứ.','Chưa xác nhận chất lượng khi thiếu kết quả phân tích.'],
 ['intern-court','Báo cáo thực tập văn thư tòa án. Sinh viên mô tả việc tiếp nhận hồ sơ.','Mẫu minh họa được ẩn thông tin cá nhân.','Hồ sơ đến và hồ sơ đi có sổ riêng.','Không đưa nhận định pháp lý khi thiếu căn cứ.'],
 ['embroidery','Tiểu luận tìm hiểu hoa văn thêu. Mẫu được ghi lại theo vật liệu.','Nghệ nhân giải thích bối cảnh sử dụng.','Ảnh chụp giữ chú thích người cung cấp.','Không tự suy diễn biểu tượng từ hình thức giống nhau.'],
 ['bird-sounds','Nghiên cứu thu âm tiếng chim. Bản ghi được gắn thời điểm quan sát.','Âm nền được lưu để đối chiếu.','Nhãn loài có trường mức chắc chắn.','Chưa xác nhận phân bố loài từ một bản ghi.'],
 ['intern-hotel','Báo cáo thực tập lễ tân. Quy trình được mô tả theo ca làm việc.','Phản hồi khách được phân loại theo dịch vụ.','Bàn giao phòng có bước xác nhận.','Không công bố thông tin đặt phòng cá nhân.'],
 ['urban-trees','Khóa luận lập hồ sơ cây xanh. Tuyến khảo sát được chia theo đoạn phố.','Phiếu quan sát tách chiều cao và tình trạng tán.','Ảnh được gắn mã cây tại thời điểm chụp.','Chưa xác định nguy cơ gãy đổ bằng quan sát đơn lẻ.'],
 ['folk-games','Tiểu luận mô tả trò chơi dân gian. Luật chơi được ghi theo người hướng dẫn.','Các biến thể được trình bày thành mục riêng.','Buổi chơi thử lưu phản hồi người tham gia.','Không xem một biến thể là quy tắc duy nhất.'],
] as const;
const p=(text:string,mark?:string):DocumentContent=>({type:'paragraph',content:[{type:'text',text,...mark?{marks:[{type:mark}]}:{}}]}),doc=(...content:DocumentContent[]):DocumentContent=>({type:'doc',content}),h=(text:string):DocumentContent=>({...p(text),type:'heading',attrs:{level:2}}),list=(...content:DocumentContent[]):DocumentContent=>({type:'bulletList',content:[{type:'listItem',content}]}),table=(...content:DocumentContent[]):DocumentContent=>({type:'table',content:[{type:'tableRow',content:[{type:'tableCell',content}]}]});
export function deepContracts():Contract[]{return stories.flatMap(([slug,a,b,c,d],i)=>{
 const split:Contract['split']='test',family='DEEP21-'+slug,base=doc(p(a),p(b),p(c),p(d)),[left,right]=a.split(/(?<=\.) /u),leftEdit=left!.replace('।','.')+' Phần này được giải thích thêm.',rightEdit='Thông tin bổ sung được tác giả đối chiếu.',editA=leftEdit+' '+right,editB=b+' Có ghi chú đối chiếu.',editD=d+' Cần nêu trong báo cáo.',rows:Contract[]=[];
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
