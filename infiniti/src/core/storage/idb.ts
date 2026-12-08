// Tiny promise wrapper around IndexedDB (own implementation, no library).

export function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Transaktion abgebrochen'));
    tx.onerror = () => reject(tx.error);
  });
}

export function openDB(
  name: string,
  version: number,
  upgrade: (db: IDBDatabase, oldVersion: number) => void,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(name, version);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = (e) => upgrade(req.result, e.oldVersion);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Datenbank blockiert (anderer Tab offen?)'));
  });
}

export class KV {
  constructor(
    private db: IDBDatabase,
    private storeName: string,
  ) {}
  async get<T>(key: IDBValidKey): Promise<T | undefined> {
    const tx = this.db.transaction(this.storeName, 'readonly');
    return reqToPromise(tx.objectStore(this.storeName).get(key)) as Promise<T | undefined>;
  }
  async put(value: unknown, key?: IDBValidKey): Promise<void> {
    const tx = this.db.transaction(this.storeName, 'readwrite');
    tx.objectStore(this.storeName).put(value, key);
    await txDone(tx);
  }
  async delete(key: IDBValidKey): Promise<void> {
    const tx = this.db.transaction(this.storeName, 'readwrite');
    tx.objectStore(this.storeName).delete(key);
    await txDone(tx);
  }
  async getAll<T>(): Promise<T[]> {
    const tx = this.db.transaction(this.storeName, 'readonly');
    return reqToPromise(tx.objectStore(this.storeName).getAll()) as Promise<T[]>;
  }
  async keys(): Promise<IDBValidKey[]> {
    const tx = this.db.transaction(this.storeName, 'readonly');
    return reqToPromise(tx.objectStore(this.storeName).getAllKeys());
  }
  async clear(): Promise<void> {
    const tx = this.db.transaction(this.storeName, 'readwrite');
    tx.objectStore(this.storeName).clear();
    await txDone(tx);
  }
}
