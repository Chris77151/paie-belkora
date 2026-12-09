/**
 * Salariés non déclarés — moteur PUR (suivi interne, jamais déclaratif).
 *
 * Périmètre : tout salarié SANS numéro CNSS (`cnss_number` vide) est suivi ici,
 * qu'il soit en délai, hors délai ou en régime dérogatoire. Dès que le N° CNSS
 * est renseigné dans la fiche (volet Salariés), il SORT automatiquement de ce
 * volet et bascule en paie normale — aucune bascule manuelle, aucun doublon.
 *
 * ÉTANCHÉITÉ (règle non négociable) : les versements suivis ici n'alimentent
 * JAMAIS la BDS DAMANCOM, le livre de paie art. 371, les écritures PCGE ni
 * l'état IR 9421. Tout reçu porte « INTERNE — SANS VALEUR CNSS/DAMANCOM ».
 */
import type { AppState, Employee, Firm } from "@/data/types";

export type PaymentMode = "especes" | "virement" | "cheque";

/** Un versement interne à un salarié non déclaré (suivi, pas une paie). */
export interface NonDeclarePayment {
  id: string;
  firm_id: string;
  employee_id: string;
  year: number;
  month: number; // 1-12
  jours: number;
  brut_verse: number;
  avance_deduite?: number;
  net_verse: number; // brut_verse - avance_deduite
  mode: PaymentMode;
  /** Section d'équipe de la fiche d'émargement (ex. « OUVRIERS D ») — absente = « OUVRIERS ». */
  section?: string;
  /**
   * Quinzaine de rattachement : « Q1 » (1–15), « Q2 » (16–fin de mois),
   * absente = mois entier / non précisé. Toujours affichée (filtres, fiche).
   */
  quinzaine?: "Q1" | "Q2";
  /** Libellé exact de période, ex. « du 20/09/2026 au 03/10/2026 » (reprend la fiche source). */
  periode?: string;
  note?: string;
  created_at: string; // ISO
  created_by?: string;
}

/** Est suivi dans ce volet : pas de N° CNSS renseigné. */
export function isNonDeclare(e: Employee): boolean {
  return !(e.cnss_number ?? "").trim();
}

/** Salariés non déclarés d'une société (présents ou non, tant que sans CNSS). */
export function nonDeclaresOfFirm(s: AppState, firmId: string): Employee[] {
  return s.employees.filter((e) => e.firm_id === firmId && isNonDeclare(e));
}

/** Versements d'une société sur une période (bruts, historique inclus). */
export function paymentsOfFirmPeriod(
  s: AppState,
  firmId: string,
  year: number,
  month: number,
): NonDeclarePayment[] {
  return (s.nonDeclarePayments ?? []).filter(
    (p) => p.firm_id === firmId && p.year === year && p.month === month,
  );
}

/**
 * Versements du PROCESSUS non-déclarés : seuls ceux des salariés SANS CNSS
 * à ce jour. Dès qu'un salarié est immatriculé (régularisé), il bascule en paie
 * normale et QUITTE COMPLÈTEMENT ce processus — effectif, mouvements, totaux,
 * fiche. Son historique reste conservé (traçabilité), mais n'y figure plus.
 */
export function paymentsOfNonDeclares(
  s: AppState,
  firmId: string,
  year: number,
  month: number,
): NonDeclarePayment[] {
  const nd = new Set(nonDeclaresOfFirm(s, firmId).map((e) => e.id));
  return paymentsOfFirmPeriod(s, firmId, year, month).filter((p) => nd.has(p.employee_id));
}

/** Totaux d'une liste de versements. */
export function totalsOf(payments: NonDeclarePayment[]): {  count: number;
  brut: number;
  avances: number;
  net: number;
} {
  const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  let brut = 0;
  let avances = 0;
  let net = 0;
  for (const p of payments) {
    brut = r2(brut + (p.brut_verse ?? 0));
    avances = r2(avances + (p.avance_deduite ?? 0));
    net = r2(net + (p.net_verse ?? 0));
  }
  return { count: payments.length, brut, avances, net };
}

/**
 * Jours travaillés MOIS ENTIER par salarié (Q1+Q2 additionnés), par entité/mois.
 * Source : fiche d'émargement mois entier = TOUS les versements du mois
 * (toutes périodes exactes, tous tags Q), groupés par `employee_id`.
 * Correspondance stricte : même `firm_id` + même `employee_id` (jamais par nom).
 * Retour : Map employee_id → jours mois entier (r2, 0 exclu). PURE.
 * Sert à actualiser automatiquement les jours de la paie BROUILLON (déclarés
 * régularisés dont l'historique espèces existe) pour faciliter les déclarations.
 */
export function joursMoisEntierByEmployee(
  payments: Pick<NonDeclarePayment, "employee_id" | "jours">[],
): Map<string, number> {
  const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
  const map = new Map<string, number>();
  for (const p of payments) {
    const j = typeof p.jours === "number" && isFinite(p.jours) ? p.jours : 0;
    if (j <= 0) continue;
    map.set(p.employee_id, r2((map.get(p.employee_id) ?? 0) + j));
  }
  return map;
}

/** Totaux par entité pour une période (toutes sociétés) — pilotage groupe. */
export function totalsByFirm(
  s: AppState,
  firms: Firm[],
  year: number,
  month: number,
): { firm_id: string; firm_name: string; effectifND: number; brut: number; net: number; count: number }[] {
  return firms.map((f) => {
    const eff = nonDeclaresOfFirm(s, f.id).length;
    const t = totalsOf(paymentsOfNonDeclares(s, f.id, year, month));
    return { firm_id: f.id, firm_name: f.name, effectifND: eff, brut: t.brut, net: t.net, count: t.count };
  });
}

/** Cumul annuel d'une société (janvier → décembre) — processus non-déclarés uniquement. */
export function yearlyTotal(s: AppState, firmId: string, year: number): { brut: number; net: number; count: number } {
  const nd = new Set(nonDeclaresOfFirm(s, firmId).map((e) => e.id));
  const all = (s.nonDeclarePayments ?? []).filter(
    (p) => p.firm_id === firmId && p.year === year && nd.has(p.employee_id),
  );
  const t = totalsOf(all);
  return { brut: t.brut, net: t.net, count: t.count };
}

/** Dernier jour d'un mois (1-12) — pour le repli civil « Q2 : 16–fin de mois ». */
export function lastDayOfMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/**
 * RÉFÉRENTIEL DES QUINZAINES RÉELLES de paie — les quinzaines NE SONT PAS des
 * demi-mois civils (01–15 / 16–fin) : ce sont les périodes EXACTES des fiches
 * d'émargement (pointage + décharge), qui peuvent chevaucher deux mois :
 *   - Q1 septembre 2026 : du 06/09/2026 au 19/09/2026 (rattachée en 09/2026) ;
 *   - Q2 septembre 2026 : du 20/09/2026 au 03/10/2026 (rattachée en 09/2026) ;
 *   - Q1 octobre 2026 : du 04/10/2026 au 17/10/2026 (rattachée en 10/2026) ;
 *   - Q2 octobre 2026 : du 18/10/2026 au 31/10/2026 (rattachée en 10/2026).
 * `month` = mois de rattachement (vues, totaux, exports) ; `from`/`to` = plage
 * réelle de la fiche. Mois hors référentiel → repli civil documenté (jamais
 * d'invention : le repli ne s'applique qu'en l'absence de fiche connue).
 */
export interface QuinzaineReelle {
  /** Identifiant stable : « 2026-09-Q1 ». */
  id: string;
  year: number;
  /** Mois de rattachement (affichage et totaux). */
  month: number;
  q: "Q1" | "Q2";
  /** Bornes ISO de la fiche. */
  from: string;
  to: string;
  /** Libellé exact de la fiche. */
  label: string;
}

export const QUINZAINES_REELLES: QuinzaineReelle[] = [
  { id: "2026-09-Q1", year: 2026, month: 9, q: "Q1", from: "2026-09-06", to: "2026-09-19", label: "du 06/09/2026 au 19/09/2026" },
  { id: "2026-09-Q2", year: 2026, month: 9, q: "Q2", from: "2026-09-20", to: "2026-10-03", label: "du 20/09/2026 au 03/10/2026" },
  { id: "2026-10-Q1", year: 2026, month: 10, q: "Q1", from: "2026-10-04", to: "2026-10-17", label: "du 04/10/2026 au 17/10/2026" },
  { id: "2026-10-Q2", year: 2026, month: 10, q: "Q2", from: "2026-10-18", to: "2026-10-31", label: "du 18/10/2026 au 31/10/2026" },
];

/** Quinzaine réelle d'un mois de rattachement (repli civil hors référentiel : `undefined`). */
export function quinzaineReelle(year: number, month: number, q: "Q1" | "Q2"): QuinzaineReelle | undefined {
  return QUINZAINES_REELLES.find((r) => r.year === year && r.month === month && r.q === q);
}

/** Retrouve la quinzaine réelle d'après le libellé EXACT d'une fiche (repli : `undefined`). */
export function quinzaineReelleDePeriode(label: string | undefined): QuinzaineReelle | undefined {
  const v = (label ?? "").trim();
  if (!v) return undefined;
  return QUINZAINES_REELLES.find((r) => r.label === v);
}

/** Libellé de période d'une quinzaine : référentiel réel si défini, civil en repli. */
export function quinzaineLabel(year: number, month: number, q: "Q1" | "Q2"): string {
  const ref = quinzaineReelle(year, month, q);
  if (ref) return ref.label;
  const mm = String(month).padStart(2, "0");
  if (q === "Q1") return `du 01/${mm}/${year} au 15/${mm}/${year}`;
  return `du 16/${mm}/${year} au ${lastDayOfMonth(year, month)}/${mm}/${year}`;
}

/** Libellé court d'affichage d'un versement : quinzaine + période exacte. */
export function paymentPeriodLabel(pay: NonDeclarePayment): string {
  const q = pay.quinzaine ? ` · ${pay.quinzaine}` : "";
  const per = pay.periode ? ` (${pay.periode})` : "";
  return `${String(pay.month).padStart(2, "0")}/${pay.year}${q}${per}`;
}

/**
 * Option du filtre « Période » : construit AUTOMATIQUEMENT depuis les versements
 * affichés — une entrée par période EXACTE de fiche réellement importée
 * (ex. « du 04/10/2026 au 17/10/2026 »), suivie des quinzaines Q1/Q2 du mois
 * (référentiel réel si défini — ex. octobre Q1 = 04–17/10 — civil en repli).
 * Ajouter une fiche = ajouter automatiquement son option, sans toucher au code.
 */
export interface PeriodeOption {
  /** "all" | "Q1" | "Q2" | "periode:<libellé exact>" (préfixe = espace de nommage, jamais une période). */
  key: string;
  /** Libellé lisible avec effectif (« … — 108 versement(s) »). */
  label: string;
  count: number;
  net: number;
}

/** Options du filtre période : « Mois entier » + Q1 + Q2 (+ exactes hors référentiel). PUR. */
export function periodOptionsFor(payments: NonDeclarePayment[], year: number, month: number): PeriodeOption[] {
  const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
  // Anti-doublon : une fiche QUI EST la quinzaine du mois (ex. « du 04/10/2026
  // au 17/10/2026 » = Q1 d'octobre) ne fait PAS d'option « exacte » séparée —
  // l'option Q1 la représente déjà (même libellé, même périmètre). Sinon le
  // sélecteur affiche deux fois la même période et le même comptage (doublon
  // prouvé : fiche et Q2 à 17 versements chacun). Seules les périodes exactes
  // HORS référentiel du mois gardent leur option dédiée.
  const referential = new Set([quinzaineLabel(year, month, "Q1"), quinzaineLabel(year, month, "Q2")]);
  const byPeriode = new Map<string, { count: number; net: number }>();
  for (const p of payments) {
    const v = (p.periode ?? "").trim();
    if (!v || referential.has(v)) continue;
    const cur = byPeriode.get(v) ?? { count: 0, net: 0 };
    cur.count += 1;
    cur.net = r2(cur.net + (p.net_verse ?? 0));
    byPeriode.set(v, cur);
  }
  const dated: { key: string; label: string; count: number; net: number; from: string }[] = [];
  const undated: typeof dated = [];
  for (const [v, t] of byPeriode) {
    const range = parsePeriodeRange(v);
    const row = {
      key: `periode:${v}`,
      label: `${v} — ${t.count} versement(s)`,
      count: t.count,
      net: t.net,
      from: range ? range.from : "",
    };
    (range ? dated : undated).push(row);
  }
  dated.sort((a, b) => a.from.localeCompare(b.from));
  const q1 = payments.filter((p) => versementDansQuinzaine(p, year, month, "Q1"));
  const q2 = payments.filter((p) => versementDansQuinzaine(p, year, month, "Q2"));
  const civil = (q: "Q1" | "Q2", list: NonDeclarePayment[]): PeriodeOption => ({
    key: q,
    label: `${q} — ${quinzaineLabel(year, month, q)} — ${list.length} versement(s)`,
    count: list.length,
    net: list.reduce((t, p) => r2(t + (p.net_verse ?? 0)), 0),
  });
  return [
    {
      key: "all",
      label: `Mois entier — ${payments.length} versement(s)`,
      count: payments.length,
      net: payments.reduce((t, p) => r2(t + (p.net_verse ?? 0)), 0),
    },
    ...dated.map(({ from: _f, ...o }) => o),
    ...undated.map(({ from: _u, ...o }) => o),
    civil("Q1", q1),
    civil("Q2", q2),
  ];
}

/**
 * Un versement relève-t-il de la clé de filtre choisie ?
 *  - `periode:<libellé>` → égalité stricte sur la période exacte (jamais d'invention) ;
 *  - `Q1`/`Q2` → règle historique (`versementDansQuinzaine` : tag, sinon chevauchement) ;
 *  - `all` (ou clé inconnue) → tout.
 * Un versement sans tag ni période lisible n'apparaît QUE sous « Mois entier » :
 * le placer dans une quinzaine serait une invention.
 */
export function versementDansPeriode(
  pay: Pick<NonDeclarePayment, "quinzaine" | "periode"> & { year?: number; month?: number },
  year: number,
  month: number,
  key: string,
): boolean {
  if (key.startsWith("periode:")) return (pay.periode ?? "").trim() === key.slice("periode:".length);
  if (key === "Q1" || key === "Q2") return versementDansQuinzaine(pay, year, month, key);
  return true;
}

/** Intervalle d'une quinzaine : référentiel réel si défini, civil en repli (ISO). PUR. */
export function quinzaineRange(year: number, month: number, q: "Q1" | "Q2"): { from: string; to: string } {
  const ref = quinzaineReelle(year, month, q);
  if (ref) return { from: ref.from, to: ref.to };
  const mm = String(month).padStart(2, "0");
  const dd = (d: number) => `${year}-${mm}-${String(d).padStart(2, "0")}`;
  return q === "Q1" ? { from: dd(1), to: dd(15) } : { from: dd(16), to: dd(lastDayOfMonth(year, month)) };
}

/**
 * Parse « du JJ/MM/AAAA au JJ/MM/AAAA » → intervalle ISO. Null si illisible
 * (jamais d'exception, jamais de devinette : l'appelant traite null comme absent).
 * PUR, testable.
 */
export function parsePeriodeRange(periode: string | undefined): { from: string; to: string } | null {
  if (!periode) return null;
  const m = /du\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\s+au\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(periode);
  if (!m) return null;
  const iso = (d: string, mo: string, y: string) => `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const from = iso(m[1], m[2], m[3]);
  const to = iso(m[4], m[5], m[6]);
  return from <= to ? { from, to } : null;
}

/**
 * Un versement relève-t-il de la quinzaine Q1/Q2 du mois affiché ?
 *  0. Cohérence de rattachement : un versement stocké sur un AUTRE mois ne
 *     relève jamais d'une quinzaine du mois affiché — même tag Q identique
 *     (un tag Q1 sur un versement de septembre, c'est la Q1 de SEPTEMBRE).
 *  1. Tag explicite (`quinzaine`) → foi au tag (rattachement saisi ou importé :
 *     Q1/Q2 désignent les quinzaines RÉELLES du mois de rattachement).
 *  2. Sinon période exacte (`periode`) → chevauchement RÉEL avec la plage de la
 *     quinzaine (référentiel `QUINZAINES_REELLES`, civil en repli). Exemple :
 *     la fiche Kenitra « du 04/10/2026 au 17/10/2026 » relève de la Q1 d'octobre
 *     (04–17/10) et d'elle seule — pas de la Q2 (18–31/10).
 *  3. Ni tag ni période lisible → mois entier uniquement (filtre « all »).
 * PUR, testable.
 */
export function versementDansQuinzaine(
  pay: Pick<NonDeclarePayment, "quinzaine" | "periode"> & { year?: number; month?: number },
  year: number,
  month: number,
  q: "Q1" | "Q2",
): boolean {
  if (pay.year != null && pay.month != null && (pay.year !== year || pay.month !== month)) return false;
  if (pay.quinzaine) return pay.quinzaine === q;
  if (pay.quinzaine) return pay.quinzaine === q;
  const range = parsePeriodeRange(pay.periode);
  if (!range) return false;
  const civil = quinzaineRange(year, month, q);
  return range.from <= civil.to && civil.from <= range.to;
}

/**
 * Période EXACTE portée par les versements affichés (champ `periode`, repris
 * tel quel de la fiche d'émargement source, ex. « du 20/09/2026 au 03/10/2026 »).
 * - Une seule valeur distincte → la retourner (prioritaire sur tout générique).
 * - Plusieurs → les joindre par « / » (jamais d'invention, jamais de vide masqué).
 * - Aucune → "" (l'export n'invente alors RIEN : champ manuel ou vide).
 * PUR, testable — corrige la fiche et les reçus exportés avec période vide.
 */
export function exactPeriodeLabel(payments: Pick<NonDeclarePayment, "periode">[]): string {
  const distinct: string[] = [];
  for (const p of payments) {
    const v = (p.periode ?? "").trim();
    if (v && !distinct.includes(v)) distinct.push(v);
  }
  return distinct.join(" / ");
}

/**
 * Période à porter sur une fiche / un reçu — ordre STRICT, sans invention :
 *  1. période exacte du versement (fiche source, ex. « du 04/10/2026 au 17/10/2026 »),
 *  2. période exacte du lot affiché (contexte, plusieurs jointes par « / »),
 *  3. saisie manuelle du champ (l'utilisateur recopie la fiche source),
 *  4. "" (vide affiché tel quel — JAMAIS de libellé générique Q1/Q2 : « Q1 = 01–15 »
 *     n'est vrai que pour une quinzaine civile standard, pas pour une fiche à cheval
 *     comme « du 20/09/2026 au 03/10/2026 » ou « du 04/10/2026 au 17/10/2026 »).
 * PUR, testable.
 */
export function resolveFicheQuinzaine(exactVersement: string | undefined, exactLot: string, manuel: string): string {
  return (exactVersement ?? "").trim() || (exactLot ?? "").trim() || (manuel ?? "").trim() || "";
}

/**
 * Variante avec ATTESTATION manuelle : quand l'employeur a explicitement saisi la
 * période dans le champ (ex. « du 01/10/2026 au 15/10/2026 » recopié depuis sa fiche),
 * cette saisie est ELLE-MÊME une source exacte et prime — l'application ne l'écrase
 * ni ne l'ignore. Sinon, repli sur `resolveFicheQuinzaine` (exact versement → lot).
 * Dans tous les cas : jamais de libellé générique inventé. PUR, testable.
 */
export function resolveFicheQuinzaineAvecAttestation(
  manuel: string, exactVersement: string | undefined, exactLot: string, manuelAtteste: boolean,
): string {
  const m = (manuel ?? "").trim();
  if (manuelAtteste) return m || resolveFicheQuinzaine(exactVersement, exactLot, "");
  return resolveFicheQuinzaine(exactVersement, exactLot, m);
}

/**
 * Répare le rattachement des versements importés d'après le RÉFÉRENTIEL des
 * quinzaines réelles : tout versement `import-fiche-*` portant le libellé EXACT
 * d'une fiche connue est rattaché à (année, mois, Q) de cette fiche — y compris
 * quand un ancien import ou une ancienne migration l'avait rangé ailleurs
 * (ex. la fiche « du 20/09/2026 au 03/10/2026 » EST la Q2 de septembre : un
 * versement la portant, rangé en 10/Q1, est ramené en 09/Q2).
 * Idempotent (second passage : 0 correction). Ne touche jamais aux saisies
 * manuelles ni aux versements sans période exacte (aucune invention).
 */
export function backfillPeriodes(s: { nonDeclarePayments?: NonDeclarePayment[] }): number {
  let n = 0;
  for (const p of s.nonDeclarePayments ?? []) {
    if (!p.created_by?.startsWith("import-fiche-")) continue;
    const ref = quinzaineReelleDePeriode(p.periode);
    if (!ref) continue;
    if (p.year !== ref.year || p.month !== ref.month || p.quinzaine !== ref.q) {
      p.year = ref.year;
      p.month = ref.month;
      p.quinzaine = ref.q;
      n += 1;
    }
  }
  return n;
}

/**
 * Variables de rattachement déduites d'une période EXACTE de fiche
 * (« du 04/10/2026 au 17/10/2026 ») pour un import de pointage :
 *  1. référentiel `QUINZAINES_REELLES` si le libellé y figure (ex. 04–17/10 =
 *     10/2026 Q1 ; 20/09–03/10 = 09/2026 Q2) ;
 *  2. sinon mois/année de la date de DÉBUT + Q1 (jour ≤ 15) / Q2 (jour > 15).
 * `null` si le libellé est illisible — l'appelant exige alors la saisie
 * manuelle (jamais de devinette : un versement mal rattaché fausse le rapport).
 * PUR, testé.
 */
export function deriveImportPeriode(
  periode: string | undefined,
): { year: number; month: number; quinzaine: "Q1" | "Q2"; from: string } | null {
  const ref = quinzaineReelleDePeriode(periode);
  if (ref) return { year: ref.year, month: ref.month, quinzaine: ref.q, from: ref.from };
  const range = parsePeriodeRange(periode);
  if (!range) return null;
  const [y, m, d] = range.from.split("-").map(Number);
  if (!y || !m) return null;
  return { year: y, month: m, quinzaine: d <= 15 ? "Q1" : "Q2", from: range.from };
}

/** Construit un versement (net calculé, jamais saisi). */
export function buildPayment(args: Omit<NonDeclarePayment, "net_verse" | "id" | "created_at"> & { id: string; created_at: string }): NonDeclarePayment {
  const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const avance = args.avance_deduite ?? 0;
  return { ...args, avance_deduite: avance, net_verse: r2((args.brut_verse ?? 0) - avance) };
}
