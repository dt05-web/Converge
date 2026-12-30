'use client';
import {useEffect,useState} from 'react';
import {useParams} from 'next/navigation';
import {api,type RichContent} from '@/lib/api';
import {RichPreview} from '@/components/rich-preview';
type PublicContent={title:string;revision:number;content:RichContent;permissions:{copy:boolean;print:boolean}};
export default function PublicDocument(){
 const {id}=useParams<{id:string}>();
 const [data,setData]=useState<PublicContent|null>(null),[loading,setLoading]=useState(true);
 useEffect(()=>{
  let alive=true;
  const token=new URLSearchParams(location.hash.slice(1)).get('share');
  if(!token){setLoading(false);return;}
  async function refresh(){try{
   const value=await api<PublicContent>('/documents/'+id+'/sharing/public-read',{method:'POST',body:JSON.stringify({token})});
   if(alive)setData(value);
  }catch{if(alive)setData(null);}finally{if(alive)setLoading(false);}}
  void refresh();const timer=setInterval(refresh,5000);
  return()=>{alive=false;clearInterval(timer);};
 },[id]);
 return <main className="standalone-error" style={{maxWidth:900,margin:'24px auto',padding:24}} onCopyCapture={e=>{if(!data?.permissions.copy)e.preventDefault();}} onCutCapture={e=>{if(!data?.permissions.copy)e.preventDefault();}}>
  <h1>Converge · Bản xem công khai</h1>
  {loading?<p>Đang tải tài liệu…</p>:data?<><h2>{data.title}</h2><p>Chỉ xem · phiên bản {data.revision} · Không cần đăng nhập</p><article aria-label="Nội dung công khai" data-public-print={data.permissions.print?'allowed':'restricted'}><RichPreview content={data.content}/></article><style media="print">{'[data-public-print="restricted"]{display:none!important}'}</style></>:<p role="alert">Liên kết công khai không còn hiệu lực hoặc không thể kết nối.</p>}
 </main>;
}
