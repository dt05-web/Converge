import { api } from './api';

export function callStatus(documentId: string) {
  return api<{ enabled: boolean; canStart: boolean; participants: number; callId: string | null }>(
    '/documents/' + documentId + '/call');
}
