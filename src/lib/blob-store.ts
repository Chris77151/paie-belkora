/**
 * Stockage BINAIRE des pièces — IndexedDB + Supabase Storage (quand configuré).
 *
 * Pourquoi ni `localStorage` ni l'`AppState` : l'état applicatif est sérialisé en UN seul JSON
 * (localStorage ~5 Mo ; une ligne JSONB côté Supabase). Y loger des PDF encodés en base64 ferait
 * exploser le quota du navigateur et la synchronisation cloud à la première dizaine de documents.
 *
 * Le partage est donc scindé :
 *  - les MÉTADONNÉES (qui, quoi, quand, taille, empreinte) vivent dans l'`AppState` — elles
 *    suivent la synchronisation Supabase, tout poste sait donc qu'une pièce existe ;
 *  - le BINAIRE vit en IndexedDB (cache local, clé = id de la fiche) ET, quand Supabase est
 *    configuré, dans le bucket Storage `pieces` (même clé = id). Le cloud rend le bouton
 *    « Exporter le PDF » fonctionnel depuis n'importe quel poste ; sans cloud, l'export
 *    reste possible uniquement sur le poste de dépôt (message explicite, jamais de fichier vide).
 *
 * RÈGLE : ce module ne DOIT JAMAIS bloquer l'app. Toute erreur réseau / bucket absent est
 * avalée et l'app retombe sur le cache local.
 */

const DB_NAME = "gca-paie-blobs";
const DB_VERSION = 1;
const STORE = "blobs";

/** Enregistrement stocké : le binaire + le strict nécessaire pour le restituer. */
interface BlobRecord {
  id: string;
  blob: Blob;
  mime: string;
  filename: string;
  at: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB indisponible dans ce navigateur."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Ouverture IndexedDB refusée."));
  });
  // Un échec ne doit pas figer les tentatives suivantes (mode privé, quota, onglet concurrent).
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = run(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error("Opération IndexedDB refusée."));
      }),
  );
}

/** Le stockage binaire est-il utilisable ici ? (faux en mode privé strict, ou navigateur bridé). */
export async function isBlobStoreAvailable(): Promise<boolean> {
  try {
    await openDb();
    return true;
  } catch {
    return false;
  }
}

const STORAGE_BUCKET = "pieces";

/** Tente d'uploader vers Supabase Storage (silencieux si non configuré / bucket absent). */
async function putRemote(id: string, blob: Blob, filename: string): Promise<void> {
  try {
    const { getClient } = await import("@/lib/supabase");
    const client = getClient();
    if (!client) return;
    await client.storage.from(STORAGE_BUCKET).upload(id, blob, {
      upsert: true,
      contentType: blob.type || "application/octet-stream",
      metadata: { filename },
    });
  } catch {
    /* cloud optionnel : le cache local reste la source de vérité */
  }
}

/** Tente de relire depuis Supabase Storage. `null` si indisponible. */
async function getRemote(id: string): Promise<{ blob: Blob; filename: string } | null> {
  try {
    const { getClient } = await import("@/lib/supabase");
    const client = getClient();
    if (!client) return null;
    const { data, error } = await client.storage.from(STORAGE_BUCKET).download(id);
    if (error || !data) return null;
    return { blob: data as Blob, filename: (data as File)?.name || "document" };
  } catch {
    return null;
  }
}

/** Enregistre (ou remplace) un binaire sous `id` : cache local + cloud si configuré. */
export async function putBinary(id: string, blob: Blob, filename: string): Promise<void> {
  const rec: BlobRecord = { id, blob, mime: blob.type || "application/octet-stream", filename, at: new Date().toISOString() };
  await tx("readwrite", (st) => st.put(rec) as IDBRequest<IDBValidKey>);
  void putRemote(id, blob, filename);
}

/** Relit un binaire : cache local d'abord, puis cloud (mis en cache au passage). */
export async function getBinary(id: string): Promise<{ blob: Blob; filename: string } | null> {
  try {
    const rec = await tx<BlobRecord | undefined>("readonly", (st) => st.get(id) as IDBRequest<BlobRecord | undefined>);
    if (rec) return { blob: rec.blob, filename: rec.filename };
  } catch {
    /* continue vers le cloud */
  }
  const remote = await getRemote(id);
  if (remote) {
    try {
      const rec: BlobRecord = { id, blob: remote.blob, mime: remote.blob.type || "application/octet-stream", filename: remote.filename, at: new Date().toISOString() };
      await tx("readwrite", (st) => st.put(rec) as IDBRequest<IDBValidKey>);
    } catch {
      /* cache optionnel */
    }
    return remote;
  }
  return null;
}

/** Supprime un binaire (local + cloud). Silencieux s'il n'existe pas. */
export async function deleteBinary(id: string): Promise<void> {
  try {
    await tx("readwrite", (st) => st.delete(id) as unknown as IDBRequest<undefined>);
  } catch {
    /* rien à supprimer / stockage indisponible */
  }
  try {
    const { getClient } = await import("@/lib/supabase");
    await getClient()?.storage.from(STORAGE_BUCKET).remove([id]);
  } catch {
    /* ignore */
  }
}

/** Identifiants réellement présents SUR CE POSTE — sert à distinguer « absent » de « ailleurs ». */
export async function localBinaryIds(): Promise<Set<string>> {
  try {
    const keys = await tx<IDBValidKey[]>("readonly", (st) => st.getAllKeys() as IDBRequest<IDBValidKey[]>);
    return new Set(keys.map(String));
  } catch {
    return new Set();
  }
}

/**
 * Déclenche le téléchargement du binaire `id` sous `filename`. Renvoie `false` si le fichier
 * n'est pas présent sur ce poste — l'appelant affiche alors un message, jamais un fichier vide.
 */
export async function downloadBinary(id: string, filename?: string): Promise<boolean> {
  const found = await getBinary(id);
  if (!found) return false;
  const url = URL.createObjectURL(found.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename || found.filename || "document.pdf";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Laisse au navigateur le temps d'amorcer le téléchargement avant de révoquer l'URL.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return true;
}

/** Ouvre le binaire dans un nouvel onglet (aperçu PDF / image). Faux s'il est absent du poste. */
export async function openBinary(id: string): Promise<boolean> {
  const found = await getBinary(id);
  if (!found) return false;
  const url = URL.createObjectURL(found.blob);
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
