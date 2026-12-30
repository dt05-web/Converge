"use client";
import { useAuth } from '@/lib/use-auth';
import { Shell } from '@/components/shell';
import { Loading, Notice } from '@/components/ui';
import { TrainingLab } from '@/components/training-lab';
export default function TrainingPage() {
  const { user, loading, error } = useAuth();
  if (loading || !user) return error ? <Notice>{error}</Notice> : <Loading />;
  return <Shell user={user}><main className="lab-page"><TrainingLab user={user} /></main></Shell>;
}
