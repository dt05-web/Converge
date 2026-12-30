/* Finite authored curriculum. Labels follow controlled constructions, not
 * Qwen self-labels. These are synthetic development contracts, not gold data. */
export type ScopeLabel='GENERAL'|'DOCUMENT'|'MIXED'|'CLARIFY';
export type ScopeRow={family:string;split:'train'|'calibration'|'test';request:string;label:ScopeLabel};
export type ContextRow=Parameters<typeof import('./context-training.js').features>[0];
export type Lesson<T>={id:string;focus:string[];rows:T[]};
const scope=(id:string,focus:string[],g:string,d:string,m:string,a:string):Lesson<ScopeRow>=>({id:'loop-scope-'+id,focus,rows:([['GENERAL',g],['DOCUMENT',d],['MIXED',m],['CLARIFY',a]] as const).map(([label,request])=>({family:'loop-scope-'+id,split:'train',request,label}))});
export const scopeLessons=[
 scope('queue',['MIXED>DOCUMENT','GENERAL>DOCUMENT'],'So sánh ưu nhược điểm của hàng đợi và ngăn xếp','Đối chiếu các số liệu trong bảng đang mở','So sánh hàng đợi với ngăn xếp rồi đối chiếu số liệu trong bảng đang mở','So sánh cái đã bàn hôm qua'),
 scope('revision',['CLARIFY>GENERAL','CLARIFY>DOCUMENT'],'Soạn một đoạn giới thiệu về cây bàng','Diễn đạt lại phần văn bản được chọn','Soạn đoạn giới thiệu cây bàng rồi diễn đạt lại phần văn bản được chọn','Viết lại cái hôm trước'),
 scope('abbreviation',['DOCUMENT>GENERAL','MIXED>GENERAL'],'Giải thích cách sử dụng chữ viết tắt trong báo cáo học thuật','Mở rộng chữ viết tắt trong đoạn đang được đánh dấu','Giải thích cách sử dụng chữ viết tắt rồi mở rộng chữ viết tắt trong đoạn đang được đánh dấu','Giải thích cái ấy'),
 scope('diagram',['MIXED>DOCUMENT','GENERAL>CLARIFY'],'Phân biệt sơ đồ lớp và sơ đồ tuần tự','Kiểm tra sơ đồ trong luận văn hiện tại','Phân biệt sơ đồ lớp và sơ đồ tuần tự, sau đó kiểm tra sơ đồ trong luận văn hiện tại','Kiểm tra sơ đồ đó như cũ'),
 scope('negative',['DOCUMENT>GENERAL','GENERAL>DOCUMENT'],'Không đọc bản thảo, chỉ giải thích cách tính trung vị','Đọc kết quả trong bản thảo này, không chỉnh sửa','Giải thích cách tính trung vị rồi kiểm tra kết quả trong bản thảo này, không chỉnh sửa','Đừng sửa cái kia'),
 scope('outline',['CLARIFY>GENERAL','MIXED>DOCUMENT'],'Viết dàn ý về tái chế rác thải','Đọc phần kết luận của tài liệu đang mở','Viết dàn ý về tái chế rác thải rồi đọc kết luận của tài liệu đang mở','Làm lại cái hôm trước'),
 scope('translation',['DOCUMENT>GENERAL','MIXED>GENERAL'],'Giải thích chuyển ngữ trong phần mềm văn phòng','Chuyển ngữ câu đã được đánh dấu sang tiếng Thái','Giải thích chuyển ngữ rồi chuyển ngữ câu đã được đánh dấu sang tiếng Thái','Dịch cái lần trước'),
 scope('spelling',['CLARIFY>DOCUMENT','MIXED>DOCUMENT'],'Hướng dẫn cách sử dụng dấu chấm phẩy','Sửa dấu chấm phẩy trong đoạn đang bôi đen','Hướng dẫn cách dùng dấu chấm phẩy rồi sửa dấu chấm phẩy trong đoạn đang bôi đen','Sửa như đã bàn'),
 scope('network',['GENERAL>CLARIFY','MIXED>DOCUMENT'],'Phân biệt DNS và DHCP','Đối chiếu cấu hình trong báo cáo hiện tại','Phân biệt DNS và DHCP rồi đối chiếu cấu hình trong báo cáo hiện tại','Đối chiếu cái cũ'),
 scope('style',['CLARIFY>GENERAL','GENERAL>DOCUMENT'],'Soạn lời mời tham gia câu lạc bộ','Viết lại câu đã được bôi đen','Soạn lời mời câu lạc bộ rồi viết lại câu đã được bôi đen','Viết lại cái lần nọ'),
 scope('accentless',['DOCUMENT>CLARIFY','MIXED>DOCUMENT'],'phan biet chi phi va ngan sach','doc bang trong bao cao nay','phan biet chi phi va ngan sach roi doc bang trong bao cao nay','doc cai hom qua'),
 scope('permissions',['DOCUMENT>GENERAL','CLARIFY>DOCUMENT'],'Nêu ví dụ về phân quyền truy cập','Kiểm tra quyền được nêu trong bản thảo này','Nêu ví dụ về phân quyền rồi kiểm tra quyền được nêu trong bản thảo này','Làm lại như đã nói')
];
const t=(id:string,text:string,kind:ContextRow['turns'][number]['kind']='draft',active=true,scope='current')=>({id,text,kind,scope,active});
function ctx(family:string,request:string,turns:ContextRow['turns'],expected:string|null,split:ContextRow['split']='train'):ContextRow{return{id:family,family,request,turns,expected,split,scope:'current',origin:'authored-synthetic-contract',humanReviewed:false};}
function memoryLesson(id:string,topic:string,other:string):Lesson<ContextRow>{
 const name='loop-context-'+id;
 return{id:name,focus:['WRONG_TARGET','MISSED_TARGET'],rows:[
  ctx(name+'/original','Lấy số liệu ban đầu về '+topic+'.',[t('a','Số liệu ban đầu về '+other+' là 9','fact'),t('b','Số liệu ban đầu về '+topic+' là 12','fact'),t('c','Số liệu hiện tại về '+topic+' là 18','fact')],'b'),
  ctx(name+'/latest','Lấy số liệu mới nhất về '+topic+'.',[t('a','Số liệu '+topic+' là 12','fact',false),t('b','Số liệu mới nhất '+topic+' là 18','fact'),t('c','Số liệu mới nhất '+other+' là 40','fact')],'b'),
  ctx(name+'/revoked','Sửa bản mô tả '+topic+' đã hủy.',[t('a','Bản mô tả '+topic+' đã hủy','draft',false),t('b','Bản mô tả '+other)],null),
  ctx(name+'/scope','Sửa đoạn về '+topic+'.',[t('a','Đoạn về '+topic,'draft',true,'other'),t('b','Đoạn về '+other)],null),
  ctx(name+'/ordinal','Chọn phương án thứ hai về '+topic+'.',[t('a','Phương án '+other,'option'),t('b','Phương án '+topic+' thứ nhất','option'),t('c','Phương án '+topic+' thứ hai','option')],'c')
 ].map(r=>({...r,family:name}))};
}
export const contextLessons=[
 memoryLesson('cache','bộ nhớ đệm','mã hóa'),memoryLesson('packet','mất gói tin','băng thông'),
 memoryLesson('energy','điện năng tiêu thụ','nhiệt độ'),memoryLesson('storage','dung lượng sao lưu','tốc độ ghi'),
 memoryLesson('access','quyền biên tập','quyền chia sẻ'),memoryLesson('survey','độ hài lòng','số người mời'),
 memoryLesson('layout','căn lề','cỡ chữ'),memoryLesson('deployment','thời gian triển khai','chi phí vận hành'),
 memoryLesson('battery','tuổi thọ pin','thời gian sạc'),memoryLesson('water','lượng nước tưới','độ ẩm đất'),
 memoryLesson('transport','số chuyến xe','số hành khách'),memoryLesson('library','số sách mượn','số sách mới')
];
// Authored development set separate from training topics. Used in champion selection,
// not a sealed final holdout; never copied into train.
export const contextChallenge:ContextRow[]=[
 ctx('loop-dev-ordinal','Chọn phương án thứ hai về xác thực.',[t('a','Phương án lưu nhật ký','option'),t('b','Phương án xác thực bằng mật khẩu','option'),t('c','Phương án xác thực bằng khóa bảo mật','option')],'c','development'),
 ctx('loop-dev-original','Lấy số liệu ban đầu về tỷ lệ lỗi.',[t('a','Số liệu ban đầu về tỷ lệ trùng 3%','fact'),t('b','Số liệu ban đầu về tỷ lệ lỗi 5%','fact'),t('c','Số liệu hiện tại về tỷ lệ lỗi 1%','fact')],'b','development'),
 ctx('loop-dev-revoked','Sửa bản mô tả phân phối đã hủy.',[t('a','Bản mô tả phân phối đã hủy','draft',false),t('b','Bản mô tả bảo trì')],null,'development'),
 ctx('loop-dev-unknown','Chọn phương án thứ hai về đóng gói.',[t('a','Phương án đóng gói bằng container','option'),t('b','Phương án giám sát','option')],null,'development'),
 ctx('loop-dev-scope','Sửa đoạn về giấy phép.',[t('a','Đoạn về giấy phép','draft',true,'other'),t('b','Đoạn về bảo hành')],null,'development'),
 ctx('loop-dev-specific','Sửa đoạn về quy trình bàn giao.',[t('a','Đoạn về quy trình khảo sát'),t('b','Đoạn về quy trình bàn giao'),t('c','Đoạn về tiến độ')],'b','development')
];
export function pickLesson<T>(lessons:Lesson<T>[],used:readonly string[],errors:readonly string[]):Lesson<T>|undefined{
 const counts=new Map<string,number>();for(const e of errors)counts.set(e,(counts.get(e)??0)+1);
 return lessons.filter(l=>!used.includes(l.id)).map((l,index)=>({l,index,score:l.focus.reduce((sum,f)=>sum+(counts.get(f)??0),0)})).sort((a,b)=>b.score-a.score||a.index-b.index)[0]?.l;
}
