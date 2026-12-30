import type { DocumentContent, PageLayout } from '@converge/shared';

export interface PendingRecovery {
  id: string;
  data: Uint8Array;
  base: DocumentContent | null;
  local: DocumentContent;
  baseLayout?: PageLayout | null;
  localLayout?: PageLayout;
}

export interface CachedDocument {
  key: string;
  state: Uint8Array;
  role: 'owner' | 'editor' | 'commenter' | 'viewer' | null;
  updatedAt: number;
  /** Last confirmed server state, kept apart from edits not yet acknowledged. */
  serverState?: Uint8Array;
  recovery?: PendingRecovery;
}

/** Resolves writes on transaction completion, rather than on request success. */
export class LocalDocumentStore {
  private database?: IDBDatabase;
  constructor(private name = 'converge-documents-v1') {}

  private async open() {
    if (this.database) return this.database;
    if (typeof indexedDB === 'undefined') throw new Error('Trình duyệt không hỗ trợ lưu trữ ngoại tuyến.');
    this.database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('documents', { keyPath: 'key' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Không thể mở kho lưu trữ. Hãy đóng các tab cũ và thử lại.'));
    });
    return this.database;
  }

  async load(key: string): Promise<CachedDocument | undefined> {
    const database = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction('documents', 'readonly');
      const request = transaction.objectStore('documents').get(key);
      request.onsuccess = () => resolve(request.result as CachedDocument | undefined);
      request.onerror = () => reject(request.error);
    });
  }

  async save(value: CachedDocument): Promise<void> {
    const database = await this.open();
    return new Promise((resolve, reject) => {
      // Request the strongest supported IndexedDB durability before reporting
      // a local save. Transaction completion is still not a physical
      // power-loss guarantee (browser, OS and storage hardware matter).
      let transaction: IDBTransaction;
      try {
        transaction = database.transaction('documents', 'readwrite', { durability: 'strict' });
      } catch (error) {
        // Older implementations may reject the optional transaction argument.
        // Do not swallow storage, quota or invalid-state errors.
        if (!(error instanceof TypeError)) throw error;
        transaction = database.transaction('documents', 'readwrite');
      }
      transaction.objectStore('documents').put(value);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error ?? new Error('Local save aborted'));
    });
  }

  close() { this.database?.close(); this.database = undefined; }
}
