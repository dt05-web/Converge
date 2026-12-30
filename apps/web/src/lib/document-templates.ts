import { DEFAULT_PAGE,encodeParagraphStyles,type DocumentContent,type PageLayout,type ParagraphStylePreset } from '@converge/shared';

type Template = { id:string; title:string; description:string; sections:readonly [string,string][] };
export const documentTemplates:readonly Template[]=[
  {id:'internship',title:'Báo cáo thực tập',description:'Thông tin thực tập, công việc và kết quả.',sections:[['Thông tin sinh viên và cơ sở thực tập','Họ tên, mã sinh viên, đơn vị thực tập, người hướng dẫn, thời gian.'],['Giới thiệu cơ sở thực tập','Mô tả tổ chức, lĩnh vực hoạt động và bộ phận thực tập.'],['Nội dung công việc','Trình bày nhiệm vụ, tiến độ và sản phẩm theo từng giai đoạn.'],['Kết quả và bài học','Đánh giá kết quả, khó khăn và kinh nghiệm.'],['Kết luận','Tổng kết và kiến nghị.']]},
  {id:'thesis',title:'Khóa luận tốt nghiệp',description:'Khung khóa luận với năm chương.',sections:[['Tóm tắt','Nêu bài toán, phương pháp, đóng góp và kết quả.'],['Chương 1. Tổng quan','Lý do chọn đề tài, mục tiêu và phạm vi nghiên cứu.'],['Chương 2. Cơ sở lý thuyết','Khảo sát công trình liên quan và nền tảng lý thuyết.'],['Chương 3. Phân tích và thiết kế','Yêu cầu, kiến trúc, mô hình dữ liệu và giải pháp.'],['Chương 4. Triển khai và đánh giá','Môi trường, kịch bản kiểm thử, số liệu thực nghiệm.'],['Chương 5. Kết luận','Đóng góp, hạn chế và hướng phát triển.'],['Tài liệu tham khảo','Liệt kê nguồn đã sử dụng.']]},
  {id:'essay',title:'Tiểu luận',description:'Mở đầu, lập luận và kết luận.',sections:[['Mở đầu','Giới thiệu chủ đề và luận điểm.'],['Cơ sở lý luận','Trình bày khái niệm và nguồn tham khảo.'],['Phân tích và thảo luận','Phát triển luận điểm kèm bằng chứng.'],['Kết luận','Tổng hợp nhận định.'],['Tài liệu tham khảo','Ghi nguồn trích dẫn.']]},
  {id:'research',title:'Báo cáo nghiên cứu',description:'Câu hỏi, phương pháp, kết quả và thảo luận.',sections:[['Tóm tắt','Câu hỏi nghiên cứu và kết quả chính.'],['Giới thiệu','Bối cảnh và khoảng trống nghiên cứu.'],['Phương pháp','Dữ liệu, thiết kế thí nghiệm và tiêu chí đánh giá.'],['Kết quả','Trình bày số liệu và bằng chứng.'],['Thảo luận','Diễn giải, hạn chế và khả năng tái lập.'],['Tài liệu tham khảo','Liệt kê nguồn.']]},
  {id:'plan',title:'Kế hoạch dự án',description:'Mục tiêu, phạm vi, tiến độ và rủi ro.',sections:[['Mục tiêu và phạm vi','Kết quả mong đợi và những nội dung ngoài phạm vi.'],['Các mốc và nhiệm vụ','Công việc, người phụ trách, thời hạn.'],['Nguồn lực','Nhân lực, công cụ và chi phí.'],['Rủi ro','Rủi ro, mức độ và phương án ứng phó.'],['Tiêu chí nghiệm thu','Minh chứng và điều kiện hoàn thành.']]},
  {id:'meeting',title:'Biên bản cuộc họp',description:'Thành phần, thảo luận và quyết định.',sections:[['Thông tin cuộc họp','Thời gian, địa điểm, chủ trì và thành viên.'],['Nội dung thảo luận','Các ý kiến và vấn đề cần giải quyết.'],['Quyết định','Ghi các nội dung đã thống nhất.'],['Công việc tiếp theo','Người phụ trách và thời hạn.']]},
  {id:'cv',title:'CV',description:'Hồ sơ năng lực và kinh nghiệm.',sections:[['Thông tin liên hệ','Họ tên, email, điện thoại, hồ sơ nghề nghiệp.'],['Mục tiêu nghề nghiệp','Tóm tắt định hướng.'],['Học vấn','Trường, ngành học và thời gian.'],['Kinh nghiệm và dự án','Vai trò, nhiệm vụ và kết quả.'],['Kỹ năng','Kỹ năng chuyên môn và ngoại ngữ.']]},
  {id:'job',title:'Đơn xin việc',description:'Vị trí ứng tuyển và năng lực phù hợp.',sections:[['Kính gửi','Tên đơn vị tuyển dụng.'],['Vị trí ứng tuyển','Giới thiệu bản thân và vị trí mong muốn.'],['Kinh nghiệm và năng lực','Trình bày những điểm phù hợp với vị trí.'],['Lời kết','Cảm ơn, thông tin liên hệ và chữ ký.']]},
  {id:'letter',title:'Thư hành chính',description:'Khung thư có nơi nhận, nội dung và chữ ký.',sections:[['Nơi gửi và nơi nhận','Tên cơ quan, ngày tháng, người nhận.'],['Về việc','Nêu mục đích của thư.'],['Nội dung','Trình bày căn cứ, yêu cầu hoặc thông báo.'],['Kết thúc','Lời cảm ơn, người ký và chức vụ.']]},
  {id:'proposal',title:'Đề xuất dự án',description:'Vấn đề, giải pháp, lợi ích và kế hoạch.',sections:[['Bối cảnh và vấn đề','Mô tả nhu cầu và đối tượng hưởng lợi.'],['Giải pháp đề xuất','Phạm vi, cách tiếp cận và sản phẩm.'],['Lợi ích và chi phí','Giá trị dự kiến và nguồn lực.'],['Kế hoạch thực hiện','Mốc thời gian và trách nhiệm.'],['Đề nghị phê duyệt','Điều kiện ra quyết định.']]},
  {id:'technical',title:'Tài liệu kỹ thuật',description:'Kiến trúc, cài đặt, API và vận hành.',sections:[['Tổng quan','Mục đích, phạm vi và đối tượng sử dụng.'],['Kiến trúc','Thành phần, luồng dữ liệu và phụ thuộc.'],['Cài đặt','Yêu cầu hệ thống và cách cấu hình.'],['Giao diện và API','Đầu vào, đầu ra và ví dụ.'],['Kiểm thử và vận hành','Kịch bản, xử lý lỗi và bảo trì.']]},
  {id:'notes',title:'Ghi chú',description:'Ý chính, việc cần làm và câu hỏi.',sections:[['Ý chính','Ghi các nội dung quan trọng.'],['Việc cần làm','Ghi nhiệm vụ và thời hạn.'],['Câu hỏi','Ghi những điểm cần xác minh.']]}
];
const academicIds=new Set(['thesis','internship','essay','research']);
export const isAcademicTemplate=(id:string)=>academicIds.has(id);
const run=(fontSize:string,bold=false):ParagraphStylePreset['marks']=>[{type:'textStyle',attrs:{fontFamily:'Times New Roman',fontSize,color:'#000000'}},...(bold?[{type:'bold'}]:[])];
const bodyStyle:ParagraphStylePreset={attrs:{textAlign:'justify',paragraphLineHeight:1.5,indentFirst:38,spaceAfter:6},marks:run('13pt')};
const titleStyle:ParagraphStylePreset={attrs:{textAlign:'center',paragraphLineHeight:1.5,spaceAfter:12},marks:run('18pt',true)};
const headingStyle:ParagraphStylePreset={attrs:{textAlign:'left',paragraphLineHeight:1.5,spaceBefore:12,spaceAfter:6},marks:run('14pt',true)};
export function templatePageLayout(id:string,personal?:PageLayout):PageLayout|undefined{
 if(!isAcademicTemplate(id))return personal;
 // A configurable academic starting point, not a university-specific standard.
 return {...DEFAULT_PAGE,left:30,right:20,top:25,bottom:25,numberFirst:false,
  paragraphStyles:encodeParagraphStyles({'0':bodyStyle,'1':titleStyle,'2':headingStyle,'3':headingStyle})};
}
function academicContent(id:string,title:string,sections:Template['sections']):DocumentContent{
 const styled=(type:'heading'|'paragraph',text:string,style:ParagraphStylePreset,attrs:Record<string,unknown>={}):DocumentContent=>({type,attrs:{...style.attrs,...attrs},content:[{type:'text',text,marks:structuredClone(style.marks)}]});
 const coverStyle:ParagraphStylePreset={attrs:{textAlign:'center',paragraphLineHeight:1.5,spaceAfter:8},marks:run('13pt')};
 const formal=id==='thesis'||id==='internship';
 const blocks:DocumentContent[]=[styled('heading',title,titleStyle,{level:1})];
 if(formal){
  for(const label of ['Trường / khoa: …','Đề tài: …','Sinh viên: …','Mã sinh viên / lớp: …','Người hướng dẫn: …',...(id==='internship'?['Cơ sở thực tập: …','Thời gian thực tập: …']:[]),'Địa điểm, năm: …'])blocks.push(styled('paragraph',label,coverStyle));
  blocks.push({type:'pageBreak'},styled('paragraph','MỤC LỤC',titleStyle),{type:'documentToc',attrs:{minLevel:2,maxLevel:3}},{type:'pageBreak'});
 }else{
  blocks.push(styled('paragraph','Họ tên / nhóm: …',coverStyle),styled('paragraph','Môn học / đơn vị: …',coverStyle));
 }
 for(const [name,body] of sections){
  blocks.push(styled('heading',name,headingStyle,{level:2,keepWithNext:true}),styled('paragraph',body,bodyStyle));
 }
 return {type:'doc',content:blocks};
}
export function templateContent(id:string,title:string):DocumentContent{
  const template=documentTemplates.find(t=>t.id===id);
  if(!template)throw new Error('Không tìm thấy mẫu tài liệu.');
  if(isAcademicTemplate(id))return academicContent(id,title,template.sections);
  const heading=(text:string,level:number):DocumentContent=>({type:'heading',attrs:{level},content:[{type:'text',text}]});
  return {type:'doc',content:[heading(title,1),...template.sections.flatMap(([name,body])=>[heading(name,2),{type:'paragraph',content:[{type:'text',text:body}]} as DocumentContent])]};
}
