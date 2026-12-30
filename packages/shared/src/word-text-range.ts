import type {Node} from '@tiptap/pm/model';

/** Contiguous text in sibling body paragraphs or within one simple table.
 * Never cross section/pane/table boundaries or an inline object. */
export function isWordTextRange(model:Node,from:number,to:number):boolean{
 if(!Number.isInteger(from)||!Number.isInteger(to)||from<1||to<=from||to>model.content.size)return false;
 const a=model.resolve(from),z=model.resolve(to);
 if(!a.parent.isTextblock||!z.parent.isTextblock)return false;
 if(!a.sameParent(z)){
  const depth=a.depth-1,parent=a.node(depth);
  const siblings=a.depth===z.depth&&depth>=0&&a.start(depth)===z.start(depth)&&['doc','tableCell','tableHeader'].includes(parent.type.name);
  if(siblings){
   for(let i=a.index(depth);i<=z.index(depth);i++)if(!parent.child(i).isTextblock)return false;
  }else{
   // Cross-cell ranges follow model order, including merged-cell origins.
   // Word continuation cells are checked separately on import.
   const tableDepth=(p:typeof a)=>{for(let d=p.depth-1;d>0;d--)if(p.node(d).type.name==='table')return d;return -1;};
   const t=tableDepth(a);
   if(t<1||t!==tableDepth(z)||a.start(t)!==z.start(t)||a.depth!==t+3||z.depth!==t+3)return false;
   const table=a.node(t);
   for(let r=0;r<table.childCount;r++){
    const row=table.child(r);if(row.type.name!=='tableRow')return false;
    for(let c=0;c<row.childCount;c++){
     const cell=row.child(c);
     if(!['tableCell','tableHeader'].includes(cell.type.name))return false;
     for(let i=0;i<cell.childCount;i++)if(!cell.child(i).isTextblock)return false;
    }
   }
  }
 }
 let valid=true,first=false,last=false;
 model.nodesBetween(from,to,(n,pos)=>{
  if(n.isText){if(pos<=from&&from<pos+n.nodeSize)first=true;if(pos<to&&to<=pos+n.nodeSize)last=true;}
  else if(n.isInline||n.isAtom)valid=false;
 });
 return valid&&first&&last;
}
