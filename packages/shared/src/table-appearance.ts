import {Extension} from '@tiptap/core';

export const TABLE_SIDES = ['Top','Right','Bottom','Left'] as const;
export type TableSide = typeof TABLE_SIDES[number];
type Spec={css?:string;kind:'number'|'enum'|'color';min?:number;max?:number;values?:string[]};
const number=(css:string|undefined,min:number,max:number):Spec=>({css,kind:'number',min,max});
const enumeration=(css:string|undefined,...values:string[]):Spec=>({css,kind:'enum',values});
const colour=(css:string):Spec=>({css,kind:'color'});
export const tableAppearanceSpecs:Record<string,Record<string,Spec>>={
  table:{
    tableAlign:enumeration(undefined,'left','center','right'),
    tableIndent:number('--table-indent',0,384),
    tableSpaceBefore:number('margin-top',0,96),
    tableSpaceAfter:number('margin-bottom',0,96),
  },
  tableRow:{
    rowMinHeight:number('height',0,1200),
  },
  tableCell:{
    cellBackground:colour('background-color'),
    cellVertical:enumeration('vertical-align','top','middle','bottom'),
    cellTextAlign:enumeration('text-align','left','center','right','justify'),
    ...Object.fromEntries(TABLE_SIDES.flatMap(side=>[
      ['cellPadding'+side,number('padding-'+side.toLowerCase(),0,96)],
      ['border'+side+'Color',colour('border-'+side.toLowerCase()+'-color')],
      ['border'+side+'Width',number('border-'+side.toLowerCase()+'-width',0,12)],
      ['border'+side+'Style',enumeration('border-'+side.toLowerCase()+'-style','solid','dashed','dotted','double','none')],
    ])),
  },
};
tableAppearanceSpecs.tableHeader=tableAppearanceSpecs.tableCell!;
function valid(spec:Spec,v:unknown):boolean{
  if(v==null)return true;
  if(spec.kind==='number')return typeof v==='number'&&Number.isFinite(v)&&v>=spec.min!&&v<=spec.max!;
  if(spec.kind==='enum')return typeof v==='string'&&spec.values!.includes(v);
  return typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v);
}
function toHex(s:string):string|null{
  if(/^#[a-f\d]{6}$/i.test(s))return s.toLowerCase();
  if(/^#[a-f\d]{3}$/i.test(s))return '#'+s.slice(1).split('').map(x=>x+x).join('').toLowerCase();
  const m=s.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/);
  if(m&&m.slice(1).every(x=>Number(x)<=255))return '#'+m.slice(1).map(x=>Number(x).toString(16).padStart(2,'0')).join('');
  return null;
}
function dataKey(key:string){return 'data-'+key.replace(/[A-Z]/g,c=>'-'+c.toLowerCase());}
function parse(spec:Spec,raw:string|null):unknown{
  if(!raw)return null;
  let v:unknown=raw;
  if(spec.kind==='number')v=/^\d+(?:\.\d+)?(?:px)?$/.test(raw)?parseFloat(raw):null;
  if(spec.kind==='color')v=toHex(raw);
  return valid(spec,v)?v:null;
}
export function validateTableAppearance(type:string|undefined,attrs:Record<string,unknown>){
  const specs=type&&tableAppearanceSpecs[type];
  if(!specs)return;
  for(const [key,spec] of Object.entries(specs))if(!valid(spec,attrs[key]))throw new Error('Invalid table attribute: '+key);
}
export const TableAppearance=Extension.create({
  name:'tableAppearance',
  addGlobalAttributes(){
    return Object.entries(tableAppearanceSpecs).map(([type,specs])=>({types:[type],attributes:Object.fromEntries(Object.entries(specs).map(([key,spec])=>[key,{
      default:null,
      parseHTML:(element:HTMLElement)=>parse(spec,element.getAttribute(dataKey(key))|| (spec.css?element.style.getPropertyValue(spec.css):null)),
      renderHTML:(attrs:Record<string,unknown>)=>{
        const v=attrs[key];
        if(v==null||!valid(spec,v))return {};
        return {[dataKey(key)]:String(v),...(spec.css?{style:spec.css+': '+v+(spec.kind==='number'?'px':'')}: {})};
      },
    }]))}));
  },
});
