/**
 * Import de la fiche d'émargement N° 12/EM-2026-10 (Pépinière, Sidi Yahya).
 *
 * SOURCE UNIQUE : `c:\Users\Hp\Downloads\Fiche_Emargement_Pepiniere_20-09-2026_03-10-2026.pdf`
 *   - PEPINIERE BELKORA (CPU — Ahmed BELKORA), CNSS 9829609.
 *   - Chantier « Travaux exterieur - Sidi Yahya », lieu Sidi Yahya.
 *   - Quinzaine du 20/09/2026 au 03/10/2026, paiement en espèces le 05/10/2026.
 *   - 50 OUVRIERS payés : net total 41 748,00 DH
 *       = 4 862,50 (OUVRIERS D) + 15 043,50 (OUVRIERS N.D) + 21 842,00 (OUVRIERS SIDI YAHYA) ✓.
 *     Seule avance : Aziz chlima (dû 1 825 − avance 1 500 = net 325).
 *   - 13 lignes à « Néant — aucun jour pointé » (AUCUN versement, non importées en paie).
 *   - Colonne CIN VIERGE → aucun CIN renseigné. « H / F » = code de paie (Cat.).
 *   - Sections D / N.D reprises en note, NON interprétées.
 *
 * PRINCIPE DE RÉALITÉ (skill emargement-realite) : les 50 lignes payées
 * reprennent EXACTEMENT, ligne à ligne, les deux autres fiches de la même
 * quinzaine — 17 CHAKIR (`import-fiche-chakir.ts`) + 33 MIYA
 * (`import-fiche-sidi-yahya.ts`), mêmes noms normalisés, mêmes jours, mêmes
 * montants. Un même humain ne peut émarger deux fois la même période pour le
 * même travail (12,3 j + 12,3 j > 14 j de quinzaine — impossible). Les
 * preuves photos du 28-10-2026 couvrent Q1 + Q2 CHAKIR/MIYA, sans la fiche
 * Pépinière Q2 ; le site Pépinière (Sidi Yahya) incluant des ouvriers pointés
 * à Kénitra est incohérent. Le vrai paiement est donc CHAKIR (Kénitra) +
 * MIYA (Sidi Yahya) ; la fiche Pépinière Q2 est une CONSOLIDATION de caisse,
 * pas un second paiement. Cet import DÉTECTE chaque doublon inter-entités
 * (nom normalisé + période exacte + brut + avance) déjà payé ailleurs et
 * l'IGNORE (`paymentsSkippedDuplicate`), sans jamais créer de salarié
 * doublon. Isolé (sans CHAKIR/MIYA), il importe normalement (aucun doublon
 * à détecter) ; dans l'app complète (`migrate` : Sidi Yahya puis Chakir
 * puis Pépinière), il ajoute 0 et signale 50 doublons.
 *
 * HYPOTHÈSES EXPLICITES : rattachement 09/2026 Q2 — la quinzaine 20/09–03/10 EST
 * la Q2 de septembre (référentiel QUINZAINES_REELLES) ; embauche 20/09/2026,
 * CDD ; taux prérempli SMIG (le réel payé vit dans le versement).
 * Entité seed `firm_pep`, gardée si absente.
 *
 * Idempotent : rejoué sans doublon ; ignore les déjà immatriculés CNSS (paie normale).
 */
import type { AppState, Employee } from "@/data/types";
import { getParams } from "./params";
import { buildPayment, type NonDeclarePayment } from "./non-declares";
import { ndMatchKey } from "./employee-dedupe";
import { CHAKIR_PAID_ROWS } from "./import-fiche-chakir";
import { FICHE_PAID_ROWS as MIYA_PAID_ROWS } from "./import-fiche-sidi-yahya";

export const PEP_FICHE_REF = "12/EM-2026-10";
export const PEP_FIRM_ID = "firm_pep";
export const PEP_YEAR = 2026;
// SEPTEMBRE Q2 : quinzaine 20/09–03/10 rattachée au mois 09/2026
// (référentiel QUINZAINES_REELLES ; paiement 05/10/2026, période exacte en note).
export const PEP_MONTH = 9;
export const PEP_SITE = "Sidi Yahya";
export const PEP_CHANTIER = "Travaux exterieur - Sidi Yahya";
export const PEP_PAID_AT = "2026-10-05";

interface PepRow {
  name: string;
  cat: string;
  section: string;
  jours: number;
  montantDu: number;
  avance: number;
}

/** 50 lignes payées : 17 CHAKIR (D + N.D) puis 33 MIYA (SIDI YAHYA). */
export const PEP_PAID_ROWS: PepRow[] = [
  ...CHAKIR_PAID_ROWS.map((r) => ({
    name: r.name, cat: r.cat, section: r.section,
    jours: r.jours, montantDu: r.montantDu, avance: r.avance,
  })),
  ...MIYA_PAID_ROWS.map((r) => ({
    name: r.name, cat: r.cat, section: "OUVRIERS SIDI YAHYA",
    jours: r.jours, montantDu: r.montantDu, avance: 0,
  })),
];

export const PEP_NET_TOTAL = 41748;
export const PEP_BRUT_TOTAL = 43248;

export interface PepImportSummary {
  firmMissing: boolean;
  employeesAdded: number;
  employeesReused: number;
  paymentsAdded: number;
  paymentsSkippedDeclared: number;
  /** Doublons inter-entités ignorés (déjà payés CHAKIR/MIYA même période/montant). */
  paymentsSkippedDuplicate: number;
  totalNet: number;
}

/** Normalisation nom sans entité (même règle que ndMatchKey, sans le préfixe firm). */
function normName(fullName: string): string {
  return fullName
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z\s]/g, " ")
    .split(" ").filter(Boolean).join(" ");
}

/** Clé de réalité : humain + période exacte + montants (jamais l'entité). */
function realityKey(name: string, periode: string, brut: number, avance: number): string {
  return `${normName(name)}::${periode.trim()}::${brut}::${avance}`;
}

/** Applique l'import sur l'état (MUTATION idempotente, comme les autres backfills). */
export function ensureFicheEmargementPepiniere(s: AppState): PepImportSummary {
  const summary: PepImportSummary = {
    firmMissing: false, employeesAdded: 0, employeesReused: 0,
    paymentsAdded: 0, paymentsSkippedDeclared: 0, paymentsSkippedDuplicate: 0, totalNet: 0,
  };
  const employees: Employee[] = (s.employees = s.employees ?? []);
  // Correction 10→09/2026 : purge des versements d'octobre (ancien rattachement)
  // avant réimport en septembre, mois de la quinzaine 20/09–03/10.
  s.nonDeclarePayments = (s.nonDeclarePayments ?? []).filter(
    (x) => !(x.created_by === `import-fiche-${PEP_FICHE_REF}` && x.month === 10 && x.year === PEP_YEAR),
  );
  // Réalité (skill emargement-realite) : purge des doublons historiques —
  // tout versement Pépinière Q2 déjà payé ailleurs (CHAKIR/MIYA, même humain,
  // même période exacte, mêmes montants) est SUPPRIMÉ, car un même travail
  // ne peut être payé deux fois. Idempotent : second passage = 0 purge.
  {
    const empById = new Map((s.employees ?? []).map((e) => [e.id, e]));
    const otherKeys = new Set<string>();
    for (const x of s.nonDeclarePayments ?? []) {
      if (x.firm_id === PEP_FIRM_ID) continue;
      if ((x.periode ?? "").trim() !== "du 20/09/2026 au 03/10/2026") continue;
      const e = empById.get(x.employee_id);
      const full = e ? `${e.first_name} ${e.last_name}` : "";
      if (!normName(full)) continue;
      otherKeys.add(realityKey(full, x.periode ?? "", x.brut_verse ?? 0, x.avance_deduite ?? 0));
    }
    if (otherKeys.size) {
      const before = (s.nonDeclarePayments ?? []).length;
      s.nonDeclarePayments = (s.nonDeclarePayments ?? []).filter((x) => {
        if (x.firm_id !== PEP_FIRM_ID) return true;
        if ((x.periode ?? "").trim() !== "du 20/09/2026 au 03/10/2026") return true;
        const e = empById.get(x.employee_id);
        const full = e ? `${e.first_name} ${e.last_name}` : "";
        if (!normName(full)) return true;
        const k = realityKey(full, x.periode ?? "", x.brut_verse ?? 0, x.avance_deduite ?? 0);
        return !otherKeys.has(k);
      });
      void before;
    }
  }
  const payments: NonDeclarePayment[] = s.nonDeclarePayments;

  if (!(s.firms ?? []).some((f) => f.id === PEP_FIRM_ID)) {
    summary.firmMissing = true; // entité absente : on n'importe rien, sans rien inventer
    return summary;
  }

  const p = getParams(PEP_YEAR);
  const hourlyRate = p.smigHourly; // préremplissage SMIG, comme la création manuelle
  const keyOf = (name: string): string => ndMatchKey(PEP_FIRM_ID, name);

  const byKey = new Map(
    employees.filter((e) => e.firm_id === PEP_FIRM_ID).map((e) => [keyOf(`${e.first_name} ${e.last_name}`), e]),
  );
  const paymentIds = new Set(payments.map((x) => x.id));
  // Clés déjà payées hors Pépinière (CHAKIR + MIYA, même quinzaine) —
  // construites UNE fois avant la boucle (ne bougent pas pendant l'import).
  const paidElsewhere = new Set<string>();
  {
    const empById = new Map(employees.map((e) => [e.id, e]));
    for (const x of payments) {
      if (x.firm_id === PEP_FIRM_ID) continue;
      if ((x.periode ?? "").trim() !== "du 20/09/2026 au 03/10/2026") continue;
      const e = empById.get(x.employee_id);
      const full = e ? `${e.first_name} ${e.last_name}` : "";
      if (!normName(full)) continue;
      paidElsewhere.add(realityKey(full, x.periode ?? "", x.brut_verse ?? 0, x.avance_deduite ?? 0));
    }
  }

  PEP_PAID_ROWS.forEach((row, i) => {
    const nn = String(i + 1).padStart(2, "0");
    // Réalité : même humain, même période, mêmes montants déjà payé ailleurs
    // (CHAKIR/MIYA) → doublon inter-entités, JAMAIS re-payé ici.
    const rk = realityKey(row.name, "du 20/09/2026 au 03/10/2026", row.montantDu, row.avance);
    if (paidElsewhere.has(rk)) {
      summary.paymentsSkippedDuplicate += 1;
      return;
    }
    const tokens = row.name.trim().split(/\s+/);
    const firstName = tokens[0] ?? row.name;
    // Nom de famille inconnu : laissé VIDE (jamais de placeholder qui casserait l'appariement).
    const lastName = tokens.slice(1).join(" ");

    let emp = byKey.get(keyOf(row.name));
    if (!emp) {
      emp = {
        id: `emp-nd-pep-${nn}`,
        firm_id: PEP_FIRM_ID,
        matricule: `ND-PEP-${nn}`,
        first_name: firstName,
        last_name: lastName,
        // CIN : colonne vierge sur la fiche → non renseigné (jamais inventé).
        hire_date: "2026-09-20",
        contract_type: "CDD",
        position: "Ouvrier",
        site: PEP_SITE,
        base_hourly_rate: hourlyRate,
        monthly_hours: p.legalMonthlyHours,
        dependents: 0,
        is_active: true,
      } as Employee;
      employees.push(emp);
      byKey.set(keyOf(row.name), emp);
      summary.employeesAdded += 1;
    } else {
      summary.employeesReused += 1;
    }

    if ((emp.cnss_number ?? "").trim()) {
      summary.paymentsSkippedDeclared += 1; // déjà immatriculé → paie normale
      return;
    }

    const payId = `ndp-pep-2026-09-${nn}`;
    if (paymentIds.has(payId)) return;
    const pay = buildPayment({
      id: payId,
      firm_id: PEP_FIRM_ID,
      employee_id: emp.id,
      year: PEP_YEAR,
      month: PEP_MONTH,
      quinzaine: "Q2",
      periode: "du 20/09/2026 au 03/10/2026",
      jours: row.jours,
      brut_verse: row.montantDu,
      avance_deduite: row.avance,
      mode: "especes",
      section: row.section,
      note: `Fiche ${PEP_FICHE_REF} — ${row.section} — quinzaine 20/09/2026–03/10/2026, Q2 septembre (payé le 05/10/2026, enregistré en 09/2026) — Cat. ${row.cat} — ${PEP_SITE} / ${PEP_CHANTIER}`,
      created_at: `${PEP_PAID_AT}T00:00:00.000Z`,
      created_by: `import-fiche-${PEP_FICHE_REF}`,
    });
    payments.push(pay);
    paymentIds.add(payId);
    summary.paymentsAdded += 1;
    summary.totalNet = Math.round((summary.totalNet + pay.net_verse + Number.EPSILON) * 100) / 100;
  });

  return summary;
}
