import type {JSONContent} from '@tiptap/core';
const p=(text:string):JSONContent=>({type:'paragraph',...(text?{content:[{type:'text',text}]}:{})});
const h=(text:string):JSONContent=>({type:'heading',attrs:{level:2},content:[{type:'text',text}]});
const task=(text:string):JSONContent=>({type:'taskItem',attrs:{checked:false},content:[p(text)]});
function table(columns:string[],rows:string[][]):JSONContent{
 return {type:'table',content:[{type:'tableRow',content:columns.map(t=>({type:'tableHeader',content:[p(t)]}))},...rows.map(row=>({type:'tableRow',content:row.map(t=>({type:'tableCell',content:[p(t)]}))}))]};
}
const tracker=(title:string,columns:string[])=>[h(title),table(columns,[columns.map((_,i)=>i===0?'Tên mục':''),columns.map(()=> '')]),p('')];
export const BUILDING_BLOCKS={
 meeting:{label:'Biên bản cuộc họp',nodes:()=>[h('Biên bản cuộc họp'),p('Ngày: '),p('Người tham dự: '),h('Nội dung thảo luận'),p(''),h('Việc cần làm'),{type:'taskList',content:[task('Việc cần làm')]},p('')]},
 project:{label:'Theo dõi dự án',nodes:()=>tracker('Theo dõi dự án',['Công việc','Người phụ trách','Trạng thái','Hạn hoàn thành'])},
 roadmap:{label:'Lộ trình sản phẩm',nodes:()=>tracker('Lộ trình sản phẩm',['Hạng mục','Ưu tiên','Mốc thời gian','Trạng thái'])},
 tasks:{label:'Danh sách công việc',nodes:()=>[h('Danh sách công việc'),{type:'taskList',content:[task('Công việc 1'),task('Công việc 2')]},p('')]},
 review:{label:'Theo dõi rà soát',nodes:()=>tracker('Theo dõi rà soát',['Nội dung','Người duyệt','Trạng thái','Ghi chú'])},
 decisions:{label:'Nhật ký quyết định',nodes:()=>tracker('Nhật ký quyết định',['Ngày','Quyết định','Lý do','Người phụ trách'])},
 email:{label:'Thư nháp',nodes:()=>[h('Thư nháp'),p('Đến: '),p('Chủ đề: '),p('Nội dung thư: '),p('')]},
 code:{label:'Khối mã',nodes:()=>[{type:'codeBlock',content:[{type:'text',text:'// Nhập mã nguồn'}]},p('')]},
 table:{label:'Mẫu bảng',nodes:()=>[table(['Hạng mục','Mô tả','Ghi chú'],[['','',''],['','','']]),p('')]},
} satisfies Record<string,{label:string;nodes:()=>JSONContent[]}>;
export type BuildingBlockKey=keyof typeof BUILDING_BLOCKS;
