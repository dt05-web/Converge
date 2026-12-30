import {readCitationSource,duplicateCitation,type CitationSource,type CitationKind} from './citations';
export type CitationFormat='bibtex'|'ris';
const bibKinds:Record<string,CitationKind>={book:'book',article:'journal',misc:'website',online:'website',mastersthesis:'thesis',phdthesis:'thesis',techreport:'report',report:'report',inproceedings:'conference',conference:'conference'};
const risKinds:Record<string,CitationKind>={BOOK:'book',JOUR:'journal',ELEC:'website',THES:'thesis',RPRT:'report',CONF:'conference',CPAPER:'conference',WEB:'website'};
function source(kind:CitationKind,fields:Partial<CitationSource>,id:()=>string){
 const s=readCitationSource({id:id(),kind,authors:'',title:'',year:'',container:'',publisher:'',volume:'',issue:'',pages:'',url:'',doi:'',...fields});
 if(!s)throw Error('Nguồn thiếu dữ liệu bắt buộc hoặc có trường không hợp lệ.');return s;
}
function fullDate(value:string|undefined){const normalized=(value??'').replaceAll('/','-').replace(/-$/,'');return /^\d{4}-\d{2}-\d{2}$/.test(normalized)?normalized:'';}
function parseBib(input:string,id:()=>string){
 let i=0;const out:CitationSource[]=[];
 const whitespace=()=>{while(i<input.length&&/\s/.test(input[i]!))i++;};
 const token=()=>{whitespace();const m=/^[a-zA-Z][a-zA-Z0-9_-]*/.exec(input.slice(i));if(!m)throw Error('BibTeX: trường không hợp lệ.');i+=m[0].length;return m[0].toLowerCase();};
 const expect=(c:string)=>{whitespace();if(input[i++]!==c)throw Error('BibTeX: thiếu '+c);};
 function value(){whitespace();let result='';const opener=input[i++];
 if(opener==='{'||opener==='"'){const closer=opener==='{'?'}':'"';let depth=0;while(i<input.length){const c=input[i++]!;if(c==='\\'){const next=input[i++]??'';if(!['\\','{','}','"'].includes(next))throw Error('BibTeX: lệnh TeX chưa hỗ trợ. Dùng Unicode.');result+=next;continue;}if(c===closer&&depth===0)return result.replace(/\s+/g,' ').trim();if(c==='{'){depth++;continue;}if(c==='}'&&depth){depth--;continue;}result+=c;}throw Error('BibTeX: giá trị chưa đóng.');}
 if(opener&&/\d/.test(opener)){result=opener;while(/\d/.test(input[i]??''))result+=input[i++];return result;}
 throw Error('BibTeX: chỉ hỗ trợ giá trị chữ hoặc số, không hỗ trợ macro.');
 }
 while(i<input.length){whitespace();if(i>=input.length)break;expect('@');const type=token(),kind=bibKinds[type];if(!kind)throw Error('BibTeX: loại nguồn chưa hỗ trợ: '+type);
 expect('{');const start=i;while(i<input.length&&input[i]!==',')i++;if(!/^[^\s{},]+$/.test(input.slice(start,i).trim()))throw Error('BibTeX: khóa không hợp lệ.');expect(',');
 const f:Record<string,string>=Object.create(null);
 while(true){whitespace();if(input[i]==='}'){i++;break;}const k=token();expect('=');if(k in f)throw Error('BibTeX: trường trùng.');f[k]=value();whitespace();if(input[i]===',')i++;else if(input[i]!=='}')throw Error('BibTeX: thiếu dấu phẩy.');}
 out.push(source(kind,{authors:(f.author??'').split(/\s+and\s+/i).join('; '),title:f.title,year:f.year,container:f.journal??f.booktitle??f.website,publisher:f.publisher??f.school??f.institution,volume:f.volume,issue:f.number,pages:f.pages,url:f.url,doi:f.doi,edition:f.edition,published:fullDate(f.date),accessed:fullDate(f.urldate),thesisType:f.type,reportNumber:f.reportnumber,place:f.address},id));
 if(out.length>200)throw Error('Tối đa 200 nguồn.');
 }
 return out;
}
function parseRis(input:string,id:()=>string){
 const out:CitationSource[]=[];let f:Record<string,string[]>|null=null;
 for(const line of input.split(/\r?\n/)){if(!line.trim())continue;const m=/^([A-Z0-9]{2})  -\s?(.*)$/.exec(line);if(!m)throw Error('RIS: dòng không hợp lệ.');
 const k=m[1]!,v=m[2]!;
 if(k==='TY'){if(f)throw Error('RIS: thiếu ER.');f=Object.create(null) as Record<string,string[]>;f.TY=[v.trim()];continue;}
 if(!f)throw Error('RIS: thiếu TY.');
 if(k==='ER'){const one=(...keys:string[])=>keys.map(k=>f![k]?.[0]).find(Boolean)??'';const kind=risKinds[one('TY')];if(!kind)throw Error('RIS: loại nguồn chưa hỗ trợ.');
 out.push(source(kind,{authors:(f.AU??f.A1??[]).join('; '),title:one('TI','T1'),year:one('PY','Y1').match(/^\d{4}/)?.[0]??'',container:one('JO','JF','T2'),publisher:one('PB'),volume:one('VL'),issue:one('IS'),pages:[one('SP'),one('EP')].filter(Boolean).join('–'),url:one('UR'),doi:one('DO'),edition:one('ET'),published:fullDate(one('DA')),accessed:fullDate(one('Y2')),thesisType:kind==='thesis'?one('M3'):'',reportNumber:kind==='report'?one('M1'):'',place:one('CY')},id));f=null;if(out.length>200)throw Error('Tối đa 200 nguồn.');continue;}
 (f[k]??=[]).push(v.trim());
 }
 if(f)throw Error('RIS: thiếu ER.');return out;
}
export function importCitationData(input:string,format:CitationFormat,id:()=>string=()=>crypto.randomUUID()){
 if(input.length>500000)throw Error('Tệp trích dẫn tối đa 500 KB.');
 const rows=format==='bibtex'?parseBib(input.replace(/^\uFEFF/,''),id):parseRis(input.replace(/^\uFEFF/,''),id);
 if(!rows.length)throw Error('Không tìm thấy nguồn.');
 return rows;
}
export function mergeCitationImports(existing:CitationSource[],incoming:CitationSource[]){
 const added:CitationSource[]=[];let skipped=0;
 for(const s of incoming){if([...existing,...added].some(a=>a.id===s.id||duplicateCitation(a,s))){skipped++;continue;}added.push(s);}
 if(existing.length+added.length>200)throw Error('Thư viện tối đa 200 nguồn.');return {added,skipped};
}
export function exportCitationData(sources:CitationSource[],format:CitationFormat){
 const types:Record<CitationKind,string>=format==='bibtex'?{book:'book',journal:'article',website:'misc',thesis:'phdthesis',report:'techreport',conference:'inproceedings'}:{book:'BOOK',journal:'JOUR',website:'ELEC',thesis:'THES',report:'RPRT',conference:'CONF'};
 return sources.map(s=>{
  if(format==='bibtex'){const escape=(x:string)=>x.replace(/[\\{}"]/g,c=>'\\'+c);
  const fields:Record<string,string>={author:s.authors.split(';').map(x=>x.trim()).join(' and '),title:s.title,year:s.year,[s.kind==='journal'?'journal':'booktitle']:s.container,[s.kind==='thesis'?'school':s.kind==='report'?'institution':'publisher']:s.publisher,volume:s.volume,number:s.issue,pages:s.pages,url:s.url,doi:s.doi,edition:s.edition??'',date:s.published??'',urldate:s.accessed??'',type:s.thesisType??'',reportnumber:s.reportNumber??'',address:s.place??''};
  return '@'+types[s.kind]+'{'+s.id+',\n'+Object.entries(fields).filter(([,v])=>v).map(([k,v])=>'  '+k+' = {'+escape(v)+'}').join(',\n')+'\n}';}
  const pages=s.pages.split(/[–—-]/,2);const tags:[string,string][]=[['TY',types[s.kind]],...s.authors.split(';').map(a=>['AU',a.trim()] as [string,string]),['TI',s.title],['PY',s.year],['JO',s.container],['PB',s.publisher],['VL',s.volume],['IS',s.issue],['SP',pages[0]??''],['EP',pages[1]??''],['UR',s.url],['DO',s.doi],['ET',s.edition??''],['DA',s.published??''],['Y2',s.accessed??''],['M3',s.thesisType??''],['M1',s.reportNumber??''],['CY',s.place??'']];
  return tags.filter(([,v])=>v).map(([k,v])=>k+'  - '+v).join('\n')+'\nER  -';
 }).join('\n\n')+'\n';
}
