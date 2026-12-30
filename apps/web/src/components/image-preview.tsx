"use client";
import {useEffect,useState} from 'react';
import {assetReference,assetImageUrl,isSafeEmbeddedImage,readImageEdit,imageEditChanged,readImageLayout,imageMargins,isInlineImageLayout} from '@converge/shared';
import {loadImageBytes} from '../lib/asset-client';
import {renderImageBlob} from '../lib/image-render';
export function ImagePreview({attrs}:{attrs:Record<string,unknown>}){
  const ref=assetReference(attrs),source=ref?assetImageUrl(ref):isSafeEmbeddedImage(attrs.src)?attrs.src:null;
  const edit=readImageEdit(attrs),changed=imageEditChanged(edit);
  const key=JSON.stringify(attrs);
  const [result,setResult]=useState<{key:string;src:string|null}>({key:'',src:null});
  useEffect(()=>{
    if(!source||!changed)return;
    let active=true,url='';
    void loadImageBytes(attrs).then(blob=>renderImageBlob(blob,attrs)).then(blob=>{if(active){url=URL.createObjectURL(blob);setResult({key,src:url});}}).catch(()=>{if(active)setResult({key,src:null});});
    return()=>{active=false;if(url)URL.revokeObjectURL(url);};
  },[key,source,changed]);
  const src=changed?(result.key===key?result.src:null):source;
  const layout=readImageLayout(attrs);
  const margin=imageMargins(attrs).map(n=>n+'px').join(' '),mode=layout.layout;
  const inlineStyle:React.CSSProperties=mode==='wrap'?{float:attrs.alignment==='right'?'right':'left',margin}:mode==='front'||mode==='behind'?{position:'absolute',top:0,...(attrs.alignment==='right'?{right:0}:attrs.alignment==='center'?{left:'50%',transform:'translateX(-50%)'}:{left:0}),zIndex:mode==='behind'?-1:1,margin}:mode==='inline'?{display:'inline-block',verticalAlign:'middle',margin}:{};
  const image=src?<img data-image-layout={mode} src={src} alt={typeof attrs.alt==='string'?attrs.alt:''} style={{display:layout.layout==='inline'?'inline-block':'block',verticalAlign:'middle',height:edit.heightPx??'auto',maxWidth:'100%',width:(Number(attrs.width)||100)+'%',marginLeft:attrs.alignment==='left'?0:'auto',marginRight:attrs.alignment==='right'?0:'auto',...inlineStyle}}/>:<span role="status">Ảnh đang tải hoặc không khả dụng.</span>;
  if(isInlineImageLayout(layout.layout))return image;
  return layout.caption?<figure className="asset-captioned-image" style={{marginBlock:layout.margin}}>{image}<figcaption style={{textAlign:attrs.alignment==='left'?'left':attrs.alignment==='right'?'right':'center'}}>{layout.caption}</figcaption></figure>:<div style={{marginBlock:layout.margin}}>{image}</div>;
}
