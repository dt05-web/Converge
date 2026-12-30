import { equationHTML, isRenderableEquation } from '@converge/shared';
import type { MathComponent } from 'docx';

/** Convert KaTeX-generated MathML to editable Word math, never user XML. */
export function wordEquation(d:typeof import('docx'),latex:unknown,display:boolean):import('docx').Math {
  if(!isRenderableEquation(latex))throw new Error('Không xuất được phương trình LaTeX không hợp lệ.');
  const math=new DOMParser().parseFromString(equationHTML(latex,display),'text/html').querySelector('math');
  if(!math)throw new Error('Không tạo được cấu trúc toán học.');
  function component(name:string,children:MathComponent[],attributes?:Record<string,string>):MathComponent{
    const x=new d.ImportedXmlComponent('m:'+name,attributes);
    for(const child of children)x.push(child);
    return x as unknown as MathComponent;
  }
  const wrap=(name:string,children:MathComponent[])=>component(name,children);
  const attribute=(name:string,value:string)=>component(name,[],{'m:val':value});
  const nary=(symbol:string,sub:MathComponent[],sup:MathComponent[],limit:string,body:MathComponent[]=[])=>wrap('nary',[
    wrap('naryPr',[attribute('chr',symbol),attribute('limLoc',limit),attribute('subHide',sub.length?'0':'1'),attribute('supHide',sup.length?'0':'1')]),
    wrap('sub',sub),wrap('sup',sup),wrap('e',body)
  ]);
  const operators=['∫','∑','∏','∮'];
  function convert(element:Element):MathComponent[]{
    const c=Array.from(element.children),tag=element.localName;
    const part=(i:number)=>c[i]?convert(c[i]!):[];
    switch(tag){
      case 'math':case 'semantics':case 'mstyle':case 'mpadded':return c.flatMap(convert);
      case 'mrow':{
        const first=c[0],last=c.at(-1);
        if(c.length>=3&&first?.getAttribute('fence')==='true'&&last?.getAttribute('fence')==='true'){
          const open=first.textContent??'',close=last.textContent??'';
          if(['(', '[', '{','|','‖','⟨',''].includes(open)&&[')',']','}','|','‖','⟩',''].includes(close))
            return [wrap('d',[wrap('dPr',[attribute('begChr',open),attribute('endChr',close)]),wrap('e',c.slice(1,-1).flatMap(convert))])];
        }
        const result:MathComponent[]=[];
        for(let i=0;i<c.length;i++){
          const item=c[i]!,parts=Array.from(item.children),op=parts[0]?.textContent??'';
          if(['msubsup','munderover','msub','munder','msup','mover'].includes(item.localName)&&operators.includes(op)){
            const sub=['msubsup','munderover','msub','munder'].includes(item.localName)?parts[1]:undefined;
            const sup=['msubsup','munderover'].includes(item.localName)?parts[2]:['msup','mover'].includes(item.localName)?parts[1]:undefined;
            const operand:MathComponent[]=[];
            while(i+1<c.length){
              const next=c[i+1]!;
              if(next.localName==='mo'&&['+','−','-','=','≤','≥','<','>','≈',',',';'].includes(next.textContent??''))break;
              operand.push(...convert(next));i++;
            }
            result.push(nary(op,sub?convert(sub):[],sup?convert(sup):[],['munderover','munder','mover'].includes(item.localName)?'undOvr':'subSup',operand));
          }else result.push(...convert(item));
        }
        return result;
      }
      case 'annotation':case 'annotation-xml':return [];
      case 'mi':case 'mn':case 'mo':case 'mtext':case 'ms':return [new d.MathRun((element.textContent??'').replace(/[\u2061-\u2064]/g,''))];
      case 'mspace':return [new d.MathRun(' ')];
      case 'mfrac':return [new d.MathFraction({numerator:part(0),denominator:part(1)})];
      case 'msqrt':return [new d.MathRadical({children:c.flatMap(convert)})];
      case 'mroot':return [new d.MathRadical({children:part(0),degree:part(1)})];
      case 'msup':return [new d.MathSuperScript({children:part(0),superScript:part(1)})];
      case 'msub':return [new d.MathSubScript({children:part(0),subScript:part(1)})];
      case 'msubsup':if(operators.includes(c[0]?.textContent??''))return [nary(c[0]!.textContent!,part(1),part(2),'subSup')];return [new d.MathSubSuperScript({children:part(0),subScript:part(1),superScript:part(2)})];
      case 'munder':if(operators.includes(c[0]?.textContent??''))return [nary(c[0]!.textContent!,part(1),[],'undOvr')];return [wrap('limLow',[wrap('e',part(0)),wrap('lim',part(1))])];
      case 'mover':{
        if(element.getAttribute('accent')==='true'||['→','⃗','^','ˆ','~','˜','¯','˙','¨'].includes(c[1]?.textContent??'')){
          return [wrap('acc',[wrap('accPr',[component('chr',[],{'m:val':c[1]?.textContent??'→'})]),wrap('e',part(0))])];
        }
        return [wrap('limUpp',[wrap('e',part(0)),wrap('lim',part(1))])];
      }
      case 'munderover':{
        const operator=c[0]?.textContent;
        if(operators.includes(operator??''))return [nary(operator!,part(1),part(2),'undOvr')];
        return [wrap('limUpp',[wrap('e',[wrap('limLow',[wrap('e',part(0)),wrap('lim',part(1))])]),wrap('lim',part(2))])];
      }
      case 'mtable':return [wrap('m',c.map(row=>wrap('mr',Array.from(row.children).map(cell=>wrap('e',Array.from(cell.children).flatMap(convert))))))];
      default:throw new Error('Word chưa hỗ trợ cấu trúc toán học '+tag+'. Có thể xuất PDF để giữ hiển thị.');
    }
  }
  const children=convert(math);
  if(!children.length)throw new Error('Phương trình trống.');
  return new d.Math({children});
}


export const WORD_MATH_NS='http://schemas.openxmlformats.org/officeDocument/2006/math';
const mathChild=(node:Element|undefined,name:string)=>Array.from(node?.children??[]).find(el=>el.namespaceURI===WORD_MATH_NS&&el.localName===name);
const greek:Record<string,string>={'α':'alpha','β':'beta','γ':'gamma','δ':'delta','ε':'epsilon','θ':'theta','λ':'lambda','μ':'mu','π':'pi','ρ':'rho','σ':'sigma','φ':'phi','ω':'omega','Γ':'Gamma','Δ':'Delta','Θ':'Theta','Λ':'Lambda','Π':'Pi','Σ':'Sigma','Φ':'Phi','Ω':'Omega','≤':'le','≥':'ge','≠':'ne','≈':'approx','±':'pm','×':'times','÷':'div','∞':'infty','→':'to','∈':'in','∑':'sum','∫':'int','−':'-','⋅':'cdot'};
function mathText(text:string){
  return Array.from(text,c=>c==='\u2009'||c==='\u200a'?'\\,':c==='\u2002'||c==='\u2003'?'\\quad ':c==='\u00a0'||c==='\u202f'?'\\ ':greek[c]?c==='−'?'-':'\\'+greek[c]+' ':(/[\\{}_$%&#^~]/.test(c)?'\\'+c:/[\u200b\u2061-\u2064]/.test(c)?'':c)).join('');
}
/** Structural inverse for the supported OMML subset; fail rather than drop an equation. */
export function latexFromWordEquation(root:Element):string{
  let count=0;
  function convert(el:Element,depth=0):string{
    if(++count>1500||depth>40)throw new Error('Phương trình Word quá phức tạp.');
    if(el.namespaceURI!==WORD_MATH_NS)return '';
    const child=(name:string)=>mathChild(el,name);
    const part=(name:string)=>{const n=child(name);return n?convert(n,depth+1):'';};
    const all=()=>Array.from(el.children).filter(c=>c.namespaceURI===WORD_MATH_NS&&!c.localName.endsWith('Pr')).map(c=>convert(c,depth+1)).join('');
    const group=(v:string)=>'{'+v+'}';
    switch(el.localName){
      case 'oMath':case 'oMathPara':case 'e':case 'num':case 'den':case 'deg':case 'sub':case 'sup':case 'lim':return all();
      case 'r':return mathText(child('t')?.textContent??'');
      case 'f':return '\\frac'+group(part('num'))+group(part('den'));
      case 'rad':return '\\sqrt'+(part('deg')?'['+part('deg')+']':'')+group(part('e'));
      case 'sSup':return group(part('e'))+'^'+group(part('sup'));
      case 'sSub':return group(part('e'))+'_'+group(part('sub'));
      case 'sSubSup':return group(part('e'))+'_'+group(part('sub'))+'^'+group(part('sup'));
      case 'limLow':return part('e')==='lim'?'\\lim_{'+part('lim')+'} ': '\\underset'+group(part('lim'))+group(part('e'));
      case 'limUpp':return '\\overset'+group(part('lim'))+group(part('e'));
      case 'acc':{
        const chr=mathChild(child('accPr'),'chr')?.getAttributeNS(WORD_MATH_NS,'val')??'→';
        const accents:Record<string,string>={'→':'vec','⃗':'vec','^':'hat','ˆ':'hat','~':'tilde','˜':'tilde','¯':'bar','˙':'dot','¨':'ddot'};
        if(!accents[chr])throw new Error('Dấu toán học Word chưa hỗ trợ.');
        return '\\'+accents[chr]+group(part('e'));
      }
      case 'nary':{
        const chr=mathChild(child('naryPr'),'chr')?.getAttributeNS(WORD_MATH_NS,'val')??'∫';
        const ops:Record<string,string>={'∫':'int','∑':'sum','∏':'prod','∮':'oint'};
        if(!ops[chr])throw new Error('Toán tử Word chưa hỗ trợ.');
        return '\\'+ops[chr]+(part('sub')?'_'+group(part('sub')):'')+(part('sup')?'^'+group(part('sup')):'')+' '+part('e');
      }
      case 'd':{
        const props=child('dPr');
        const beg=mathChild(props,'begChr')?.getAttributeNS(WORD_MATH_NS,'val')??'(';
        const end=mathChild(props,'endChr')?.getAttributeNS(WORD_MATH_NS,'val')??')';
        const fences:Record<string,string>={'(':'(',')':')','[':'[',']':']','{':'\\{','}':'\\}','|':'|','‖':'\\Vert','⟨':'\\langle','⟩':'\\rangle','':'.'};
        if(!(beg in fences)||!(end in fences))throw new Error('Dấu ngoặc Word chưa hỗ trợ.');
        const args=Array.from(el.children).filter(c=>c.localName==='e');
        if(args.length!==1)throw new Error('Nhóm dấu ngoặc nhiều toán hạng chưa hỗ trợ.');
        return '\\left'+fences[beg]+' '+part('e')+'\\right'+fences[end]+' ';
      }
      case 'm':return '\\begin{matrix}'+Array.from(el.children).filter(c=>c.localName==='mr').map(row=>Array.from(row.children).filter(c=>c.localName==='e').map(c=>convert(c,depth+1)).join('&')).join('\\\\')+'\\end{matrix}';
      default:throw new Error('Cấu trúc phương trình Word chưa hỗ trợ: '+el.localName);
    }
  }
  const result=convert(root).trim();
  if(!isRenderableEquation(result))throw new Error('Không thể chuyển phương trình Word sang LaTeX an toàn.');
  return result;
}
