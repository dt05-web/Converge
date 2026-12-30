'use client';
import * as React from 'react';
import {Marked,type Token,type Tokens} from 'marked';
const parser=new Marked({gfm:true,breaks:true});
function safeHref(value:string){try{const url=new URL(value);return['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null;}catch{return null;}}
/** Render parsed tokens as React nodes, never HTML. Images and raw HTML cannot fetch or execute. */
export function AssistantMarkdown({text}:{text:string}){
 const tokens=React.useMemo(()=>{try{if(text.length>20000||text.split('\n').some(line=>/^(?:>\s*){16}|^[ \t]{100}/u.test(line)))return null;return parser.lexer(text);}catch{return null;}},[text]);
 let count=0;
 function render(items:Token[],depth=0):React.ReactNode[]{return items.map((token,index)=>{
  if(++count>1200||depth>16)return <React.Fragment key={index}>{token.raw}</React.Fragment>;
  const children=()=>render((token as {tokens?:Token[]}).tokens??[],depth+1);
  switch(token.type){
   case 'space':case 'def':return null;
   case 'paragraph':return <p key={index}>{children()}</p>;
   case 'text':return <React.Fragment key={index}>{(token as Tokens.Text).tokens?children():token.text}</React.Fragment>;
   case 'heading':return React.createElement('h'+Math.min(5,Number(token.depth)+2),{key:index},children());
   case 'strong':return <strong key={index}>{children()}</strong>;
   case 'em':return <em key={index}>{children()}</em>;
   case 'del':return <del key={index}>{children()}</del>;
   case 'br':return <br key={index}/>;
   case 'hr':return <hr key={index}/>;
   case 'codespan':return <code key={index}>{token.text}</code>;
   case 'code':return <pre key={index}><code>{token.text}</code></pre>;
   case 'blockquote':return <blockquote key={index}>{children()}</blockquote>;
   case 'html':return <React.Fragment key={index}>{token.raw}</React.Fragment>;
   case 'escape':return <React.Fragment key={index}>{token.text}</React.Fragment>;
   case 'image':return <span key={index}>[Ảnh: {token.text}]</span>;
   case 'link':{const link=token as Tokens.Link,href=safeHref(link.href);return href&&!link.autolink?<a key={index} href={href} target="_blank" rel="noopener noreferrer nofollow" title="Đường dẫn trong câu trả lời; chưa xác minh nguồn">{children()}</a>:<span key={index}>{children()}</span>;}
   case 'list':{const list=token as Tokens.List;return React.createElement(list.ordered?'ol':'ul',{key:index,...list.ordered&&Number.isSafeInteger(list.start)?{start:list.start}:{}},list.items.map((item,i)=><li key={i}>{item.task?<span aria-label={item.checked?'Đã đánh dấu':'Chưa đánh dấu'}>{item.checked?'☑ ':'☐ '}</span>:null}{render(item.tokens.filter(t=>t.type!=='checkbox'),depth+1)}</li>));}
   case 'table':{const table=token as Tokens.Table;return <div className="assistant-table-scroll" key={index}><table><thead><tr>{table.header.map((cell,i)=><th key={i}>{render(cell.tokens,depth+1)}</th>)}</tr></thead><tbody>{table.rows.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{render(cell.tokens,depth+1)}</td>)}</tr>)}</tbody></table></div>;}
   default:return <React.Fragment key={index}>{token.raw??''}</React.Fragment>;
  }
 });}
 return <div className="assistant-answer assistant-markdown">{tokens?render(tokens):text}</div>;
}
