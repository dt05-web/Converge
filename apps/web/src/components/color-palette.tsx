"use client";
import {useId,type ReactNode} from 'react';
import {Check,ChevronDown,X} from 'lucide-react';
const paletteColors = [
  ['#000000','Đen'], ['#444444','Xám đậm'], ['#777777','Xám'], ['#aaaaaa','Xám nhạt'],
  ['#cccccc','Xám bạc'], ['#dddddd','Xám sáng'], ['#eeeeee','Xám rất nhạt'], ['#ffffff','Trắng'],
  ['#ff0000','Đỏ'], ['#ff9900','Cam'], ['#ffff00','Vàng'], ['#00ff00','Xanh lá'],
  ['#00ffff','Xanh lơ'], ['#0000ff','Xanh dương'], ['#9900ff','Tím'], ['#ff00ff','Hồng'],
  ['#f4cccc','Đỏ nhạt'], ['#fce5cd','Cam nhạt'], ['#fef08a','Vàng nhạt'], ['#d9ead3','Xanh lá nhạt'],
  ['#d0e0e3','Xanh ngọc nhạt'], ['#cfe2f3','Xanh dương nhạt'], ['#d9d2e9','Tím nhạt'], ['#ead1dc','Hồng nhạt'],
  ['#e06666','Đỏ san hô'], ['#e69138','Cam đất'], ['#f1c232','Vàng nghệ'], ['#6aa84f','Xanh lá mạ'],
  ['#229b94','Xanh ngọc'], ['#3d85c6','Xanh biển'], ['#674ea7','Tím hoa cà'], ['#c27ba0','Hồng đất'],
  ['#990000','Đỏ đậm'], ['#b45f06','Nâu cam'], ['#bf9000','Vàng sẫm'], ['#38761d','Xanh lá đậm'],
  ['#134f5c','Xanh cổ vịt'], ['#0b5394','Xanh biển đậm'], ['#351c75','Tím đậm'], ['#741b47','Hồng đậm'],
] as const;

const presets = new Map<string,string>(paletteColors);

type ColorPaletteProps = {
  label:string;
  active:string;
  colors?:string[];
  disabled?:boolean;
  allowClear?:boolean;
  preview?:string;
  trigger?:ReactNode;
  customColor?:string;
  onSelect:(color:string)=>void;
  onEscape?:()=>void;
};

export function ColorPalette({label,active,colors=[],disabled,allowClear,preview,trigger,customColor,onSelect,onEscape}:ColorPaletteProps){
  const id=useId();
    const swatches = (items:string[]) => items.map((color,index)=>{
      const name = presets.get(color) ?? 'Màu tùy chỉnh '+(index+1);
      return <button key={color} type="button" className="format-swatch" aria-label={name} title={name}
        aria-pressed={active===color} data-color={color} style={{backgroundColor:color}}
        onClick={event=>{event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();onSelect(color);}}>
        {active===color && <Check size={16} aria-hidden="true"/>}
      </button>;
    });
  return <>
      <button type="button" className={preview?"table-palette-trigger":"format-button format-color"} aria-label={label} title={label}
        disabled={disabled} popoverTarget={id} onMouseDown={e=>e.preventDefault()}>
        {trigger ?? <><span className="table-color-preview" style={{backgroundColor:active||undefined}}>{!active&&preview}</span><ChevronDown size={15} aria-hidden="true"/></>}
      </button>
      <div id={id} popover="auto" className="format-color-palette" role="group" aria-label={label}
        onMouseDown={e=>e.preventDefault()}
        onKeyDown={event=>{
          if(event.key==='Escape'){
            event.preventDefault();
            event.currentTarget.hidePopover();
            onEscape?.();
          }
        }}
        onToggle={event=>{
          const panel=event.currentTarget;
          if(!panel.matches(':popover-open'))return;
          const trigger=panel.previousElementSibling as HTMLButtonElement;
          const rect=trigger.getBoundingClientRect();
          const selected=panel.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
          (selected ?? panel.querySelector<HTMLButtonElement>('.format-swatch'))?.focus({preventScroll:true});
          const width=panel.offsetWidth, height=panel.offsetHeight;
          panel.style.left=Math.max(8,Math.min(rect.left-32,window.innerWidth-width-8))+'px';
          panel.style.top=Math.max(8,Math.min(rect.bottom+6,window.innerHeight-height-8))+'px';
        }}>
        {allowClear&&<button type="button" className="format-clear-color" data-color="none"
          onClick={e=>{e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();onSelect('none');}}>
          <X size={15} aria-hidden="true"/>Không màu
        </button>}
        {colors.length>0&&<div role="group" aria-label="Màu gần đây">
          <strong>Màu gần đây</strong><div className="format-swatches">{swatches(colors)}</div>
        </div>}
        <div role="group" aria-label="Màu có sẵn">
          <strong>Màu có sẵn</strong><div className="format-swatches">{swatches([...presets.keys()])}</div>
        </div>
        {customColor && <label className="format-custom-color">
          Màu tùy chỉnh
          <input type="color" defaultValue={customColor} key={customColor}
            onChange={event=>onSelect(event.target.value)}/>
        </label>}
      </div>
  </>;
}
