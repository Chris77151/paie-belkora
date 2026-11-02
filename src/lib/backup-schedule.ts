/**
 * Planification de la sauvegarde ZIP — rythme TRIMESTRIEL + à volonté.
 *
 * - Trimestre civil marocain : T1 jan-mar, T2 avr-juin, T3 juil-sep, T4 oct-déc.
 * - Fonctions PURES (date en paramètre, jamais de `new Date()` caché) + testables.
 * - Persistance : localStorage (clé `gca-paie-rh-backup-meta-v1`) — pas de taux en dur
 *   hors constantes de calendrier ; aucune donnée métier inventée.
 */

export interface BackupMeta {
  /** ISO de la dernière sauvegarde ZIP réellement téléchargée. */
  last_at?: string;
  /** Étiquette du trimestre sauvegardé, ex. "2026-T3". */
  last_quarter?: string;
  /** "auto" (rappel trimestriel) ou "volonte" (déclenchée à la main). */
  last_origin?: "auto" | "volonte";
}

export const BACKUP_META_KEY = "gca-paie-rh-backup-meta-v1";

/** Trimestre civil 1-4 d'une date (PUR). */
export function quarterOf(at: Date): 1 | 2 | 3 | 4 {
  return (Math.floor(at.getMonth() / 3) + 1) as 1 | 2 | 3 | 4;
}

/** Étiquette "AAAA-Tn" (PUR). */
export function quarterLabel(at: Date = new Date()): string {
  return `${at.getFullYear()}-T${quarterOf(at)}`;
}

/** Premier jour du trimestre suivant (échéance conseillée, PUR). */
export function nextQuarterStart(at: Date = new Date()): Date {
  const q = quarterOf(at);
  const year = at.getFullYear() + (q === 4 ? 1 : 0);
  const month = q === 4 ? 0 : q * 3;
  return new Date(year, month, 1);
}

/**
 * La sauvegarde trimestrielle est-elle DUE ?
 * Due si : jamais faite, ou trimestre courant ≠ trimestre de `last_at`.
 * (PUR — `now` en paramètre pour testabilité.)
 */
export function isQuarterlyBackupDue(lastIso: string | undefined, now: Date = new Date()): boolean {
  if (!lastIso) return true;
  const last = new Date(lastIso);
  if (Number.isNaN(last.getTime())) return true;
  return quarterLabel(last) !== quarterLabel(now) || last.getFullYear() !== now.getFullYear();
}

/** Nombre de jours depuis la dernière sauvegarde (PUR, -1 si jamais). */
export function daysSinceBackup(lastIso: string | undefined, now: Date = new Date()): number {
  if (!lastIso) return -1;
  const last = new Date(lastIso);
  if (Number.isNaN(last.getTime())) return -1;
  return Math.floor((now.getTime() - last.getTime()) / 86_400_000);
}

/* ---------------- Persistance locale (fine, testée via injection) ---------------- */

export function readBackupMeta(storage: Pick<Storage, "getItem"> = localStorage): BackupMeta {
  try {
    const raw = storage.getItem(BACKUP_META_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as BackupMeta;
  } catch {
    return {};
  }
}

export function writeBackupMeta(
  meta: BackupMeta,
  storage: Pick<Storage, "setItem"> = localStorage,
): void {
  storage.setItem(BACKUP_META_KEY, JSON.stringify(meta));
}

/** Marque une sauvegarde comme faite (origine auto ou volonté). */
export function markBackupDone(
  origin: "auto" | "volonte",
  at: Date = new Date(),
  storage: Pick<Storage, "setItem" | "getItem"> = localStorage,
): BackupMeta {
  const meta: BackupMeta = { last_at: at.toISOString(), last_quarter: quarterLabel(at), last_origin: origin };
  writeBackupMeta(meta, storage);
  return meta;
}
