"use client";
import { useAuth } from '@/lib/use-auth';
import { Shell } from '@/components/shell';
import { Loading,Notice } from '@/components/ui';
import { IntelligenceLab } from '@/components/intelligence-lab';
export default function IntelligencePage(){const{user,loading,error}=useAuth();if(loading||!user)return error?<Notice>{error}</Notice>:<Loading/>;return <Shell user={user}><main className="lab-page"><IntelligenceLab/></main></Shell>;}
