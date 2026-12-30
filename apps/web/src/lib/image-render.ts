import {imageEditChanged,readImageEdit} from '@converge/shared';

/** The stored raster is immutable. All rendering paths use this same pipeline. */
export async function renderImageBlob(blob:Blob,attrs:Record<string,unknown>):Promise<Blob>{
  const edit=readImageEdit(attrs);
  if(!imageEditChanged(edit))return blob;
  const url=URL.createObjectURL(blob);
  try{
    const image=new Image();image.src=url;await image.decode();
    const w=image.naturalWidth,h=image.naturalHeight;
    if(!w||!h||w*h>12000000||w>8192||h>8192)throw new Error('Kích thước ảnh không hợp lệ.');
    const x=Math.floor(w*edit.cropLeft/100),y=Math.floor(h*edit.cropTop/100);
    const cw=Math.max(1,w-x-Math.floor(w*edit.cropRight/100)),ch=Math.max(1,h-y-Math.floor(h*edit.cropBottom/100));
    const swapped=edit.rotation===90||edit.rotation===270;
    const canvas=document.createElement('canvas');canvas.width=swapped?ch:cw;canvas.height=swapped?cw:ch;
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Không khởi tạo được trình xử lý ảnh.');
    ctx.translate(canvas.width/2,canvas.height/2);
    ctx.rotate(edit.rotation*Math.PI/180);ctx.scale(edit.flipX?-1:1,edit.flipY?-1:1);
    ctx.drawImage(image,x,y,cw,ch,-cw/2,-ch/2,cw,ch);ctx.resetTransform();
    if(edit.brightness!==100||edit.contrast!==100||edit.opacity!==100){
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height),data=pixels.data;
      const b=edit.brightness/100,c=edit.contrast/100,a=edit.opacity/100;
      for(let i=0;i<data.length;i+=4){
        for(let k=0;k<3;k++)data[i+k]=Math.round((data[i+k]!*b-128)*c+128);
        data[i+3]=Math.round(data[i+3]!*a);
      }
      ctx.putImageData(pixels,0,0);
    }
    if(edit.borderWidth){ctx.strokeStyle=edit.borderColor;ctx.lineWidth=edit.borderWidth*2;ctx.strokeRect(0,0,canvas.width,canvas.height);}
    return await new Promise<Blob>((resolve,reject)=>canvas.toBlob(out=>out?resolve(out):reject(new Error('Không kết xuất được ảnh.')),'image/png'));
  }finally{URL.revokeObjectURL(url);}
}
