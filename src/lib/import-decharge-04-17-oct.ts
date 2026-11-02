/**
 * Décharge de remise d'espèces 04-17/10/2026 v2 — montants RÉELLEMENT remis.
 *
 * SOURCE UNIQUE : `Decharge_remise_especes_04-17_oct_2026_v2.pdf` (7 pages) :
 *   - Entité payeuse : MIYA BELKORA DESIGN SARL AU (ICE 002811161000086).
 *   - Période du 04/10/2026 au 17/10/2026 (quinzaine), paie espèces.
 *   - 72 lignes à payer (70 ouvriers + 2 transports) + 39 pour mémoire
 *     (démissionnés déjà soldés, reste nul — RIEN à importer).
 *   - Brut vrai 98 347,50 − avances cash 4 800 (Gotion 4 600 + N.D 200) −
 *     virement Miya déjà payé 1 500 (Aziz chlima) = REMIS cash 92 047,50.
 *   - Signatures : espèces remises par Khalifa EZZAITOUNY et Youssef BENNIS,
 *     contrôle RH / visa Nihad FATOUHI.
 *   - Notes de contrôle (écarts fiche ↔ décharge) reprises en `ecartsDecharge0417`.
 *
 * RÈGLE D'OR : la décharge prime sur le pointage (le REMIS fait foi, pas le DÛ).
 * Les versements existants de l'import Kenitra sont CORRIGÉS vers les chiffres
 * remis (jours, brut, avance, net), avec traçabilité pointage → décharge dans
 * la note. Les salariés sont appariés aux fiches EXISTANTES (jamais déplacés
 * d'entité : la mention « entité payeuse MIYA » est notée, pas appliquée).
 * Les 2 transports + 3attach (non salarial) partent au journal de caisse
 * (charges, hors paie — comme l'import pointage les excluait déjà).
 *
 * Idempotent : marqueur « Décharge 04-17/10 » en note (rejoué sans écraser
 * une saisie manuelle postérieure).
 */
import type { AppState, CashMovement, Employee } from "@/data/types";
import { getParams } from "./params";
import { buildPayment, type NonDeclarePayment } from "./non-declares";
import { resolveChakirFirmId } from "./import-fiche-chakir";
import { KENITRA0417_REF } from "./import-fiche-kenitra-04-17-oct";
import type { Ecart } from "./caisse-bilan";

export const DECHARGE_REF = "DECHARGE-04-17-OCT-2026-V2";
export const DECHARGE_TAG = "Décharge 04-17/10";
export const DECHARGE_PERIODE = "du 04/10/2026 au 17/10/2026";
/**
 * Totaux de la décharge (recomptés terme à terme, verrouillés par test) :
 * 69 lignes ouvrières (brut 87 184,50) + 3 lignes non salariales (brut 11 163 :
 * transports 8 400 + 2 000 et 3attach 763) = 98 347,50 ; avances 6 300
 * (5 900 ouvriers + 400 fahim, dont virement Miya 1 500) ; remis 92 047,50.
 * La décharge annonce « 70 ouvriers » mais n'en liste que 69 — écart signalé
 * (voir `ecartsDecharge0417`), jamais comblé par invention.
 */
export const DECHARGE_TOTAUX = { lignes: 72, ouvriers: 69, brut: 98347.5, avances: 6300, remis: 92047.5 };

export interface DechargeRow {
  /** Nom EXACTEMENT comme sur la décharge (orthographe conservée). */
  nom: string;
  /** Jours pointés (`null` = illisibles sur la fiche → jours existants conservés). */
  jours: number | null;
  /** Brut de la décharge (DH). */
  brut: number;
  /** Avances déduites du remis, virement Miya inclus (Aziz 1 500). */
  avance: number;
  section: string;
}

const D = "OUVRIERS D (Pépinière)";
const ND = "OUVRIERS N.D";
const PROD = "PAR MIYA PRODUCTION";
const GOT = "PAR MIYA GOTION";

/** Les 70 lignes « à payer » (hors 2 transports + 3attach, non salariaux). */
export const DECHARGE_ROWS: DechargeRow[] = [
  { nom: "RACHID CHALH", jours: 15.0, brut: 2035.0, avance: 0, section: D },
  { nom: "Brahim gni", jours: 20.6, brut: 2695.0, avance: 0, section: D },
  { nom: "Brahim Swafa", jours: 17.2, brut: 2172.5, avance: 0, section: D },
  { nom: "Aziz chlima", jours: 21.6, brut: 2820.0, avance: 1500, section: D },
  { nom: "ALLAL ARDOUCH", jours: 12.8, brut: 1760.0, avance: 0, section: ND },
  { nom: "Abderrahman sehraoui", jours: 12.0, brut: 1500.0, avance: 0, section: ND },
  { nom: "Brahim samih", jours: 12.6, brut: 1810.0, avance: 200, section: ND },
  { nom: "Hassna swafa", jours: 11.0, brut: 880.0, avance: 0, section: ND },
  { nom: "Fatima laamamra", jours: 10.0, brut: 800.0, avance: 0, section: ND },
  { nom: "salima ben salem", jours: 7.0, brut: 560.0, avance: 0, section: ND },
  { nom: "Bader fares", jours: 12.0, brut: 1500.0, avance: 0, section: ND },
  { nom: "Karim fayth", jours: 13.7, brut: 1947.5, avance: 0, section: ND },
  { nom: "jilali kharim", jours: 12.8, brut: 1760.0, avance: 0, section: ND },
  { nom: "mohamed el abdi", jours: 10.2, brut: 1275.0, avance: 0, section: ND },
  { nom: "othman kour", jours: 9.0, brut: 1125.0, avance: 0, section: ND },
  { nom: "victor", jours: 6.8, brut: 1010.0, avance: 0, section: ND },
  { nom: "bader salaoua", jours: 11.1, brut: 1522.5, avance: 0, section: PROD },
  { nom: "abdessalam amari", jours: 6.0, brut: 750.0, avance: 0, section: PROD },
  { nom: "ayoub maiti", jours: 9.9, brut: 1235.0, avance: 0, section: PROD },
  { nom: "tarek mremda", jours: 10.2, brut: 1275.0, avance: 0, section: PROD },
  { nom: "omar maiti", jours: 5.6, brut: 700.0, avance: 0, section: PROD },
  { nom: "driss aouichate", jours: 7.2, brut: 900.0, avance: 0, section: PROD },
  { nom: "oussama shaimat", jours: 2.1, brut: 262.5, avance: 0, section: PROD },
  { nom: "ammar aouichate", jours: 6.0, brut: 750.0, avance: 0, section: PROD },
  { nom: "soufiane kadiri", jours: 3.5, brut: 437.5, avance: 0, section: PROD },
  { nom: "abdellah salaoua", jours: 7.0, brut: 875.0, avance: 0, section: PROD },
  { nom: "jamal swafa", jours: 0.9, brut: 112.5, avance: 0, section: PROD },
  { nom: "HAMZA BSOURA", jours: 5.2, brut: 650.0, avance: 0, section: PROD },
  { nom: "otmane zabti", jours: 6.0, brut: 750.0, avance: 0, section: PROD },
  { nom: "youness elkadiri", jours: 1.9, brut: 237.5, avance: 0, section: PROD },
  { nom: "BILAL HARBOUL", jours: 3.6, brut: 450.0, avance: 0, section: PROD },
  { nom: "soufiane hmidchat", jours: 4.8, brut: 600.0, avance: 0, section: PROD },
  { nom: "abderahim bouhach", jours: 2.1, brut: 262.5, avance: 0, section: PROD },
  { nom: "bouchaib ouasmine", jours: 11.8, brut: 1475.0, avance: 0, section: GOT },
  { nom: "hassan neaija", jours: 10.2, brut: 1467.0, avance: 0, section: GOT },
  { nom: "benacher derouich", jours: 11.4, brut: 1539.0, avance: 0, section: GOT },
  { nom: "abdessalam fliou", jours: 13.2, brut: 1782.0, avance: 0, section: GOT },
  { nom: "mohamed hailam", jours: 7.9, brut: 1081.5, avance: 0, section: GOT },
  { nom: "ZAKARIA CHELIMA", jours: 13.8, brut: 1725.0, avance: 0, section: GOT },
  { nom: "otman gomar", jours: 15.6, brut: 1950.0, avance: 200, section: GOT },
  { nom: "jilali swafa", jours: 15.4, brut: 1925.0, avance: 0, section: GOT },
  { nom: "said amari", jours: 19.2, brut: 2400.0, avance: 0, section: GOT },
  { nom: "ahmed bsoura", jours: 14.0, brut: 1750.0, avance: 400, section: GOT },
  { nom: "Miloud Elbahri", jours: 19.6, brut: 2470.0, avance: 0, section: GOT },
  { nom: "mohamed bourzama", jours: 18.0, brut: 2250.0, avance: 0, section: GOT },
  { nom: "rachid deKni", jours: 20.4, brut: 2550.0, avance: 0, section: GOT },
  { nom: "mohamed sekkrati", jours: 20.0, brut: 2500.0, avance: 200, section: GOT },
  { nom: "anas mis", jours: 6.0, brut: 750.0, avance: 0, section: GOT },
  { nom: "ikram samadi", jours: 1.6, brut: 200.0, avance: 0, section: GOT },
  { nom: "mehjouba attaqi", jours: 4.4, brut: 550.0, avance: 0, section: GOT },
  { nom: "zouhair hagouch", jours: 6.4, brut: 800.0, avance: 0, section: GOT },
  { nom: "FOUAD TAHIRI", jours: 6.4, brut: 800.0, avance: 0, section: GOT },
  { nom: "ADIL BENDAMO", jours: 16.0, brut: 2000.0, avance: 200, section: GOT },
  { nom: "SAID ZAIDI", jours: 12.4, brut: 1550.0, avance: 400, section: GOT },
  { nom: "LAARJA RACHID", jours: 11.6, brut: 1450.0, avance: 200, section: GOT },
  { nom: "ABDESSALAM HESHAS", jours: 17.6, brut: 2200.0, avance: 200, section: GOT },
  { nom: "HANANE LAHMAR", jours: 10.8, brut: 1350.0, avance: 200, section: GOT },
  { nom: "mohamed bouchouk", jours: 14.0, brut: 1750.0, avance: 200, section: GOT },
  { nom: "adil krime", jours: 10.8, brut: 1350.0, avance: 400, section: GOT },
  { nom: "mohamed rahouia", jours: 12.4, brut: 1550.0, avance: 400, section: GOT },
  { nom: "mohamed benayad", jours: 12.4, brut: 1550.0, avance: 400, section: GOT },
  { nom: "mohamed neaija", jours: 12.0, brut: 1500.0, avance: 0, section: GOT },
  { nom: "mohamed stiti", jours: 11.2, brut: 1400.0, avance: 0, section: GOT },
  { nom: "oussama laamari", jours: 3.2, brut: 400.0, avance: 200, section: GOT },
  { nom: "abdelrazzak moddene", jours: 3.2, brut: 400.0, avance: 200, section: GOT },
  { nom: "ahmed channa", jours: 3.2, brut: 400.0, avance: 200, section: GOT },
  { nom: "ayman shaimat", jours: null, brut: 200.0, avance: 0, section: GOT },
  { nom: "driss jibli", jours: 1.2, brut: 150.0, avance: 0, section: GOT },
  { nom: "neaija maka", jours: 4.8, brut: 600.0, avance: 200, section: GOT },
];

/** Lignes NON salariales de la décharge → journal de caisse (charges, hors paie). */
export const DECHARGE_NON_SALARIAL = [
  { label: "transport zdegh (forfait transport, pas un salaire)", montant: 8400, avance: 0 },
  { label: "fahim transport (forfait transport)", montant: 2000, avance: 400 },
  { label: "3attach (libellé obscur, à clarifier avec le pointeur — 109,0 / 763 DH)", montant: 763, avance: 0 },
];
/** Totaux des 3 lignes non salariales : brut 11 163, avances 400, remis 10 763. */
export const DECHARGE_NON_SALARIAL_TOTAUX = { lignes: 3, brut: 11163, avances: 400, remis: 10763 };
/** Totaux des 69 lignes ouvrières : brut 87 184,50, avances 5 900, remis 81 284,50. */
export const DECHARGE_OUVRIERS_TOTAUX = { lignes: 69, brut: 87184.5, avances: 5900, remis: 81284.5 };

/** Totaux recomputés depuis la table (garde-fou anti-erreur de transcription). */
export function dechargeTotaux(rows: DechargeRow[] = DECHARGE_ROWS): { lignes: number; brut: number; avances: number; remis: number } {
  const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
  let brut = 0;
  let avances = 0;
  for (const r of rows) {
    brut = r2(brut + r.brut);
    avances = r2(avances + r.avance);
  }
  return { lignes: rows.length, brut, avances, remis: r2(brut - avances) };
}

/** Notes de contrôle de la décharge (p. 6-7) — écarts fiche ↔ décharge, à clarifier avant classement. */
export function ecartsDecharge0417(): Ecart[] {
  return [
    {
      label: "Décharge annonce 70 ouvriers mais n'en liste que 69 (4 + 12 + 17 + 36)",
      montant: null,
      ton: "warning",
      detail: "Comptage vérifié ligne à ligne ; total brut 98 347,50 inchangé.",
      categorie: "constat",
      action: "Classé — aucun 70e ouvrier inventé.",
    },
    {
      label: "Aziz chlima : 1 500 DH déjà payés par Miya par virement — seuls 1 320 DH remis en espèces",
      montant: 1500,
      ton: "info",
      detail: "Décharge 04-17/10, note 1.",
      categorie: "constat",
      action: "Le virement n'est pas une sortie espèces : ne pas le repayer.",
    },
    {
      label: "Sous-total D de la fiche faux : brut affiché 8 222,50 au lieu du vrai brut 9 722,50",
      montant: null,
      ton: "warning",
      detail: "Décharge 04-17/10, note 2 (2 035 + 2 695 + 2 172,50 + 2 820).",
      categorie: "constat",
      action: "Retenir le remis 8 222,50 (juste) ; ignorer le sous-total de la fiche.",
    },
    {
      label: "Effectif : fiche annonce 70 et 36+38 ; lu 72 lignes à payer + 39 démissionnés soldés",
      montant: null,
      ton: "warning",
      detail: "Décharge 04-17/10, note 3.",
      categorie: "a_traiter",
      action: "Clarifier avec le pointeur avant classement.",
    },
    {
      label: "3attach : libellé obscur (109,0 / 763 DH) ; ayman shaimat : jours illisibles (200 DH reproduits)",
      montant: 763,
      ton: "warning",
      detail: "Décharge 04-17/10, note 4. Forfait enregistré en charges (hors paie), jours non repris.",
      categorie: "a_traiter",
      action: "Clarifier le libellé avec le pointeur ; en attendant, jours non repris.",
    },
    {
      label: "Nouvelles avances de la fiche, déduites du remis : samih, gomar, bsoura, sekkrati, LAHMAR, maka",
      montant: 1600,
      ton: "info",
      detail: "Décharge 04-17/10, note 5 (200 + 200 + 400 + 200 + 200 + 200). Montants incluant HS et bonus.",
      categorie: "constat",
      action: "Avances déjà déduites du remis — rien à re-retenir.",
    },
    {
      label: "Entité payeuse MIYA sur la décharge — rattachement Kenitra/Chakir conservé (aucun déplacement)",
      montant: null,
      ton: "info",
      detail: "Pointage titré Kénitra, paiement MIYA : les versements restent où la fiche les a créés.",
      categorie: "en_attente",
      action: "Trancher avec la gérance si réaffectation ; en attendant, aucun déplacement.",
    },
  ];
}

const norm = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();
/**
 * Nom nettoyé pour l'appariement : retire le placeholder « - » que l'import
 * Kenitra pose comme nom de famille aux prénoms seuls (« victor - » = « victor »).
 */
function cleanName(s: string): string {
  return norm(s)
    .split(" ")
    .filter((t) => t && t !== "-")
    .join(" ");
}
/** Clé insensible à l'ordre des mots (« neaija maka » = « maka neaija »). */
function tokenKey(s: string): string {
  return cleanName(s).split(" ").filter(Boolean).sort().join(" ");
}

export interface DechargeSummary {
  firmId: string | null;
  corriges: number;
  conformes: number;
  /** Salariés créés (nom vraiment absent des fiches existantes). */
  crees: number;
  /** Versements Kenitra absents (supprimés ?) recréés aux chiffres remis. */
  recrees: number;
  ignoresDeclares: number;
  nonSalarial: number;
  introuvables: string[];
}

/**
 * Applique la décharge : corrige les versements Kenitra vers les montants REMIS.
 * Appariement : nom normalisé exact, sinon mêmes mots dans un autre ordre —
 * jamais d'approximation au-delà (un nom vraiment absent est CRÉÉ aux conventions
 * Kenitra et signalé, jamais rattaché au hasard). Idempotent (marqueur en note).
 */
export function ensureDecharge0417(s: AppState): DechargeSummary {
  const summary: DechargeSummary = {
    firmId: null, corriges: 0, conformes: 0, crees: 0, recrees: 0,
    ignoresDeclares: 0, nonSalarial: 0, introuvables: [],
  };
  const employees: Employee[] = (s.employees = s.employees ?? []);
  s.nonDeclarePayments = s.nonDeclarePayments ?? [];
  const payments = s.nonDeclarePayments;
  s.cashMovements = s.cashMovements ?? [];
  const mouvements = s.cashMovements;
  const movementIds = new Set(mouvements.map((x) => x.id));

  const chakirId = resolveChakirFirmId(s);
  const firmId = chakirId ?? "firm_chakir";
  summary.firmId = firmId;

  const p = getParams(2026);
  const fullName = (e: Employee): string => `${e.first_name} ${e.last_name}`;
  const byExact = new Map(employees.filter((e) => e.firm_id === firmId).map((e) => [cleanName(fullName(e)), e]));
  const byTokens = new Map(employees.filter((e) => e.firm_id === firmId).map((e) => [tokenKey(fullName(e)), e]));

  const findPay = (empId: string): NonDeclarePayment | undefined =>
    payments.find((x) => x.employee_id === empId && x.year === 2026 && x.month === 10 && (x.created_by ?? "").startsWith(`import-fiche-${KENITRA0417_REF}`));

  DECHARGE_ROWS.forEach((row, i) => {
    const nn = String(i + 1).padStart(2, "0");
    let emp = byExact.get(cleanName(row.nom)) ?? byTokens.get(tokenKey(row.nom));
    if (!emp) {
      const tokens = row.nom.trim().split(/\s+/);
      emp = {
        id: `emp-nd-dchg1017-${nn}`,
        firm_id: firmId,
        matricule: `ND-DCHG1017-${nn}`,
        first_name: tokens[0] ?? row.nom,
        // Nom de famille inconnu : laissé VIDE (jamais de placeholder qui casserait l'appariement).
        last_name: tokens.slice(1).join(" "),
        hire_date: "2026-10-04",
        contract_type: "CDD",
        position: "Ouvrier",
        site: "Kénitra",
        base_hourly_rate: p.smigHourly,
        monthly_hours: p.legalMonthlyHours,
        dependents: 0,
        is_active: true,
      } as Employee;
      employees.push(emp);
      byExact.set(cleanName(row.nom), emp);
      byTokens.set(tokenKey(row.nom), emp);
      summary.crees += 1;
    }
    if ((emp.cnss_number ?? "").trim()) { summary.ignoresDeclares += 1; return; }

    let pay = findPay(emp.id);
    if (!pay) {
      // Versement Kenitra absent (supprimé ?) : recréé aux chiffres remis de la décharge.
      const created = buildPayment({
        id: `ndp-dchg1017-2026-10-${nn}`,
        firm_id: firmId,
        employee_id: emp.id,
        year: 2026, month: 10,
        jours: row.jours ?? 0,
        brut_verse: row.brut,
        avance_deduite: row.avance,
        mode: "especes",
        section: row.section,
        periode: "du 04/10/2026 au 17/10/2026",
        note: `Décharge 04-17/10 v2 — ${row.section} — remis ${row.brut - row.avance} DH${row.jours == null ? " — jours illisibles sur la fiche (conservés)" : ""}. Entité payeuse MIYA (rattachement conservé).`,
        created_at: "2026-10-26T00:00:00.000Z",
        created_by: `import-decharge-${DECHARGE_REF}`,
      });
      payments.push(created);
      summary.recrees += 1;
      return;
    }
    // Déjà appliquée : rien à faire (la saisie manuelle postérieure est préservée telle quelle).
    if ((pay.note ?? "").includes("Décharge 04-17/10")) { summary.conformes += 1; return; }

    const avant = { jours: pay.jours, brut: pay.brut_verse, avance: pay.avance_deduite ?? 0 };
    const net = Math.round((row.brut - row.avance + Number.EPSILON) * 100) / 100;
    const delta = avant.jours !== (row.jours ?? avant.jours) || avant.brut !== row.brut || avant.avance !== row.avance;
    const fixed = buildPayment({
      ...pay,
      jours: row.jours ?? pay.jours,
      brut_verse: row.brut,
      avance_deduite: row.avance,
      note: `${pay.note ?? ""} | Décharge 04-17/10 v2 : remis ${net} DH${delta ? ` (pointage : ${avant.jours} j, brut ${avant.brut}, av. ${avant.avance})` : " (conforme au pointage)"}.`,
    });
    const idx = payments.findIndex((x) => x.id === pay!.id);
    payments[idx] = { ...fixed, id: pay.id, employee_id: pay.employee_id, created_by: pay.created_by };
    if (delta) summary.corriges += 1;
    else summary.conformes += 1;
  });

  // Non salarial → journal de caisse (charges, hors paie), date = fin de période
  // (date de remise non renseignée sur la décharge — noté, jamais deviné).
  const ledger: { id: string; label: string; montant: number; avance: number; note: string }[] = [
    { id: "cm-dchg1017-transport-zdegh", label: "transport zdegh (forfait transport, pas un salaire)", montant: 8400, avance: 0, note: "Forfait transport — charge, hors paie (exclu des versements comme l'import pointage)." },
    { id: "cm-dchg1017-transport-fahim", label: "fahim transport (forfait transport)", montant: 2000, avance: 400, note: "Forfait transport — charge, hors paie. Net remis 1 600 DH." },
    { id: "cm-dchg1017-3attach", label: "3attach (libellé obscur, à clarifier avec le pointeur — 109,0 / 763 DH)", montant: 763, avance: 0, note: "Libellé obscur — à clarifier avec le pointeur avant classement." },
  ];
  for (const l of ledger) {
    if (movementIds.has(l.id)) continue;
    const m: CashMovement = {
      id: l.id, firm_id: firmId, year: 2026, month: 10, date: "2026-10-17",
      sens: "out", kind: "autre", montant: l.montant - l.avance, acteur: "Khalifa / Youssef",
      mode: "especes", site: "Kénitra / Gotion",
      note: `${l.label} — date de remise non renseignée sur la décharge (fin de période par défaut).`,
      created_at: "2026-10-26T00:00:00.000Z", created_by: `import-decharge-${DECHARGE_REF}`,
    };
    mouvements.push(m);
    movementIds.add(m.id);
    summary.nonSalarial += 1;
  }
  return summary;
}
