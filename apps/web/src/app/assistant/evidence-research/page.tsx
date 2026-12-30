import {notFound} from 'next/navigation';
import EvidencePreview from './preview';
export const dynamic='force-dynamic';
export default function Page(){
 if(process.env.NODE_ENV!=='development'||process.env.CONVERGE_KNOWLEDGE_RESEARCH!=='1')notFound();
 return <EvidencePreview/>;
}
