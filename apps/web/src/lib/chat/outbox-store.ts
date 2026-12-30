export type OutboxInput = {
  body: string;
  recipientId: string | null;
  replyToId?: string;
  clientMessageId?: string;
};
export type ChatOutboxEntry = Omit<OutboxInput, 'clientMessageId'> & {
  clientMessageId: string;
  createdAt: string;
  attempts: number;
  status: 'queued' | 'sending' | 'failed';
  error?: string;
};
export type StoredEntry = ChatOutboxEntry & {
  userId: string;
  documentId: string;
  nextAttemptAt: number;
  order?: number;
};

let connection: Promise<IDBDatabase> | undefined;
function openDatabase() {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('converge-chat-outbox', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('messages', { keyPath: 'order', autoIncrement: true });
        store.createIndex('conversationOwner', ['userId', 'documentId']);
        store.createIndex('intent', ['userId', 'documentId', 'clientMessageId'], { unique: true });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onclose = () => { connection = undefined; };
        db.onversionchange = () => { db.close(); connection = undefined; };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    }).catch(error => { connection = undefined; throw error; });
  }
  return connection;
}

export async function listEntries(userId: string, documentId: string): Promise<StoredEntry[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('messages');
    const request = tx.objectStore('messages').index('conversationOwner').getAll([userId, documentId]);
    tx.oncomplete = () => resolve(request.result as StoredEntry[]);
    tx.onabort = () => reject(tx.error);
  });
}

// Read and update in the same transaction, including when another tab is writing.
async function updateIntent(
  userId: string, documentId: string, id: string,
  change: (current: StoredEntry | undefined) => StoredEntry | undefined,
) {
  const db = await openDatabase();
  return new Promise<StoredEntry | undefined>((resolve, reject) => {
    let result: StoredEntry | undefined;
    const tx = db.transaction('messages', 'readwrite');
    const store = tx.objectStore('messages');
    const read = store.index('intent').get([userId, documentId, id]);
    read.onsuccess = () => {
      const current = read.result as StoredEntry | undefined;
      const next = change(current);
      result = next;
      if (next && next !== current) store.put(next);
      else if (!next && current?.order !== undefined) store.delete(current.order);
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
  });
}

export function queueEntry(userId: string, documentId: string, input: OutboxInput) {
  const id = input.clientMessageId ?? crypto.randomUUID();
  return updateIntent(userId, documentId, id, current => current ?? {
    ...input, userId, documentId, clientMessageId: id, createdAt: new Date().toISOString(),
    status: 'queued', attempts: 0, nextAttemptAt: 0,
  });
}

export function changeEntry(userId: string, documentId: string, id: string,
  fields: Pick<StoredEntry, 'status'> & Partial<Pick<StoredEntry, 'error' | 'attempts' | 'nextAttemptAt'>>) {
  return updateIntent(userId, documentId, id, current => current && { ...current, ...fields });
}

export function claimEntry(userId: string, documentId: string, id: string) {
  return updateIntent(userId, documentId, id, current =>
    current && current.status !== 'failed' ? { ...current, status: 'sending' } : current);
}

export function removeEntry(userId: string, documentId: string, id: string, cancel = false) {
  return updateIntent(userId, documentId, id, current => {
    if (!current || !cancel || current.status === 'failed') return undefined;
    return current.status === 'queued' && current.attempts === 0 ? undefined : current;
  });
}
