"use client";
import { RunningDesignControl } from './running-design-control';
import type { PageLayout, RunningOption } from '@converge/shared';

export type RunningPatch = Partial<Pick<PageLayout, RunningOption | 'numbers'>>;

export function RunningPageOptions({ value, onChange, restart, onRestart }: {
  value: PageLayout; onChange: (patch: RunningPatch) => void;
  restart?: boolean; onRestart?: (restart: boolean) => void;
}) {
  return <fieldset className="running-page-options page-setup-full">
    <legend>Số trang và các trang đặc biệt</legend>
    <label>Đầu trang cách mép giấy (mm)<input type="number" min={0} max={41} step="any" required value={value.headerDistance} onChange={e=>onChange({headerDistance:e.target.valueAsNumber})}/></label>
    <label>Chân trang cách mép giấy (mm)<input type="number" min={0} max={41} step="any" required value={value.footerDistance} onChange={e=>onChange({footerDistance:e.target.valueAsNumber})}/></label>
    <small className="page-setup-full">Khoảng cách được giới hạn để nội dung không lấn vào thân tài liệu.</small>
    <label className="page-setup-check"><input type="checkbox" checked={value.numbers} onChange={e=>onChange({numbers:e.target.checked})}/>Hiển thị số trang tự động</label>
    <label>Vị trí số trang<select value={value.numberPosition} onChange={e=>onChange({numberPosition:e.target.value === 'header' ? 'header' : 'footer'})}><option value="header">Đầu trang</option><option value="footer">Chân trang</option></select></label>
    <label>Căn số trang<select value={value.numberAlign} onChange={e=>onChange({numberAlign:e.target.value as PageLayout['numberAlign']})}><option value="left">Trái</option><option value="center">Giữa</option><option value="right">Phải</option></select></label>
    <label className="page-setup-check"><input type="checkbox" checked={value.numberFirst} onChange={e=>onChange({numberFirst:e.target.checked})}/>Hiện số trang đầu tiên</label>
    <label className="page-setup-check"><input type="checkbox" checked={value.numberTotal} onChange={e=>onChange({numberTotal:e.target.checked})}/>Hiện tổng số trang (n/N)</label>
    {onRestart && <label className="page-setup-check"><input type="checkbox" checked={restart} onChange={e=>onRestart(e.target.checked)}/>Bắt đầu đánh số lại ở phần này</label>}
    {(!onRestart || restart) && <label>Bắt đầu từ số<input type="number" min={0} max={999999} step={1} required value={value.numberStart} onChange={e=>onChange({numberStart:e.target.valueAsNumber})}/></label>}
    <label className="page-setup-check"><input type="checkbox" checked={value.differentFirst} onChange={e=>onChange({differentFirst:e.target.checked})}/>Trang đầu khác</label>
    {value.differentFirst && <><label>Đầu trang đầu<input maxLength={180} value={value.firstHeader} onChange={e=>onChange({firstHeader:e.target.value,firstHeaderDesign:''})}/></label><RunningDesignControl label="Đầu trang đầu" text={value.firstHeader} value={value.firstHeaderDesign} onChange={(text,design)=>onChange({firstHeader:text,firstHeaderDesign:design})}/><label>Chân trang đầu<input maxLength={180} value={value.firstFooter} onChange={e=>onChange({firstFooter:e.target.value,firstFooterDesign:''})}/></label><RunningDesignControl label="Chân trang đầu" text={value.firstFooter} value={value.firstFooterDesign} onChange={(text,design)=>onChange({firstFooter:text,firstFooterDesign:design})}/></>}
    <label className="page-setup-check"><input type="checkbox" checked={value.differentEven} onChange={e=>onChange({differentEven:e.target.checked})}/>Trang chẵn và lẻ khác nhau</label>
    {value.differentEven && <><label>Đầu trang chẵn<input maxLength={180} value={value.evenHeader} onChange={e=>onChange({evenHeader:e.target.value,evenHeaderDesign:''})}/></label><RunningDesignControl label="Đầu trang chẵn" text={value.evenHeader} value={value.evenHeaderDesign} onChange={(text,design)=>onChange({evenHeader:text,evenHeaderDesign:design})}/><label>Chân trang chẵn<input maxLength={180} value={value.evenFooter} onChange={e=>onChange({evenFooter:e.target.value,evenFooterDesign:''})}/></label><RunningDesignControl label="Chân trang chẵn" text={value.evenFooter} value={value.evenFooterDesign} onChange={(text,design)=>onChange({evenFooter:text,evenFooterDesign:design})}/></>}
    <small className="page-setup-full">Các tùy chọn trang đặc biệt được giữ khi tắt. PDF hỗ trợ trang đầu riêng, trang chẵn/lẻ và đánh số theo phần, kể cả ngắt liên tục, khi bộ phân trang dựng được các lát nội dung. Tài liệu có đối tượng không thể phân mảnh an toàn vẫn dùng chế độ in gốc và có thể khác bản xem trước.</small>
  </fieldset>;
}
