import type { Operation } from "./model";

interface EncryptedEdit {
  accountId: string;
  id: string;
  created: number;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
}

function useDatabase<T>(
  mode: IDBTransactionMode,
  request: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("workout-cloud", 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore("edits", { keyPath: ["accountId", "id"] })
        .createIndex("account", "accountId");
    };
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error("Workout storage is blocked"));
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("edits", mode);
      const result = request(tx.objectStore("edits"));
      tx.oncomplete = () => { db.close(); resolve(result.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

export const importQueueKey = (encoded: string) => crypto.subtle.importKey(
  "raw", Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)), "AES-GCM", false, ["encrypt", "decrypt"],
);

export async function saveEdit(accountId: string, key: CryptoKey, operation: Operation, created: number) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key,
    new TextEncoder().encode(JSON.stringify(operation)));
  await useDatabase("readwrite", (store) => store.put({ accountId, id: operation.id, created, iv, ciphertext }));
}

export async function readEdits(accountId: string, key: CryptoKey): Promise<Operation[]> {
  const edits: EncryptedEdit[] = await useDatabase("readonly", (store) => store.index("account").getAll(accountId));
  edits.sort((a, b) => a.created - b.created || a.id.localeCompare(b.id));
  return Promise.all(edits.map(async ({ iv, ciphertext }) =>
    JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext))),
  ));
}

export async function removeEdit(accountId: string, id: string) {
  await useDatabase("readwrite", (store) => store.delete([accountId, id]));
}
