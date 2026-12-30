/** Read dimensions without executing or loading an external image. */
export function rasterDimensions(bytes:Uint8Array,type:'png'|'jpeg'){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let width=0,height=0;
 if(type==='png'){
  if(bytes.length<33||![137,80,78,71,13,10,26,10].every((x,i)=>bytes[i]===x)||v.getUint32(8)!==13||v.getUint32(12)!==0x49484452)throw Error('PNG không hợp lệ.');
  width=v.getUint32(16);height=v.getUint32(20);
 }else{
  if(bytes.length<12||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)throw Error('JPEG không hợp lệ.');
  for(let i=2;i+3<bytes.length;){
   if(bytes[i++]!==255)throw Error('JPEG marker không hợp lệ.');
   while(bytes[i]===255)i++;
   const m=bytes[i++]!;
   if(m===0xda||m===0xd9)break;
   if(i+2>bytes.length)throw Error('JPEG bị cắt.');
   const len=v.getUint16(i);if(len<2||i+len>bytes.length)throw Error('JPEG segment không hợp lệ.');
   if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(m)){
    if(len<8)throw Error('JPEG SOF không hợp lệ.');
    height=v.getUint16(i+3);width=v.getUint16(i+5);break;
   }i+=len;
  }
 }
 if(!width||!height||width*height>12000000)throw Error('Ảnh vượt giới hạn kích thước điểm ảnh.');
 return {width,height};
}
