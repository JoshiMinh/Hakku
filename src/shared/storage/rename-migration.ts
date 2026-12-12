const LEGACY_STORAGE_KEYS = {
  sync: { old: "hakkutsu_settings", current: "hakku_settings" },
  local: { old: "hakkutsu_vocabulary", current: "hakku_vocabulary" },
} as const;

let storageMigration: Promise<void> | undefined;
const databaseMigrations = new Map<string, Promise<void>>();

/** Move browser storage values once, keeping the Hakku value when it already exists. */
export function migrateLegacyStorage(): Promise<void> {
  if (storageMigration) return storageMigration;
  storageMigration = (async () => {
    if (typeof chrome === "undefined" || !chrome.storage) return;

    for (const [areaName, keys] of Object.entries(LEGACY_STORAGE_KEYS) as Array<[
      keyof typeof LEGACY_STORAGE_KEYS,
      (typeof LEGACY_STORAGE_KEYS)[keyof typeof LEGACY_STORAGE_KEYS],
    ]>) {
      const area = chrome.storage[areaName];
      try {
        const values = await area.get([keys.old, keys.current]);
        if (values[keys.current] === undefined && values[keys.old] !== undefined) {
          await area.set({ [keys.current]: values[keys.old] });
        }
        if (values[keys.old] !== undefined) await area.remove(keys.old);
      } catch {
        // A failed move leaves the old value in place so a later call can retry.
      }
    }
  })().finally(() => { storageMigration = undefined; });
  return storageMigration;
}

interface StoreSnapshot {
  name: string;
  keyPath: string | string[] | null;
  autoIncrement: boolean;
  indexes: Array<{ name: string; keyPath: string | string[]; unique: boolean; multiEntry: boolean }>;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  });
}

function openExistingDatabase(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    let absent = false;
    const request = indexedDB.open(name);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) {
        absent = true;
        request.transaction?.abort();
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      if (absent) {
        database.close();
        const deletion = indexedDB.deleteDatabase(name);
        deletion.onsuccess = () => resolve(null);
        deletion.onerror = () => reject(deletion.error);
        deletion.onblocked = () => reject(new Error(`Could not remove temporary database ${name}.`));
      } else {
        resolve(database);
      }
    };
    request.onerror = () => {
      if (absent && request.error?.name === "AbortError") resolve(null);
      else reject(request.error);
    };
    request.onblocked = () => reject(new Error(`Could not open legacy database ${name}.`));
  });
}

function deleteLegacyDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    // Another old page may still have it open; copied Hakku data is already safe.
    request.onblocked = () => resolve();
  });
}

async function readDatabase(database: IDBDatabase): Promise<StoreSnapshot[]> {
  const snapshots: StoreSnapshot[] = [];
  const storeNames = Array.from(database.objectStoreNames);
  if (storeNames.length === 0) return snapshots;
  const transaction = database.transaction(storeNames, "readonly");
  const done = transactionDone(transaction);
  for (const name of storeNames) {
    const store = transaction.objectStore(name);
    snapshots.push({
      name,
      keyPath: store.keyPath as string | string[] | null,
      autoIncrement: store.autoIncrement,
      indexes: Array.from(store.indexNames, (indexName) => {
        const index = store.index(indexName);
        return { name: index.name, keyPath: index.keyPath as string | string[], unique: index.unique, multiEntry: index.multiEntry };
      }),
    });
  }
  await done;
  return snapshots;
}

async function copyStoreRecords(source: IDBDatabase, target: IDBDatabase, snapshot: StoreSnapshot): Promise<void> {
  const batchSize = 500;
  let afterKey: IDBValidKey | undefined;
  while (true) {
    const sourceTransaction = source.transaction(snapshot.name, "readonly");
    const sourceDone = transactionDone(sourceTransaction);
    const sourceStore = sourceTransaction.objectStore(snapshot.name);
    const range = afterKey === undefined ? undefined : IDBKeyRange.lowerBound(afterKey, true);
    const [keys, values] = await Promise.all([
      requestResult(sourceStore.getAllKeys(range, batchSize)),
      requestResult(sourceStore.getAll(range, batchSize)),
    ]);
    await sourceDone;
    if (keys.length === 0) return;

    const targetTransaction = target.transaction(snapshot.name, "readwrite");
    const targetDone = transactionDone(targetTransaction);
    const targetStore = targetTransaction.objectStore(snapshot.name);
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index];
      if (await requestResult(targetStore.get(key)) !== undefined) continue;
      if (snapshot.keyPath === null) targetStore.put(values[index], key);
      else targetStore.put(values[index]);
    }
    await targetDone;
    afterKey = keys[keys.length - 1];
  }
}

/** Copy a legacy IndexedDB into its Hakku name. Existing Hakku records take precedence. */
export function migrateLegacyDatabase(oldName: string, currentName: string): Promise<void> {
  if (typeof indexedDB === "undefined") return Promise.resolve();
  const key = `${oldName}\0${currentName}`;
  let migration = databaseMigrations.get(key);
  if (!migration) {
    migration = (async () => {
      const oldDatabase = await openExistingDatabase(oldName);
      if (!oldDatabase) return;
      let snapshots: StoreSnapshot[];
      let version: number;
      version = oldDatabase.version;
      snapshots = await readDatabase(oldDatabase);

      const request = indexedDB.open(currentName, Math.max(1, version));
      request.onupgradeneeded = () => {
        const database = request.result;
        for (const snapshot of snapshots) {
          const store = database.objectStoreNames.contains(snapshot.name)
            ? request.transaction!.objectStore(snapshot.name)
            : database.createObjectStore(snapshot.name, { keyPath: snapshot.keyPath, autoIncrement: snapshot.autoIncrement });
          for (const index of snapshot.indexes) {
            if (!store.indexNames.contains(index.name)) store.createIndex(index.name, index.keyPath, {
              unique: index.unique,
              multiEntry: index.multiEntry,
            });
          }
        }
      };
      try {
        const currentDatabase = await new Promise<IDBDatabase>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
          request.onblocked = () => reject(new Error(`Could not open Hakku database ${currentName}.`));
        });
        try {
          for (const snapshot of snapshots) {
            if (!currentDatabase.objectStoreNames.contains(snapshot.name)) continue;
            await copyStoreRecords(oldDatabase, currentDatabase, snapshot);
          }
        } finally {
          currentDatabase.close();
        }
      } finally {
        oldDatabase.close();
      }
      try { await deleteLegacyDatabase(oldName); } catch { /* The copied Hakku database remains authoritative. */ }
    })();
    databaseMigrations.set(key, migration);
    migration.catch(() => databaseMigrations.delete(key));
  }
  return migration;
}
