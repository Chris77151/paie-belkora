/**
 * Store applicatif — persistance locale (localStorage), API remplaçable par Supabase.
 * Fournit un état réactif via `useStore()` et des mutations typées.
 */
import { useSyncExternalStore } from "react";
import type {
  AccountingClosure,
  AppRole,
  AppState,
  AppUser,
  Attachment,
  BankAuditEvent,
  CustomRisk,
  RiskAction,
  RiskSnapshot,
  BankBaseline,
  ComplianceAlert,
  DocGenEvent,
  Employee,
  Firm,
  Leave,
  SalaryAdvance,
  LoginEvent,
  PayrollAttachment,
  Payslip,
  PayrollPeriod,
  PayslipDistribution,
  WorkAccident,
  DocumentRequest,
  DocumentRequestStatus,
} from "./types";
import { capLoginEvents } from "@/lib/login-audit";
import { capDocEvents } from "@/lib/doc-log";
import { findGhostPayslips } from "@/lib/stability-engine";
import { buildPeriodEntries } from "@/lib/payroll-period-accounting";
import { documentRequestDeadline } from "@/lib/document-requests";
import { seed, SUPER_ADMIN, MIYA_RH_LATEX_TEMPLATE } from "./seed";
import { ensureFicheEmargementSidiYahya } from "@/lib/import-fiche-sidi-yahya";
import { ensureFicheEmargementChakir } from "@/lib/import-fiche-chakir";
import { ensureFicheEmargementPepiniere } from "@/lib/import-fiche-pepiniere";
import { ensureFicheMbdQ1 } from "@/lib/import-fiche-mbd-q1-0619-sept";
import { ensureFicheCkQ1 } from "@/lib/import-fiche-ck-q1-0619-sept";
import { ensureFichePbQ1 } from "@/lib/import-fiche-pb-q1-0619-sept";
import { ensureFicheKenitra0417 } from "@/lib/import-fiche-kenitra-04-17-oct";
import { ensureDecharge0417 } from "@/lib/import-decharge-04-17-oct";
import { ensureCaisseOctobre2026 } from "@/lib/import-caisse-oct2026";
import { ensureCaisseCashplus2810 } from "@/lib/import-caisse-29oct-cashplus";
import { backfillPeriodes } from "@/lib/non-declares";
import { backfillWorkspaceEmails } from "@/lib/email-utils";
import { purgeInvalidCnss } from "@/lib/cnss-utils";
import { duplicateNameKey, employeeScore, employeesStrongConflict, forceMergeEmployees as forceMergeGroupInState, mergeDuplicateEmployees } from "@/lib/employee-dedupe";
import { isSupabaseConfigured, loadRemoteState, saveRemoteState } from "@/lib/supabase";

const KEY = "gca-paie-rh-state-v1";

/**
 * Réconcilie un état persisté avec le seed courant : backfill des champs ajoutés
 * APRÈS la 1re écriture localStorage. Sans cela, un localStorage ancien masque
 * définitivement les nouveaux défauts du seed (ex. `odoo_company_id`), et l'import
 * Odoo échoue alors même que le seed fournit l'ID. Idempotent, ne touche pas aux
 * données saisies, ignore les firmes créées à la main (id absent du seed).
 */
/**
 * Identifiants des salariés de DÉMONSTRATION des versions antérieures. Le seed courant ne
 * charge plus aucun salarié fictif (cf. seed.ts), mais un localStorage écrit par une ancienne
 * version les conserve. On les purge ici, ainsi que leurs données rattachées (bulletins,
 * congés, accidents) devenues orphelines. Les salariés réels (id généré par `uid()`, ex.
 * `id_xxx`) ne matchent jamais ces clés et sont donc préservés.
 */
const DEMO_EMPLOYEE_IDS = new Set(["emp_1", "emp_2", "emp_3", "emp_4", "emp_5", "emp_6", "emp_7"]);

/** Exporté pour test : le chargement (frais comme existant) passe toujours par ici. */
export function migrate(s: AppState): AppState {
  const byId = new Map(seed().firms.map((f) => [f.id, f]));

  // Purge des salariés de démonstration persistés (versions antérieures).
  if (Array.isArray(s.employees) && s.employees.some((e) => DEMO_EMPLOYEE_IDS.has(e.id))) {
    s.employees = s.employees.filter((e) => !DEMO_EMPLOYEE_IDS.has(e.id));
    const liveIds = new Set(s.employees.map((e) => e.id));
    s.payslips = (s.payslips ?? []).filter((p) => liveIds.has(p.employee_id));
    s.leaves = (s.leaves ?? []).filter((l) => liveIds.has(l.employee_id));
    s.workAccidents = (s.workAccidents ?? []).filter((a) => liveIds.has(a.employee_id));
  }

  // Champs légaux ajoutés après coup : on ne comble QUE les valeurs absentes (jamais d'écrasement d'une saisie).
  const LEGAL_BACKFILL: (keyof Firm)[] = [
    "legal_form", "share_capital", "rc_city", "patente", "phone", "email", "brand_color",
    "logo_path",
  ];
  for (const f of s.firms) {
    const seeded = byId.get(f.id);
    if (!seeded) continue;
    if (f.odoo_company_id == null && seeded.odoo_company_id != null) {
      f.odoo_company_id = seeded.odoo_company_id;
    }
    for (const k of LEGAL_BACKFILL) {
      const cur = f[k];
      if ((cur == null || cur === "") && seeded[k] != null) {
        (f[k] as Firm[keyof Firm]) = seeded[k];
      }
    }
  }
  // Applique le template LaTeX « Document RH » à Miya Belkora Design s'il n'en a JAMAIS eu
  // (garde `=== undefined` : un champ vidé volontairement par l'utilisateur n'est PAS réécrasé).
  for (const f of s.firms) {
    if (f.rh_template_latex === undefined && /miya\s+belkora/i.test(f.name)) {
      f.rh_template_latex = MIYA_RH_LATEX_TEMPLATE;
    }
  }
  // Backfill des champs ajoutés après la 1re écriture localStorage.
  if (!Array.isArray(s.payslipDistributions)) s.payslipDistributions = [];
  if (s.currentRole == null) s.currentRole = "firm_admin";
  if (s.bankAudit == null) s.bankAudit = [];
  if (s.bankBaseline == null) s.bankBaseline = [];
  if (!Array.isArray(s.loginEvents)) s.loginEvents = [];
  if (!Array.isArray(s.docGenerations)) s.docGenerations = [];
  if (!Array.isArray(s.workAccidents)) s.workAccidents = [];
  if (!Array.isArray(s.documentRequests)) s.documentRequests = [];
  if (!Array.isArray(s.attachments)) s.attachments = [];
  if (!Array.isArray(s.customRisks)) s.customRisks = [];
  if (!Array.isArray(s.riskActions)) s.riskActions = [];
  if (!Array.isArray(s.riskSnapshots)) s.riskSnapshots = [];
  if (!Array.isArray(s.accountingClosures)) s.accountingClosures = [];
  if (!Array.isArray(s.salaryAdvances)) s.salaryAdvances = [];
  if (!Array.isArray(s.extraYears)) s.extraYears = [];
  if (!Array.isArray(s.nonDeclarePayments)) s.nonDeclarePayments = [];
  if (!Array.isArray(s.payrollAttachments)) s.payrollAttachments = [];
  if (!Array.isArray(s.cashMovements)) s.cashMovements = [];
  // Fiche d'émargement Sidi Yahya 20/09–03/10/2026 : import idempotent des 33
  // versements de septembre (rejoué sans doublon, ignore les déjà immatriculés).
  ensureFicheEmargementSidiYahya(s);
  // Fiche d'émargement CHAKIR 20/09–03/10/2026 : 17 versements de septembre
  // (entité créée depuis la fiche si absente, lignes non salariales exclues).
  ensureFicheEmargementChakir(s);
  // Fiche d'émargement Pépinière 20/09–03/10/2026 : consolidation de caisse des
  // 17 CHAKIR + 33 MIYA (mêmes lignes) — 0 versement ajouté, 50 doublons
  // ignorés (skill emargement-realite). Ignorée si l'entité est absente.
  ensureFicheEmargementPepiniere(s);
  // Fiches d'émargement Q1 septembre 06–19/09/2026 (Kénitra) : MBD 34 versements,
  // CHAKIR 3, Pépinière 6 — rattachées en 09/2026 Q1 (référentiel QUINZAINES_REELLES).
  // Idempotents : rejoués sans doublon, ignorent les déjà immatriculés CNSS.
  ensureFicheMbdQ1(s);
  ensureFicheCkQ1(s);
  ensureFichePbQ1(s);
  // Fiche de pointage Kenitra 04/10–17/10/2026 : 108 versements d'octobre
  // (69 actifs + 39 payés/démissionnés soldés, non-salarial exclu).
  ensureFicheKenitra0417(s);
  // Décharge de remise d'espèces 04–17/10/2026 v2 : le REMIS prime sur le DÛ —
  // corrige les versements Kenitra vers les montants remis (traçabilité
  // pointage → décharge en note), non salarial au journal de caisse.
  // Idempotent : marqueur en note, saisie manuelle postérieure préservée.
  ensureDecharge0417(s);
  // Quinzaines toujours précisées : rattache les versements importés à leur
  // quinzaine du mois 10 (Q1 + libellé exact de la fiche), idempotent.
  backfillPeriodes(s);
  // Dossier de caisse octobre 2026 (vagues Youssef 21-22/10 + lot Wafacash
  // 23/10, Q2) : 14 versements détaillés rattachés aux fiches existantes
  // (Miya/Chakir/Pépinière), 3 sorties licenciement du 23/10, journal des
  // mouvements de fonds (montants inconnus = [À COMPLÉTER], jamais 0).
  // Idempotent : rejoué sans doublon, ignore les déjà immatriculés CNSS.
  ensureCaisseOctobre2026(s);
  // Lot Cash Plus du 28/10/2026 (messages Nihad 29/10 + 2 reçus) : salaire
  // Mostafa Baddi 2 800 (Q2 octobre, CHAKIR) + complément Bouchaib 1 700 via
  // Youssef (Sidi Yahya) + 4 mouvements (2 transferts + 2 frais 47, charges).
  // Idempotent : rejoué sans doublon, ignore les déjà immatriculés CNSS.
  ensureCaisseCashplus2810(s);
  // N° CNSS non conformes déjà saisis : repérés et SUPPRIMÉS (salarié ≠ 9 chiffres,
  // affiliation ≠ 7 chiffres) — un faux numéro, pire qu'une absence, faisait passer
  // des non-immatriculés pour déclarés. Idempotent. Exécuté AVANT le remplissage
  // des e-mails pour qu'une fiche assainie puisse recevoir sa référence.
  purgeInvalidCnss(s);
  // E-mails professionnels : renseigne les fiches SANS e-mail depuis la capture
  // Workspace du 06/10/2026 (15 comptes `pepinierebelkora.com` vérifiés),
  // sans jamais écraser un e-mail déjà saisi (Odoo ou manuel). Idempotent.
  backfillWorkspaceEmails(s.employees ?? []);
  // Doublons d'import Odoo : même société + même nom, sans conflit d'identité →
  // fusionnés en un seul (le plus correct : score, lien Odoo, CNSS), références
  // repointées. Les homonymes distingués (CIN/matricule divergents) sont laissés
  // intacts. Idempotent.
  mergeDuplicateEmployees(s);
  // Comptes utilisateurs : garantir la présence ET les credentials du super utilisateur.
  // Le compte racine est « indestructible » (cf. seed.ts) : par conception anti-lockout,
  // ses identifiants documentés font autorité. On réaffirme donc depuis le seed son
  // username ET son password_hash — sinon un localStorage issu d'une version antérieure
  // fige un ancien hash et provoque « Mot de passe incorrect » malgré le bon mot de passe.
  // Les comptes secondaires (non is_super) ne sont jamais touchés.
  if (!Array.isArray(s.users)) s.users = [];
  const superUser = s.users.find((u) => u.is_super || u.id === SUPER_ADMIN.id);
  if (!superUser) {
    s.users.unshift(structuredClone(SUPER_ADMIN));
  } else {
    superUser.username = SUPER_ADMIN.username;
    superUser.password_hash = SUPER_ADMIN.password_hash;
    superUser.is_super = true;
    superUser.is_active = true;
    superUser.role = "super_admin";
  }
  return s;
}

function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return migrate(JSON.parse(raw) as AppState);
  } catch {
    /* ignore */
  }
  // Installation fraîche : le seed passe AUSSI par migrate, sinon les imports
  // idempotents (fiches d'émargement) et les backfills n'y seraient jamais appliqués.
  return migrate(seed());
}

let state: AppState = load();
const listeners = new Set<() => void>();

function persistLocal() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* ignore (quota / mode privé) */
  }
}

function persist() {
  persistLocal();
  listeners.forEach((l) => l());
  scheduleRemoteSave();
}

/* ---- Synchronisation cloud (Supabase) — permanente et partagée, offline-first ---- */
export type SyncStatus = "off" | "syncing" | "saved" | "error";
let syncStatus: SyncStatus = isSupabaseConfigured() ? "syncing" : "off";
let syncError = "";
const syncListeners = new Set<() => void>();

function setSync(st: SyncStatus, err = "") {
  syncStatus = st;
  syncError = err;
  syncListeners.forEach((l) => l());
}
export function subscribeSync(cb: () => void): () => void {
  syncListeners.add(cb);
  return () => {
    syncListeners.delete(cb);
  };
}
export const getSyncStatus = () => syncStatus;
export const getSyncError = () => syncError;

/* ---- État « hydraté » : la 1re lecture du cloud est-elle terminée ? ----
 * Avant l'hydratation, l'état ne contient que le cache local / le seed. Un compte créé sur un
 * autre poste n'y figure donc pas encore : il faut ATTENDRE l'hydratation avant d'autoriser la
 * connexion, sinon l'utilisateur nouvellement ajouté paraît « absent / non enregistré en ligne ».
 * Si Supabase n'est pas configuré, il n'y a rien à attendre → hydraté d'emblée. */
let hydrated = !isSupabaseConfigured();
const hydrationListeners = new Set<() => void>();
function markHydrated() {
  if (hydrated) return;
  hydrated = true;
  hydrationListeners.forEach((l) => l());
}
export function isHydrated(): boolean {
  return hydrated;
}
export function useHydrated(): boolean {
  return useSyncExternalStore(
    (cb) => { hydrationListeners.add(cb); return () => hydrationListeners.delete(cb); },
    isHydrated,
    isHydrated,
  );
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSave = false;

/** Envoie effectivement l'état courant à Supabase (annule le timer en attente). */
async function doRemoteSave() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  pendingSave = false;
  const res = await saveRemoteState(state);
  setSync(res.ok ? "saved" : "error", res.error);
}

/** Pousse l'état vers Supabase, débouncé (évite un appel par frappe). No-op si non configuré. */
function scheduleRemoteSave() {
  if (!isSupabaseConfigured()) return;
  if (saveTimer) clearTimeout(saveTimer);
  setSync("syncing");
  pendingSave = true;
  saveTimer = setTimeout(() => { void doRemoteSave(); }, 800);
}

/**
 * Force la sauvegarde cloud IMMÉDIATE si une écriture est en attente. Appelé quand l'onglet
 * se ferme ou passe en arrière-plan : sans cela, une modification faite juste avant un
 * rechargement resterait dans le navigateur (débounce non écoulé) et paraîtrait « non
 * enregistrée en ligne ». Idempotent et sans effet si rien n'est en attente.
 */
export function flushRemoteSave(): void {
  if (pendingSave && isSupabaseConfigured()) void doRemoteSave();
}

// Filet de sécurité : pousse les modifications en attente avant que la page ne disparaisse.
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", flushRemoteSave);
  window.addEventListener("pagehide", flushRemoteSave);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushRemoteSave();
  });
}

/**
 * Hydrate l'état depuis Supabase au démarrage (ou après configuration). Le cloud est la source
 * de vérité partagée : si une ligne distante existe, elle est adoptée ; sinon l'état local
 * courant est poussé comme graine initiale. Ne casse jamais l'app en cas d'échec.
 */
export async function hydrateFromRemote(): Promise<void> {
  if (!isSupabaseConfigured()) {
    setSync("off");
    markHydrated();
    return;
  }
  setSync("syncing");
  try {
    const remote = await loadRemoteState();
    if (remote) {
      state = migrate(remote.data);
      persistLocal(); // cache local du snapshot distant
      listeners.forEach((l) => l());
      setSync("saved");
    } else {
      const res = await saveRemoteState(state); // première initialisation du cloud
      setSync(res.ok ? "saved" : "error", res.error);
    }
  } finally {
    // Hydratation TERMINÉE (succès OU échec) : on débloque l'app. En cas d'échec réseau, on
    // retombe sur le cache local plutôt que de bloquer indéfiniment la connexion.
    markHydrated();
  }
}

/**
 * Rôle du compte connecté — lu directement depuis sessionStorage + l'état, SANS importer
 * auth.ts (qui importe déjà ce module : on évite un cycle d'import). La clé de session est
 * la même que celle définie dans auth.ts (`gca-paie-session-user`).
 */
function sessionRole(): AppRole | null {
  try {
    const id = sessionStorage.getItem("gca-paie-session-user");
    if (!id) return null;
    return state.users?.find((u) => u.id === id && u.is_active)?.role ?? null;
  } catch {
    return null;
  }
}

/** Identifiant (username) du compte connecté — lu sans importer auth.ts (évite un cycle). */
function sessionUsername(): string | undefined {
  try {
    const id = sessionStorage.getItem("gca-paie-session-user");
    if (!id) return undefined;
    return state.users?.find((u) => u.id === id && u.is_active)?.username;
  } catch {
    return undefined;
  }
}

/** Un compte « lecture seule » ne peut effectuer AUCUNE écriture de données (garde app-wide). */
export function canWriteData(): boolean {
  return sessionRole() !== "lecture_seule";
}

/**
 * Le compte connecté est-il ADMINISTRATEUR (super administrateur ou administrateur société) ?
 *
 * Sert aux actions destructrices de TRAÇABILITÉ — vider un journal. Le rôle est lu depuis le
 * compte authentifié, jamais depuis une valeur modifiable dans l'interface.
 */
export function canAdminister(): boolean {
  const r = sessionRole();
  return r === "super_admin" || r === "firm_admin";
}

/** Le compte connecté est-il SUPER administrateur ? (journal des accès, zones sensibles) */
export function isSuperAdmin(): boolean {
  return sessionRole() === "super_admin";
}

/**
 * Applique une mutation à l'état.
 * @param opts.view  Mutation de simple ÉTAT DE VUE (ex. société active) : autorisée même en
 *                   lecture seule. Par défaut une mutation est une écriture de DONNÉES et se
 *                   trouve neutralisée pour le rôle « lecture_seule » (défense en profondeur,
 *                   en complément de la désactivation des boutons côté UI).
 * @param opts.admin  Mutation réservée aux ADMINISTRATEURS (super admin ou admin société).
 *                    Réservé aux actions destructrices de traçabilité : vider un journal efface
 *                    la preuve d'actes passés, un opérateur ne doit pas pouvoir le faire.
 * @param opts.superAdmin  Mutation réservée au SUPER administrateur seul.
 */
function set(mutator: (s: AppState) => void, opts?: { view?: boolean; admin?: boolean; superAdmin?: boolean }) {
  if (!opts?.view && !canWriteData()) return; // lecture seule : écriture de données ignorée
  if (opts?.superAdmin && !isSuperAdmin()) return; // garde de dernier ressort, côté données
  if (opts?.admin && !canAdminister()) return;
  const next: AppState = structuredClone(state);
  mutator(next);
  state = next;
  persist();
}

/* ---- abonnement React ---- */
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
export function useStore(): AppState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

/* ---- identifiants ---- */
let counter = 0;
export function uid(prefix = "id"): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}_${counter}`;
}

/* ---- sélecteurs ---- */
export const getState = () => state;
export const currentFirm = (s: AppState): Firm =>
  s.firms.find((f) => f.id === s.currentFirmId) ?? s.firms[0];
export const employeesOfFirm = (s: AppState, firmId: string) =>
  s.employees.filter((e) => e.firm_id === firmId);
export const periodsOfFirm = (s: AppState, firmId: string) =>
  s.periods.filter((p) => p.firm_id === firmId);
export const payslipsOfPeriod = (s: AppState, periodId: string) =>
  s.payslips.filter((p) => p.period_id === periodId);

/* ---- mutations ---- */
export const actions = {
  setCurrentFirm(id: string) {
    set((s) => {
      s.currentFirmId = id;
    }, { view: true }); // navigation entre sociétés : autorisée en lecture seule
  },
  upsertFirm(firm: Firm) {
    set((s) => {
      const i = s.firms.findIndex((f) => f.id === firm.id);
      if (i >= 0) s.firms[i] = firm;
      else s.firms.push(firm);
    });
  },
  /** Ajoute une année aux sélecteurs (Paie, Livre de paie, Écritures, Déclarations, Audit). */
  addSelectableYear(year: number) {
    set((s) => {
      if (!Number.isFinite(year)) return;
      const y = Math.round(year);
      if (y < 1900 || y > 2200) return; // garde-fou : plage plausible
      s.extraYears = s.extraYears ?? [];
      if (!s.extraYears.includes(y)) s.extraYears.push(y);
    });
  },
  /** Retire une année ajoutée manuellement (n'affecte pas la plage standard). */
  removeSelectableYear(year: number) {
    set((s) => {
      s.extraYears = (s.extraYears ?? []).filter((y) => y !== year);
    });
  },
  upsertEmployee(emp: Employee) {
    set((s) => {
      const i = s.employees.findIndex((e) => e.id === emp.id);
      if (i >= 0) s.employees[i] = emp;
      else s.employees.push(emp);
    });
  },
  removeEmployee(id: string) {
    set((s) => {
      s.employees = s.employees.filter((e) => e.id !== id);
      // Les pièces du dossier n'ont plus de titulaire : on ne laisse pas de métadonnée orpheline.
      s.attachments = (s.attachments ?? []).filter((a) => a.employee_id !== id);
      s.nonDeclarePayments = (s.nonDeclarePayments ?? []).filter((p) => p.employee_id !== id);
    });
  },
  /**
   * Assainissement des doublons Odoo (double/triple) : fusionne les groupes SANS
   * conflit (même société + même nom, aucune identité divergente), repointe les
   * références. Les conflits (CIN/CNSS divergents) et conflits faibles (matricule
   * seul, cas « Brahim Swafa ») restent pour arbitrage manuel. Idempotent.
   */
  dedupeNow() {
    let report = { groups: 0, merged: 0, repointed: 0, conflicts: 0, detail: [] as { keeper: string; removed: string[] }[] };
    set((s) => {
      report = mergeDuplicateEmployees(s);
    });
    return report;
  },
  /**
   * Fusion manuelle arbitrée d'un groupe (conflit faible : matricule/site/poste
   * différents sans CIN/CNSS — « même personne » confirmé). Refuse les conflits
   * forts (CIN/CNSS divergents).
   */
  forceMergeGroup(keeperId: string, dupIds: string[]) {
    let out: { merged: number; repointed: number; blocked: string | undefined } = { merged: 0, repointed: 0, blocked: undefined };
    set((s) => {
      out = forceMergeGroupInState(s, keeperId, dupIds);
    });
    return out;
  },
  upsertNonDeclarePayment(p: import("@/lib/non-declares").NonDeclarePayment) {
    set((s) => {
      s.nonDeclarePayments = s.nonDeclarePayments ?? [];
      const i = s.nonDeclarePayments.findIndex((x) => x.id === p.id);
      if (i >= 0) s.nonDeclarePayments[i] = p;
      else s.nonDeclarePayments.push(p);
    });
  },
  removeNonDeclarePayment(id: string) {
    set((s) => {
      s.nonDeclarePayments = (s.nonDeclarePayments ?? []).filter((p) => p.id !== id);
    });
  },
  /** Enregistre (ou remplace à id égal) un mouvement de caisse du dossier « Bilan de caisse ». */
  upsertCashMovement(m: import("@/data/types").CashMovement) {
    set((s) => {
      s.cashMovements = s.cashMovements ?? [];
      const i = s.cashMovements.findIndex((x) => x.id === m.id);
      if (i >= 0) s.cashMovements[i] = m;
      else s.cashMovements.push(m);
    });
  },
  removeCashMovement(id: string) {
    set((s) => {
      s.cashMovements = (s.cashMovements ?? []).filter((m) => m.id !== id);
    });
  },
  /* ---- Pièces justificatives de paie (fiches signées, mises à disposition, livre manuel) ---- */
  /**
   * Enregistre la fiche d'une pièce de paie déposée (id, horodatage et auteur
   * estampillés ici, comme pour les pièces salarié). Renvoie l'id, clé du binaire.
   */
  addPayrollAttachment(input: Omit<PayrollAttachment, "id" | "uploaded_at" | "uploaded_by">): string {
    const att: PayrollAttachment = {
      ...input,
      id: uid("patt"),
      uploaded_at: new Date().toISOString(),
      uploaded_by: sessionUsername(),
    };
    set((s) => {
      s.payrollAttachments = [...(s.payrollAttachments ?? []), att];
    });
    return att.id;
  },
  /** Retire la fiche d'une pièce de paie. Le binaire est supprimé par l'appelant. */
  removePayrollAttachment(id: string) {
    set((s) => {
      s.payrollAttachments = (s.payrollAttachments ?? []).filter((a) => a.id !== id);
    });
  },
  ensurePeriod(firmId: string, year: number, month: number): PayrollPeriod {
    let found = state.periods.find(
      (p) => p.firm_id === firmId && p.year === year && p.month === month,
    );
    if (!found) {
      const period: PayrollPeriod = { id: uid("per"), firm_id: firmId, year, month, status: "draft" };
      set((s) => {
        s.periods.push(period);
      });
      found = period;
    }
    return found;
  },
  setPeriodStatus(periodId: string, status: PayrollPeriod["status"]) {
    set((s) => {
      const p = s.periods.find((x) => x.id === periodId);
      if (p) p.status = status;
    });
  },
  upsertPayslip(slip: Payslip) {
    set((s) => {
      const i = s.payslips.findIndex(
        (p) => p.period_id === slip.period_id && p.employee_id === slip.employee_id,
      );
      if (i >= 0) s.payslips[i] = slip;
      else s.payslips.push(slip);
    });
  },
  bulkUpsertPayslips(slips: Payslip[]) {
    set((s) => {
      for (const slip of slips) {
        const i = s.payslips.findIndex(
          (p) => p.period_id === slip.period_id && p.employee_id === slip.employee_id,
        );
        if (i >= 0) s.payslips[i] = slip;
        else s.payslips.push(slip);
      }
    });
  },
  setOdooConfig(cfg: AppState["odoo"]) {
    set((s) => {
      s.odoo = cfg;
    });
  },
  /** Mémorise l'id hr.employee renvoyé par Odoo après une création (sync app -> Odoo),
   *  pour que les synchronisations suivantes apparient par clé forte et n'insèrent pas de doublon. */
  attachOdooIds(pairs: { employee_id: string; odoo_id: number }[]) {
    if (!pairs.length) return;
    const byEmp = new Map(pairs.map((p) => [p.employee_id, p.odoo_id]));
    set((s) => {
      for (const e of s.employees) {
        const oid = byEmp.get(e.id);
        if (oid != null) (e as Employee & { _odoo_id?: number })._odoo_id = oid;
      }
    });
  },
  /**
   * Fusionne des salariés importés. Appariement par priorité : lien Odoo (_odoo_id), puis matricule,
   * puis CIN, puis nom normalisé UNIQUE dans la société (anti-doublon : une fiche manuelle sans
   * matricule/CIN retrouvée par son seul nom — jamais en cas d'homonymes, l'unicité l'exclut).
   * `updateFields` (import « à la carte ») restreint la mise à jour d'un salarié EXISTANT
   * aux SEULS champs choisis, et NON DESTRUCTIVE (une valeur Odoo vide n'écrase jamais l'app). Sans
   * `updateFields`, comportement historique (tous les champs importés). Un nouveau salarié est ajouté
   * en entier dans les deux cas.
   */
  mergeEmployees(list: Employee[], updateFields?: (keyof Employee)[]): { added: number; updated: number } {
    let added = 0;
    let updated = 0;
    set((s) => {
      for (const emp of list) {
        const oid = (emp as Employee & { _odoo_id?: number })._odoo_id;
        let i = s.employees.findIndex(
          (e) =>
            e.firm_id === emp.firm_id &&
            ((oid != null && (e as Employee & { _odoo_id?: number })._odoo_id === oid) ||
              (emp.matricule && e.matricule === emp.matricule) ||
              (emp.cin && e.cin === emp.cin)),
        );
        if (i < 0) {
          // Filet anti-doublon (cas « Brahim Swafa ») : l'import Odoo recrée le
          // salarié sous un nouveau matricule / nouvel id sans CIN/CNSS. Sans ce
          // filet, chaque réexport créait une fiche de plus (double, triple…).
          // Règle : même société + même nom normalisé + AUCUN conflit FORT
          // (CIN/CNSS divergents = homonymes, jamais fusionnés) → on rattache au
          // meilleur candidat (score de complétude) au lieu de créer. Un conflit
          // fort, ou plusieurs candidats tous en conflit fort, = création (jamais
          // de fusion aveugle d'homonymes).
          const key = duplicateNameKey(emp.first_name, emp.last_name);
          if (key) {
            const same = s.employees.filter(
              (e) => e.firm_id === emp.firm_id && duplicateNameKey(e.first_name, e.last_name) === key,
            );
            const safe = same.filter((e) => !employeesStrongConflict(e, emp));
            if (safe.length === 1) {
              i = s.employees.indexOf(safe[0]);
            } else if (safe.length > 1) {
              // Plusieurs fiches sans conflit fort (double/triple existant) : on
              // rattache à la plus correcte au lieu d'empirer (créer la N+1).
              const best = [...safe].sort((a, b) => employeeScore(b) - employeeScore(a))[0];
              i = s.employees.indexOf(best);
            }
          }
        }
        if (i >= 0) {
          const existing = s.employees[i];
          if (updateFields && updateFields.length) {
            // Mise à jour SÉLECTIVE et non destructive : uniquement les champs cochés et non vides.
            const patch: Partial<Employee> = {};
            for (const f of updateFields) {
              const v = emp[f];
              if (v !== undefined && v !== null && v !== "") (patch as Record<string, unknown>)[f] = v;
            }
            if (oid != null) (patch as Employee & { _odoo_id?: number })._odoo_id = oid; // mémoriser le lien Odoo
            s.employees[i] = { ...existing, ...patch, id: existing.id };
          } else {
            s.employees[i] = { ...existing, ...emp, id: existing.id };
          }
          updated += 1;
        } else {
          s.employees.push(emp);
          added += 1;
        }
      }
    });
    return { added, updated };
  },
  removeFirm(id: string) {
    set((s) => {
      if (s.firms.length <= 1) return; // garder au moins une société
      s.firms = s.firms.filter((f) => f.id !== id);
      s.employees = s.employees.filter((e) => e.firm_id !== id);
      s.nonDeclarePayments = (s.nonDeclarePayments ?? []).filter((p) => p.firm_id !== id);
      s.payrollAttachments = (s.payrollAttachments ?? []).filter((a) => a.firm_id !== id);
      if (s.currentFirmId === id) s.currentFirmId = s.firms[0].id;
    });
  },
  /* ---- Utilisateurs (authentification locale) ---- */
  addUser(user: AppUser) {
    set((s) => {
      s.users = s.users ?? [];
      s.users.push(user);
    });
  },
  updateUser(user: AppUser) {
    set((s) => {
      const list = s.users ?? [];
      const i = list.findIndex((u) => u.id === user.id);
      if (i < 0) return;
      // Le super utilisateur ne peut être ni désactivé ni rétrogradé (anti-lockout).
      list[i] = list[i].is_super ? { ...user, is_super: true, is_active: true, role: "super_admin" } : user;
      s.users = list;
    });
  },
  removeUser(id: string) {
    set((s) => {
      s.users = (s.users ?? []).filter((u) => u.id !== id || u.is_super); // jamais le super
    });
  },
  /* ---- Sécurité / audit RIB ---- */
  setCurrentRole(role: AppRole) {
    set((s) => {
      s.currentRole = role;
    }, { view: true }); // simple miroir du rôle de session (non sécuritaire) : toujours permis
  },
  /** Remplace le rapport d'audit d'une société (les autres sociétés sont conservées). */
  setBankAudit(firmId: string, events: BankAuditEvent[]) {
    set((s) => {
      const others = (s.bankAudit ?? []).filter((e) => e.firm_id !== firmId);
      s.bankAudit = [...others, ...events];
    });
  },
  /** Établit/rafraîchit la base de référence des RIB validés d'une société. */
  setBankBaseline(firmId: string, baseline: BankBaseline[]) {
    set((s) => {
      const others = (s.bankBaseline ?? []).filter((b) => b.firm_id !== firmId);
      s.bankBaseline = [...others, ...baseline];
    });
  },
  /* ---- Journal des connexions (audit d'accès) ---- */
  /**
   * Consigne une tentative de connexion (réussie ou échouée). `view: true` : une connexion
   * doit être tracée même pour un compte « lecture seule », et un échec survient AVANT toute
   * session (aucun rôle établi). Le journal est borné aux plus récentes.
   */
  recordLoginEvent(evt: LoginEvent) {
    set((s) => {
      s.loginEvents = capLoginEvents([...(s.loginEvents ?? []), evt]);
    }, { view: true });
  },
  /**
   * Purge le journal des connexions — RÉSERVÉE AU SUPER ADMINISTRATEUR.
   *
   * C'est le journal qu'un intrus chercherait à effacer en premier : la garde vit donc dans le
   * store, pas seulement dans l'interface. Un bouton masqué se contourne par un appel direct ;
   * cette condition, non.
   */
  clearLoginEvents() {
    set((s) => {
      s.loginEvents = [];
    }, { superAdmin: true });
  },
  /* ---- Journal des documents générés (traçabilité + KPI) ---- */
  /**
   * Consigne un document réellement produit. L'id, l'horodatage et l'auteur (compte connecté)
   * sont estampillés ici. `view: true` : exporter un document est permis même en lecture
   * seule, la trace doit donc l'être aussi. Journal borné aux plus récents.
   */
  recordDocGeneration(input: Omit<DocGenEvent, "id" | "at" | "by">): string {
    const evt: DocGenEvent = { ...input, id: uid("doc"), at: new Date().toISOString(), by: sessionUsername() };
    set((s) => {
      s.docGenerations = capDocEvents([...(s.docGenerations ?? []), evt]);
    }, { view: true });
    return evt.id; // permet à l'appelant de rattacher ensuite le PDF archivé
  },
  /**
   * Rattache le PDF archivé à une trace du journal. `view: true` pour la même raison que
   * `recordDocGeneration` : produire un document — donc l'archiver — reste permis en lecture seule.
   */
  setDocArchive(eventId: string, archive: DocGenEvent["archive"]) {
    set((s) => {
      const e = (s.docGenerations ?? []).find((x) => x.id === eventId);
      if (e) e.archive = archive;
    }, { view: true });
  },
  /**
   * Purge le journal des documents générés — RÉSERVÉE AUX ADMINISTRATEURS.
   *
   * Le journal fait la preuve de ce qui a été remis à un salarié : un avertissement, un solde de
   * tout compte, un bulletin. L'effacer détruit cette preuve, ce n'est pas un geste d'exploitation
   * courante. Les PDF archivés sont supprimés par l'appelant, avant la purge.
   */
  clearDocGenerations() {
    set((s) => {
      s.docGenerations = [];
    }, { admin: true });
  },
  /* ---- Distribution des bulletins par e-mail (preuve d'envoi + AR) ---- */
  /**
   * Consigne l'envoi d'un bulletin PDF à un salarié. L'horodatage et l'auteur sont
   * estampillés ici (comme `recordDocGeneration`). Idempotent par période+salarié :
   * un ré-envoi met à jour la trace existante (nouvelle empreinte, nouveau statut).
   */
  recordDistribution(input: Omit<PayslipDistribution, "id" | "sent_at" | "sent_by" | "status"> & { status?: PayslipDistribution["status"] }): string {
    const existing = state.payslipDistributions?.find(
      (d) => d.period_id === input.period_id && d.employee_id === input.employee_id,
    );
    const now = new Date().toISOString();
    const by = sessionUsername();
    if (existing) {
      const id = existing.id;
      set((s) => {
        const d = (s.payslipDistributions ?? []).find((x) => x.id === id);
        if (d) {
          d.recipient_email = input.recipient_email;
          d.recipient_name = input.recipient_name;
          d.bulletin_filename = input.bulletin_filename;
          d.bulletin_sha256 = input.bulletin_sha256;
          d.sent_at = now;
          d.sent_by = by;
          d.status = input.status ?? "envoye";
          d.acknowledged_at = undefined;
          d.acknowledged_by = undefined;
        }
      });
      return id;
    }
    const evt: PayslipDistribution = {
      ...input, id: uid("dist"), sent_at: now, sent_by: by, status: input.status ?? "envoye",
    };
    set((s) => {
      s.payslipDistributions = [...(s.payslipDistributions ?? []), evt].slice(-2000);
    });
    return evt.id;
  },
  /**
   * Confirme l'accusé de réception d'une distribution (à la réception de la réponse
   * du salarié). Écriture normale : réservée aux rôles habilités (pas de lecture seule).
   */
  acknowledgeDistribution(id: string, note?: string) {
    set((s) => {
      const d = (s.payslipDistributions ?? []).find((x) => x.id === id);
      if (d) {
        d.status = "accuse";
        d.acknowledged_at = new Date().toISOString();
        d.acknowledged_by = sessionUsername();
        if (note !== undefined) d.ack_note = note;
      }
    });
  },
  /** Repasse une distribution en « relance » (AR non reçu, nouvel envoi à prévoir). */
  relanceDistribution(id: string, note?: string) {
    set((s) => {
      const d = (s.payslipDistributions ?? []).find((x) => x.id === id);
      if (d) {
        d.status = "relance";
        if (note !== undefined) d.ack_note = note;
      }
    });
  },
  /* ---- Pièces justificatives (métadonnées ; binaire en IndexedDB) ---- */
  /**
   * Enregistre la métadonnée d'une pièce déposée. L'id, l'horodatage et l'auteur sont estampillés
   * ici — la valeur probante d'un scan tient à ces trois éléments autant qu'à son contenu.
   * Renvoie l'id, qui sert AUSSI de clé du binaire dans IndexedDB.
   */
  addAttachment(input: Omit<Attachment, "id" | "uploaded_at" | "uploaded_by">): string {
    const att: Attachment = {
      ...input,
      id: uid("att"),
      uploaded_at: new Date().toISOString(),
      uploaded_by: sessionUsername(),
    };
    set((s) => {
      s.attachments = [...(s.attachments ?? []), att];
    });
    return att.id;
  },
  /**
   * Mémorise l'identifiant `ir.attachment` des pièces poussées vers Odoo. Sans cela, l'app ne
   * saurait pas qu'une pièce est déjà partie et ne pourrait pas y renvoyer.
   */
  attachOdooAttachmentIds(pairs: { attachment_id: string; odoo_attachment_id: number }[]) {
    if (!pairs.length) return;
    const byId = new Map(pairs.map((x) => [x.attachment_id, x.odoo_attachment_id]));
    set((s) => {
      for (const a of s.attachments ?? []) {
        const odooId = byId.get(a.id);
        if (odooId != null) a._odoo_attachment_id = odooId;
      }
    });
  },
  /* ---- Cartographie des risques : saisie manuelle, plan d'action, instantanés ---- */
  /** Crée ou met à jour un risque saisi à la main. */
  upsertCustomRisk(r: CustomRisk) {
    set((s) => {
      s.customRisks = s.customRisks ?? [];
      const i = s.customRisks.findIndex((x) => x.id === r.id);
      if (i >= 0) s.customRisks[i] = r;
      else s.customRisks.push(r);
    });
  },
  removeCustomRisk(id: string) {
    set((s) => {
      s.customRisks = (s.customRisks ?? []).filter((x) => x.id !== id);
      // Le plan de traitement d'un risque supprimé n'a plus d'objet.
      const ref = (s.customRisks ?? []).find((x) => x.id === id)?.ref;
      if (ref) s.riskActions = (s.riskActions ?? []).filter((a) => a.risk_ref !== ref);
    });
  },
  /** Crée ou met à jour une action du plan de traitement. */
  upsertRiskAction(a: RiskAction) {
    set((s) => {
      s.riskActions = s.riskActions ?? [];
      const i = s.riskActions.findIndex((x) => x.id === a.id);
      if (i >= 0) s.riskActions[i] = { ...a, updated_at: new Date().toISOString() };
      else s.riskActions.push(a);
    });
  },
  removeRiskAction(id: string) {
    set((s) => {
      s.riskActions = (s.riskActions ?? []).filter((x) => x.id !== id);
    });
  },
  /**
   * Fige un instantané de l'exposition. C'est la série de ces points qui rend l'amélioration
   * visible : un score résiduel seul ne dit pas si le dispositif progresse ou se dégrade.
   */
  addRiskSnapshot(input: Omit<RiskSnapshot, "id" | "taken_at" | "taken_by">): string {
    const snap: RiskSnapshot = {
      ...input, id: uid("snap"), taken_at: new Date().toISOString(), taken_by: sessionUsername(),
    };
    set((s) => {
      s.riskSnapshots = [...(s.riskSnapshots ?? []), snap];
    });
    return snap.id;
  },
  removeRiskSnapshot(id: string) {
    set((s) => {
      s.riskSnapshots = (s.riskSnapshots ?? []).filter((x) => x.id !== id);
    });
  },
  /**
   * Rattache la copie embarquée (dataUrl) à une ANCIENNE pièce déposée avant le correctif
   * multi-postes. Rend l'extraction TELLE QUELLE possible depuis n'importe quel poste.
   * No-op si la pièce a déjà une copie ou si la valeur est vide.
   */
  setAttachmentDataUrl(id: string, dataUrl: string) {
    if (!dataUrl) return;
    set((s) => {
      const a = (s.attachments ?? []).find((x) => x.id === id);
      if (a && !a.dataUrl) a.dataUrl = dataUrl;
    });
  },
  /** Retire la métadonnée d'une pièce. Le binaire est supprimé par l'appelant (IndexedDB). */
  removeAttachment(id: string) {
    set((s) => {
      s.attachments = (s.attachments ?? []).filter((a) => a.id !== id);
    });
  },
  /* ---- Registre des accidents du travail ---- */
  upsertWorkAccident(a: WorkAccident) {
    set((s) => {
      s.workAccidents = s.workAccidents ?? [];
      const i = s.workAccidents.findIndex((x) => x.id === a.id);
      if (i >= 0) s.workAccidents[i] = a;
      else s.workAccidents.push(a);
    });
  },
  removeWorkAccident(id: string) {
    set((s) => {
      s.workAccidents = (s.workAccidents ?? []).filter((x) => x.id !== id);
    });
  },
  /* ---- Demandes de documents (self-service accueil) ---- */
  /**
   * Dépose une demande de document. Self-service : autorisé même pour les comptes en lecture
   * seule (`{ view: true }` contourne le garde d'écriture), car ce sont les salariés qui demandent.
   * L'échéance de traitement est fixée à 48 h ouvrables.
   */
  addDocumentRequest(input: {
    firm_id: string;
    employee_id?: string;
    employee_name: string;
    type: DocumentRequest["type"];
    message?: string;
  }) {
    const requested_at = new Date().toISOString();
    const req: DocumentRequest = {
      id: uid("docreq"),
      firm_id: input.firm_id,
      employee_id: input.employee_id,
      employee_name: input.employee_name,
      type: input.type,
      message: input.message?.trim() ? input.message.trim() : undefined,
      requested_at,
      requested_by: sessionUsername(),
      deadline: documentRequestDeadline(requested_at),
      status: "en_attente",
    };
    set((s) => {
      s.documentRequests = [...(s.documentRequests ?? []), req];
    }, { view: true });
  },
  /**
   * Change le statut d'une demande (traitement). Écriture NORMALE : bloquée pour la lecture seule
   * — seuls les rôles habilités (admins / gestionnaires paie) peuvent traiter une demande.
   */
  setDocumentRequestStatus(id: string, status: DocumentRequestStatus) {
    const closing = status === "traite" || status === "refuse";
    set((s) => {
      s.documentRequests = (s.documentRequests ?? []).map((r) =>
        r.id === id
          ? {
              ...r,
              status,
              processed_at: closing ? new Date().toISOString() : r.processed_at,
              processed_by: closing ? sessionUsername() : r.processed_by,
            }
          : r,
      );
    });
  },
  /** Supprime une demande de document (habilité uniquement). */
  removeDocumentRequest(id: string) {
    set((s) => {
      s.documentRequests = (s.documentRequests ?? []).filter((r) => r.id !== id);
    });
  },
  /* ---- Congés & absences (saisie) ---- */
  upsertLeave(leave: Leave) {
    set((s) => {
      s.leaves = s.leaves ?? [];
      const i = s.leaves.findIndex((x) => x.id === leave.id);
      if (i >= 0) s.leaves[i] = leave;
      else s.leaves.push(leave);
    });
  },
  removeLeave(id: string) {
    set((s) => {
      s.leaves = (s.leaves ?? []).filter((x) => x.id !== id);
    });
  },
  /* ---- Avances / acomptes sur salaire ---- */
  upsertSalaryAdvance(a: SalaryAdvance) {
    set((s) => {
      s.salaryAdvances = s.salaryAdvances ?? [];
      const i = s.salaryAdvances.findIndex((x) => x.id === a.id);
      if (i >= 0) s.salaryAdvances[i] = a;
      else s.salaryAdvances.push(a);
    });
  },
  removeSalaryAdvance(id: string) {
    set((s) => {
      s.salaryAdvances = (s.salaryAdvances ?? []).filter((x) => x.id !== id);
    });
  },
  /* ---- Clôture comptable (validation/verrou d'une période) ---- */
  /** Fige les écritures d'une période (validation). Écrase une clôture existante de même id. */
  validateAccounting(closure: AccountingClosure) {
    set((s) => {
      s.accountingClosures = s.accountingClosures ?? [];
      const i = s.accountingClosures.findIndex((c) => c.id === closure.id);
      if (i >= 0) s.accountingClosures[i] = closure;
      else s.accountingClosures.push(closure);
    });
  },
  /** Remet une période en brouillon : supprime le verrou et le snapshot figé. */
  revertAccounting(id: string) {
    set((s) => {
      s.accountingClosures = (s.accountingClosures ?? []).filter((c) => c.id !== id);
    });
  },
  /**
   * ACTUALISE les écritures d'une période DÉJÀ VALIDÉE avec le plan de comptes courant (TFP 61678,
   * avances 3431, ventilation Caisse 5161 / Banque 5141 par salarié), à partir des MÊMES bulletins :
   * les montants et l'équilibre sont inchangés, seuls les comptes/libellés et la ventilation de
   * trésorerie évoluent. La traçabilité de validation (date/auteur) est CONSERVÉE. Idempotent.
   * Renvoie `true` si un instantané a été régénéré. (L'UI avertit avant l'appel.)
   */
  refreshAccountingClosure(id: string): boolean {
    const c = (state.accountingClosures ?? []).find((x) => x.id === id);
    if (!c) return false;
    const firm = state.firms.find((f) => f.id === c.firm_id);
    const period = state.periods.find((p) => p.firm_id === c.firm_id && p.year === c.year && p.month === c.month);
    if (!firm || !period) return false;
    const slips = state.payslips
      .filter((p) => p.period_id === period.id && p.result)
      .map((p) => ({ employee_id: p.employee_id, input: p.input, result: p.result! }));
    if (!slips.length) return false;
    const employees = state.employees.filter((e) => e.firm_id === firm.id);
    const built = buildPeriodEntries(slips, employees, firm, c.year, c.month);
    set((st) => {
      const cc = (st.accountingClosures ?? []).find((x) => x.id === id);
      if (cc) cc.entries = [built.paie, ...built.reglements]; // date/auteur de validation conservés
    });
    return true;
  },
  reset() {
    if (!canWriteData()) return; // lecture seule : réinitialisation interdite
    state = seed();
    persist();
  },
  /**
   * Réparation d'intégrité (volet « Stabilisation & Calculs ») — IDEMPOTENTE : purge les
   * données orphelines (bulletins/congés/accidents rattachés à un salarié ou une période
   * inexistants) et recale la société active si elle est invalide. Ne touche jamais aux taux
   * ni au code ; ne supprime aucune donnée réelle rattachée à des entités existantes.
   * Renvoie le détail de ce qui a été réparé.
   */
  repairIntegrity(): { payslips: number; leaves: number; accidents: number; currentFirm: boolean; ghosts: number; periodsReset: number } {
    const empIds = new Set(state.employees.map((e) => e.id));
    const firmIds = new Set(state.firms.map((f) => f.id));
    const periodIds = new Set(state.periods.map((p) => p.id));
    const badSlips = state.payslips.filter((p) => !empIds.has(p.employee_id) || !periodIds.has(p.period_id)).length;
    const badLeaves = (state.leaves ?? []).filter((l) => !empIds.has(l.employee_id)).length;
    const badAcc = (state.workAccidents ?? []).filter((a) => !empIds.has(a.employee_id)).length;
    const badFirm = !firmIds.has(state.currentFirmId);

    // Bulletins « fantômes » : salarié EXISTANT mais non employé sur la période, avec résultat
    // figé (compté à tort). On NEUTRALISE (result=null) sans supprimer — réversible : corriger
    // les dates du salarié puis re-valider restaure le résultat. Les périodes VERROUILLÉES
    // touchées repassent en brouillon (leur clôture comptable est écartée) pour re-validation.
    const ghosts = findGhostPayslips(state);
    const ghostIds = new Set(ghosts.map((g) => g.id));
    const touchedPeriodIds = new Set(ghosts.map((g) => g.period_id));
    const periodById = new Map(state.periods.map((p) => [p.id, p]));
    const lockedTouched = [...touchedPeriodIds]
      .map((pid) => periodById.get(pid))
      .filter((p): p is NonNullable<typeof p> => !!p && p.status !== "draft");
    const closureIdsToDrop = new Set(lockedTouched.map((p) => `${p.firm_id}_${p.year}_${p.month}`));

    set((s) => {
      // 1) Purge des orphelins (salarié/période inexistants).
      s.payslips = s.payslips.filter((p) => empIds.has(p.employee_id) && periodIds.has(p.period_id));
      s.leaves = (s.leaves ?? []).filter((l) => empIds.has(l.employee_id));
      s.workAccidents = (s.workAccidents ?? []).filter((a) => empIds.has(a.employee_id));
      if (!firmIds.has(s.currentFirmId) && s.firms.length) s.currentFirmId = s.firms[0].id;
      // 2) Neutralisation des fantômes (résultat écarté, bulletin conservé).
      for (const sl of s.payslips) if (ghostIds.has(sl.id)) sl.result = null;
      // 3) Périodes verrouillées touchées → brouillon + clôture comptable écartée.
      for (const p of s.periods) {
        if (closureIdsToDrop.has(`${p.firm_id}_${p.year}_${p.month}`)) p.status = "draft";
      }
      s.accountingClosures = (s.accountingClosures ?? []).filter((c) => !closureIdsToDrop.has(c.id));
    });
    return { payslips: badSlips, leaves: badLeaves, accidents: badAcc, currentFirm: badFirm, ghosts: ghostIds.size, periodsReset: closureIdsToDrop.size };
  },
};

/* ---- moteur d'alertes de conformité (dérivé, non persisté) ---- */
export function deriveAlerts(s: AppState, firmId: string): ComplianceAlert[] {
  const out: ComplianceAlert[] = [];
  const today = new Date();
  for (const e of employeesOfFirm(s, firmId).filter((x) => x.is_active)) {
    const name = `${e.first_name} ${e.last_name}`;
    if (!e.cnss_number)
      out.push(alert(firmId, e.id, "cnss_missing", "critical", `${name} : non immatriculé CNSS (obligation légale)`));
    if (!e.cin)
      out.push(alert(firmId, e.id, "cin_missing", "warning", `${name} : CIN absente du dossier`));
    if (e.birth_date && e.hazardous_site) {
      const age = (today.getTime() - new Date(e.birth_date).getTime()) / 3.15576e10;
      if (age < 18)
        out.push(alert(firmId, e.id, "minor_hazardous", "critical", `${name} : mineur sur site dangereux (art. 143-147)`));
    }
    if (e.contract_type === "CDD" && e.contract_end) {
      const days = (new Date(e.contract_end).getTime() - today.getTime()) / 8.64e7;
      if (days >= 0 && days <= 30)
        out.push(alert(firmId, e.id, "cdd_expiring", "warning", `${name} : CDD expirant dans ${Math.round(days)} j`));
    }
  }
  return out;
}

function alert(
  firm_id: string,
  employee_id: string,
  type: ComplianceAlert["type"],
  severity: ComplianceAlert["severity"],
  message: string,
): ComplianceAlert {
  return { id: `${type}_${employee_id}`, firm_id, employee_id, type, severity, message, resolved: false };
}
