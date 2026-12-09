/**
 * Doublons de salariés issus du bouton « Importer depuis Odoo ».
 *
 * Cause : `mergeEmployees` n'apparie que par lien Odoo (`_odoo_id`), matricule
 * puis CIN. Toute fiche créée SANS ces clés (saisie manuelle sans matricule/CIN,
 * enregistrement Odoo recréé sous un autre id, matricule modifié entre deux
 * imports) est donc réimportée en DOUBLE au lieu d'être fusionnée.
 *
 * Règle tenue (skill audit-anti-hallucination : jamais de fusion aveugle) :
 *  - candidats = même société + même nom normalisé (casse/accents/ordre insensibles) ;
 *  - fusion AUTOMATIQUE seulement sans CONFLIT : aucun champ d'identité
 *    (matricule, CIN, CNSS, téléphone, e-mail pro) renseigné des DEUX côtés avec
 *    des valeurs différentes — deux homonymes distingués par leurs pièces ne
 *    fusionnent JAMAIS seuls, ils sont signalés en conflit pour arbitrage manuel ;
 *  - conservé = le PLUS CORRECT : score de complétude (champs renseignés), puis
 *    lien Odoo, puis CNSS, puis id stable (déterministe) ; les champs VIDES du
 *    conservé sont complétés depuis les doublons (jamais d'écrasement) ;
 *  - toutes les références (`payslips`, `leaves`, avances, accidents, pièces,
 *    demandes, versements, distributions) sont repointées avant suppression.
 * Moteur PUR + tests (travaille sur des copies, jamais sur le store direct).
 */
import type {
  AppState, Employee,
} from "@/data/types";

const norm = (v: string | undefined | null): string => (v ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** Clé de regroupement : prénom + nom normalisés, insensibles casse/accents/ordre. */
export function duplicateNameKey(firstName: string | undefined, lastName: string | undefined): string {
  const full = `${firstName ?? ""} ${lastName ?? ""}`
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
  return full.split(" ").filter(Boolean).sort().join(" ");
}

/**
 * Clé d'appariement d'un salarié à l'import (société + nom, ordre conservé).
 *
 * Purge les placeholders (« - », « — ») que les fiches posent aux prénoms
 * seuls : sans elle, la ligne « victor » ne retrouve jamais la fiche
 * (« victor », « - ») créée au passage précédent, et CHAQUE chargement recrée
 * le salarié (défaut prouvé : N lignes « victor - / ND-KN1017-016 »). Même
 * normalisation côté lignes (recherche) et côté fiches (index) — les deux
 * doivent passer par ici, jamais par un `norm` local.
 */
export function ndMatchKey(firmId: string, fullName: string): string {
  const words = fullName
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z\s]/g, " ")
    .split(" ").filter(Boolean);
  return `${firmId}::${words.join(" ")}`;
}

/** Champs d'identité discriminants : un désaccord des deux côtés = homonymes, pas doublons. */
const IDENTITY_FIELDS = ["matricule", "cin", "cnss_number", "phone", "work_email"] as const;

/** Champs qui font la « correction » d'une fiche (complétude). */
const COMPLETENESS_FIELDS: (keyof Employee)[] = [
  "matricule", "cin", "cnss_number", "birth_date", "position", "site",
  "marital_status", "phone", "work_email", "address", "bank_rib", "contract_end",
];

const filled = (v: unknown): boolean => v !== undefined && v !== null && String(v).trim() !== "";

/** Score de correction : champs renseignés (+2 lien Odoo, +2 CNSS). */
export function employeeScore(e: Employee): number {
  let s = 0;
  for (const f of COMPLETENESS_FIELDS) if (filled(e[f])) s += 1;
  if ((e as Employee & { _odoo_id?: number })._odoo_id != null) s += 2;
  if (filled(e.cnss_number)) s += 2;
  if (filled(e.dependents) && e.dependents > 0) s += 1;
  return s;
}

/**
 * Deux fiches se contredisent-elles sur une identité renseignée des deux côtés ?
 * `_odoo_id` N'EST PAS une identité : Odoo recrée le salarié sous un nouvel id
 * (ex. Brahim Swafa réexporté) — un `_odoo_id` différent ne bloque donc jamais
 * une fusion, le plus récent est conservé. Seuls les champs d'état civil
 * (dont matricule/CIN/CNSS) bloquent.
 */
export function employeesConflict(a: Employee, b: Employee): string | null {
  for (const f of IDENTITY_FIELDS) {
    const va = norm(a[f] as string | undefined);
    const vb = norm(b[f] as string | undefined);
    if (va && vb && va !== vb) return f;
  }
  return null;
}

/**
 * Conflit FORT : désaccord sur une pièce d'état civil (CIN ou CNSS) renseignée
 * des deux côtés. Un simple désaccord de matricule (séries ND-PEP-03 vs PB-104
 * entre deux imports Odoo) n'est PAS un conflit fort quand aucune CIN/CNSS ne
 * permet de prouver deux homonymes — c'est le cas « Brahim Swafa ».
 */
export function employeesStrongConflict(a: Employee, b: Employee): string | null {
  for (const f of ["cin", "cnss_number"] as const) {
    const va = norm(a[f] as string | undefined);
    const vb = norm(b[f] as string | undefined);
    if (va && vb && va !== vb) return f;
  }
  return null;
}

export interface DuplicateGroup {
  firm_id: string;
  key: string;
  label: string;
  /** Conservé proposé (le plus correct). */
  keeperId: string;
  /** Doublons fusionnables sans conflit. */
  mergeableIds: string[];
  /** Paires en conflit FORT (CIN/CNSS divergents = homonymes possibles) : jamais fusionnés seuls. */
  conflicts: { ids: string[]; field: string }[];
  /**
   * Conflits FAIBLES (ex. matricule ND-PEP-03 vs PB-104, site/poste différents, sans
   * CIN/CNSS discriminants — cas « Brahim Swafa ») : fusionnables UNIQUEMENT sur
   * confirmation manuelle explicite (« même personne »), jamais automatiquement.
   */
  softConflicts: { ids: string[]; field: string }[];
  members: Employee[];
}

function pickKeeper(members: Employee[]): Employee {
  return [...members].sort((a, b) => {
    const d = employeeScore(b) - employeeScore(a);
    if (d !== 0) return d;
    const oa = (a as Employee & { _odoo_id?: number })._odoo_id != null ? 0 : 1;
    const ob = (b as Employee & { _odoo_id?: number })._odoo_id != null ? 0 : 1;
    if (oa !== ob) return oa - ob;
    const ca = filled(a.cnss_number) ? 0 : 1;
    const cb = filled(b.cnss_number) ? 0 : 1;
    if (ca !== cb) return ca - cb;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  })[0];
}

/**
 * REPÈRE les groupes de doublons (même société, même nom normalisé).
 * Ne fusionne rien : diagnostic pur, affichable pour arbitrage.
 */
export function findDuplicateGroups(employees: Employee[]): DuplicateGroup[] {
  const byKey = new Map<string, Employee[]>();
  for (const e of employees) {
    const key = duplicateNameKey(e.first_name, e.last_name);
    if (!key) continue;
    const k = `${e.firm_id}::${key}`;
    const list = byKey.get(k) ?? [];
    list.push(e);
    byKey.set(k, list);
  }
  const groups: DuplicateGroup[] = [];
  for (const [k, members] of byKey) {
    if (members.length < 2) continue;
    const [firm_id] = k.split("::");
    const keeper = pickKeeper(members);
    const mergeableIds: string[] = [];
    const conflicts: { ids: string[]; field: string }[] = [];
    const softConflicts: { ids: string[]; field: string }[] = [];
    for (const m of members) {
      if (m.id === keeper.id) continue;
      const field = employeesConflict(keeper, m);
      if (!field) { mergeableIds.push(m.id); continue; }
      // Conflit fort (CIN/CNSS) → homonymes possibles, arbitrage hors fusion.
      // Le reste (matricule, téléphone, e-mail) → arbitrage manuel autorisé.
      if (employeesStrongConflict(keeper, m)) conflicts.push({ ids: [keeper.id, m.id], field });
      else softConflicts.push({ ids: [keeper.id, m.id], field });
    }
    groups.push({
      firm_id, key: k, label: `${keeper.first_name} ${keeper.last_name}`.trim(),
      keeperId: keeper.id, mergeableIds, conflicts, softConflicts, members,
    });
  }
  return groups.sort((a, b) => a.label.localeCompare(b.label, "fr"));
}

export interface DedupeReport {
  groups: number;
  /** Fiches supprimées (fusionnées dans le conservé). */
  merged: number;
  /** Références repointées (bulletins, congés, versements…). */
  repointed: number;
  /** Conflits laissés intacts pour arbitrage manuel. */
  conflicts: number;
  detail: { keeper: string; removed: string[] }[];
}

/** Repointe un tableau de références vers le conservé. Retourne le nb repointé. */
function repoint<T extends { employee_id?: string }>(rows: T[] | undefined, from: string, to: string): number {
  if (!rows) return 0;
  let n = 0;
  for (const r of rows) {
    if (r.employee_id === from) { r.employee_id = to; n += 1; }
  }
  return n;
}

/**
 * CONSERVE un seul (le plus correct) par groupe : complète ses vides depuis les
 * doublons, repointe toutes les références, supprime les doublons fusionnés.
 * Les conflits (homonymes possibles) sont laissés intacts. Idempotent.
 * Mute l'état fourni (comme les autres backfills du store).
 */
export function mergeDuplicateEmployees(s: AppState): DedupeReport {
  const report: DedupeReport = { groups: 0, merged: 0, repointed: 0, conflicts: 0, detail: [] };
  // Filet : doublons d'IDENTIFIANT (même id deux fois — ex. recréation « victor »
  // à chaque chargement avant correction de l'appariement). Même id = même fiche
  // logique : on garde la première occurrence, les références restent valides
  // sans repointage. Un même id porté par des fiches DIVERGENTES (société ou nom
  // différent) n'est jamais supprimé : compté en conflit pour arbitrage manuel.
  {
    const seen = new Map<string, Employee>();
    const dropped: string[] = [];
    for (const e of s.employees ?? []) {
      const first = seen.get(e.id);
      if (!first) { seen.set(e.id, e); continue; }
      if (first.firm_id === e.firm_id &&
        duplicateNameKey(first.first_name, first.last_name) === duplicateNameKey(e.first_name, e.last_name)) {
        dropped.push(e.id);
      } else {
        report.conflicts += 1;
      }
    }
    if (dropped.length) {
      const drop = new Set(dropped);
      // Garde la PREMIÈRE occurrence de chaque id (insertion stable).
      const kept = new Set<string>();
      s.employees = (s.employees ?? []).filter((e) => {
        if (!drop.has(e.id)) return true;
        if (kept.has(e.id)) return false;
        kept.add(e.id);
        return true;
      });
      report.merged += dropped.length;
      report.detail.push({ keeper: `id ${dropped[0]} (déjà présent)`, removed: dropped });
    }
  }
  const groups = findDuplicateGroups(s.employees ?? []);
  if (!groups.length) return report;
  report.groups = groups.length;
  const byId = new Map((s.employees ?? []).map((e) => [e.id, e]));
  const removed = new Set<string>();

  for (const g of groups) {
    const keeper = byId.get(g.keeperId);
    if (!keeper) continue;
    report.conflicts += g.conflicts.length;
    const done: string[] = [];
    for (const id of g.mergeableIds) {
      const dup = byId.get(id);
      if (!dup || removed.has(id)) continue;
      // Complète les VIDES du conservé depuis le doublon (jamais d'écrasement).
      const kRec = keeper as unknown as Record<string, unknown>;
      const dRec = dup as unknown as Record<string, unknown>;
      for (const f of COMPLETENESS_FIELDS) {
        if (!filled(kRec[f]) && filled(dRec[f])) kRec[f] = dRec[f];
      }
      // Lien Odoo : conserve le plus récent (un salarié recréé côté Odoo change d'id ;
      // l'ancien lien expliquerait à lui seul le doublon au prochain import).
      {
        const kOid = (keeper as Employee & { _odoo_id?: number })._odoo_id;
        const dOid = (dup as Employee & { _odoo_id?: number })._odoo_id;
        if (dOid != null && (kOid == null || dOid > kOid)) {
          (keeper as Employee & { _odoo_id?: number })._odoo_id = dOid;
        }
      }
      report.repointed += repoint(s.payslips, id, keeper.id);
      report.repointed += repoint(s.leaves, id, keeper.id);
      report.repointed += repoint(s.salaryAdvances, id, keeper.id);
      report.repointed += repoint(s.workAccidents, id, keeper.id);
      report.repointed += repoint(s.attachments, id, keeper.id);
      report.repointed += repoint(s.documentRequests, id, keeper.id);
      report.repointed += repoint(s.nonDeclarePayments, id, keeper.id);
      report.repointed += repoint(s.payslipDistributions, id, keeper.id);
      removed.add(id);
      done.push(id);
      report.merged += 1;
    }
    if (done.length) {
      report.detail.push({ keeper: `${keeper.first_name} ${keeper.last_name}`.trim(), removed: done });
    }
  }
  if (removed.size) {
    s.employees = (s.employees ?? []).filter((e) => !removed.has(e.id));
  }
  return report;
}

/**
 * Fusion MANUELLE arbitrée (bouton « Fusionner » du volet Salariés) : fusionne
 * `dupIds` dans `keeperId` après confirmation explicite que c'est la même
 * personne — y compris en cas de conflit FAIBLE (matricule, site, poste : cas
 * « Brahim Swafa » ND-PEP-03/CDD vs PB-104/CDI). REFUSE en cas de conflit FORT
 * (CIN/CNSS divergents = homonymes possibles) : retourne le champ bloquant.
 * Complète les vides du conservé, prend le lien Odoo le plus récent, repointe
 * toutes les références puis supprime les doublons. Idempotent.
 */
export function forceMergeEmployees(
  s: AppState, keeperId: string, dupIds: string[]
): { merged: number; repointed: number; blocked: string | undefined } {
  const byId = new Map((s.employees ?? []).map((e) => [e.id, e]));
  const keeper = byId.get(keeperId);
  if (!keeper) return { merged: 0, repointed: 0, blocked: "keeper_introuvable" };
  let merged = 0;
  let repointed = 0;
  const removed: string[] = [];
  for (const id of dupIds) {
    if (id === keeperId) continue;
    const dup = byId.get(id);
    if (!dup) continue;
    const strong = employeesStrongConflict(keeper, dup);
    if (strong) return { merged, repointed, blocked: strong };
    const kRec = keeper as unknown as Record<string, unknown>;
    const dRec = dup as unknown as Record<string, unknown>;
    for (const f of COMPLETENESS_FIELDS) {
      if (!filled(kRec[f]) && filled(dRec[f])) kRec[f] = dRec[f];
    }
    const kOid = (keeper as Employee & { _odoo_id?: number })._odoo_id;
    const dOid = (dup as Employee & { _odoo_id?: number })._odoo_id;
    if (dOid != null && (kOid == null || dOid > kOid)) {
      (keeper as Employee & { _odoo_id?: number })._odoo_id = dOid;
    }
    repointed += repoint(s.payslips, id, keeper.id);
    repointed += repoint(s.leaves, id, keeper.id);
    repointed += repoint(s.salaryAdvances, id, keeper.id);
    repointed += repoint(s.workAccidents, id, keeper.id);
    repointed += repoint(s.attachments, id, keeper.id);
    repointed += repoint(s.documentRequests, id, keeper.id);
    repointed += repoint(s.nonDeclarePayments, id, keeper.id);
    repointed += repoint(s.payslipDistributions, id, keeper.id);
    removed.push(id);
    merged += 1;
  }
  if (removed.length) {
    const drop = new Set(removed);
    s.employees = (s.employees ?? []).filter((e) => !drop.has(e.id));
  }
  return { merged, repointed, blocked: undefined as string | undefined };
}
