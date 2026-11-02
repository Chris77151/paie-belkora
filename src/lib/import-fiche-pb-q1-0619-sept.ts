/**
 * Import de la fiche d'émargement N° PB-EM/QZ-2026-18 (Pépinière, Kénitra, Q1 septembre).
 *
 * SOURCE UNIQUE : `Fiche-emargement-PB-KENITRA-QZ-2026-18-du-06-09-au-19-09-2026.pdf` :
 *   - PEPINIERE BELKORA, Contribuable Personne Unique — Ahmed BELKORA
 *     (Siège Km 21 Av. Mohammed VI, Rabat ; ICE 001675636000083 · IF 40188461
 *     · RC 90688 Rabat · CNSS 9829609).
 *   - Quinzaine du 06/09/2026 au 19/09/2026 = Q1 de septembre
 *     (référentiel QUINZAINES_REELLES) ; chantier Kénitra.
 *   - 6 salariés émargés, total 7 245,00 DH vérifié terme à terme
 *     (1 500 + 1 625 + 640 + 960 + 720 + 1 800).
 *   - Colonne Avances à « — » sur toutes les lignes → avance 0 (jamais inventée).
 *   - Colonne CIN VIERGE → aucun CIN renseigné. « H / F » = code de paie (Cat.).
 *   - Lieu et date de paiement NON renseignés (pointillés) → non repris, jamais devinés.
 *
 * Rattachement 09/2026 Q1 (06–19/09). Période exacte reprise telle quelle
 * en `periode`, tag Q1.
 *
 * Idempotent : rejoué sans doublon ; ignore les déjà immatriculés CNSS (paie
 * normale). Entité seed `firm_pep`, gardée si absente (on n'importe rien sans elle).
 */
import type { AppState, Employee } from "@/data/types";
import { getParams } from "./params";
import { buildPayment, type NonDeclarePayment } from "./non-declares";
import { ndMatchKey } from "./employee-dedupe";

export const PBQ1_FICHE_REF = "PB-EM/QZ-2026-18";
export const PBQ1_FIRM_ID = "firm_pep";
export const PBQ1_YEAR = 2026;
// SEPTEMBRE Q1 : quinzaine 06/09–19/09 rattachée au mois 09/2026
// (référentiel QUINZAINES_REELLES).
export const PBQ1_MONTH = 9;
export const PBQ1_PERIODE = "du 06/09/2026 au 19/09/2026";
export const PBQ1_SITE = "Kénitra";

interface PbQ1Row {
  /** Nom EXACTEMENT comme sur la fiche (orthographe conservée). */
  nom: string;
  /** Code de paie journalier (H / F), non interprété. */
  cat: string;
  jours: number;
  /** Montant dû = net remis (avances à « — » sur toute la fiche). */
  montantDu: number;
}

export const PBQ1_ROWS: PbQ1Row[] = [
  { nom: "ALLAL ARDOUCH", cat: "H", jours: 12.0, montantDu: 1500.0 },
  { nom: "ABDERRAHMAN SEHRAOUI", cat: "H", jours: 13.0, montantDu: 1625.0 },
  { nom: "HASSNA SWAFA", cat: "F", jours: 8.0, montantDu: 640.0 },
  { nom: "FATIMA LAAMAMRA", cat: "F", jours: 12.0, montantDu: 960.0 },
  { nom: "SALIMA BEN SALEM", cat: "F", jours: 9.0, montantDu: 720.0 },
  { nom: "BADER FARES", cat: "H", jours: 14.4, montantDu: 1800.0 },
];

/** Totaux de la fiche (recomptés terme à terme, verrouillés par test) : 6 lignes, brut 7 245, avances 0, remis 7 245. */
export const PBQ1_TOTAUX = { lignes: 6, brut: 7245, avances: 0, remis: 7245 };

const empKey = (firmId: string, name: string): string => ndMatchKey(firmId, name);

export interface PbQ1ImportSummary {
  firmMissing: boolean;
  employeesAdded: number;
  employeesReused: number;
  paymentsAdded: number;
  paymentsSkippedDeclared: number;
  totalNet: number;
}

/**
 * Applique l'import sur l'état (MUTATION, comme les autres imports du store).
 * Retourne le résumé chiffré. Réexécutable sans doublon.
 */
export function ensureFichePbQ1(s: AppState): PbQ1ImportSummary {
  const summary: PbQ1ImportSummary = {
    firmMissing: false, employeesAdded: 0, employeesReused: 0,
    paymentsAdded: 0, paymentsSkippedDeclared: 0, totalNet: 0,
  };
  const employees: Employee[] = (s.employees = s.employees ?? []);
  // Ancien rattachement erroné (octobre) : purgé avant réimport en septembre Q1.
  s.nonDeclarePayments = (s.nonDeclarePayments ?? []).filter(
    (x) => !(x.created_by === `import-fiche-${PBQ1_FICHE_REF}` && (x.month !== 9 || x.year !== PBQ1_YEAR)),
  );
  const payments: NonDeclarePayment[] = s.nonDeclarePayments;

  if (!(s.firms ?? []).some((f) => f.id === PBQ1_FIRM_ID)) {
    summary.firmMissing = true; // entité absente : on n'importe rien, sans rien inventer
    return summary;
  }

  const p = getParams(PBQ1_YEAR);
  const hourlyRate = p.smigHourly; // préremplissage SMIG, comme la création manuelle
  const keyOf = (name: string): string => ndMatchKey(PBQ1_FIRM_ID, name);

  const byKey = new Map(
    employees.filter((e) => e.firm_id === PBQ1_FIRM_ID).map((e) => [keyOf(`${e.first_name} ${e.last_name}`), e]),
  );
  const paymentIds = new Set(payments.map((x) => x.id));

  PBQ1_ROWS.forEach((row, i) => {
    const nn = String(i + 1).padStart(2, "0");
    const tokens = row.nom.trim().split(/\s+/);
    const firstName = tokens[0] ?? row.nom;
    // Nom de famille inconnu : laissé VIDE (jamais de placeholder « - » qui casserait l'appariement).
    const lastName = tokens.slice(1).join(" ");

    let emp = byKey.get(keyOf(row.nom));
    if (!emp) {
      emp = {
        id: `emp-nd-pb09-${nn}`,
        firm_id: PBQ1_FIRM_ID,
        matricule: `ND-PB09-${nn}`,
        first_name: firstName,
        last_name: lastName,
        // CIN : colonne vierge sur la fiche → non renseigné (jamais inventé).
        hire_date: "2026-09-06",
        contract_type: "CDD",
        position: "Ouvrier",
        site: PBQ1_SITE,
        base_hourly_rate: hourlyRate,
        monthly_hours: p.legalMonthlyHours,
        dependents: 0,
        is_active: true,
      } as Employee;
      employees.push(emp);
      byKey.set(keyOf(row.nom), emp);
      summary.employeesAdded += 1;
    } else {
      summary.employeesReused += 1;
    }

    if ((emp.cnss_number ?? "").trim()) {
      summary.paymentsSkippedDeclared += 1; // déjà immatriculé → paie normale
      return;
    }

    const payId = `ndp-pb-2026-09-${nn}`;
    if (paymentIds.has(payId)) return;
    const pay = buildPayment({
      id: payId,
      firm_id: PBQ1_FIRM_ID,
      employee_id: emp.id,
      year: PBQ1_YEAR,
      month: PBQ1_MONTH,
      quinzaine: "Q1",
      periode: PBQ1_PERIODE,
      jours: row.jours,
      brut_verse: row.montantDu,
      avance_deduite: 0, // colonne « Avances » à « — » sur toute la fiche
      mode: "especes",
      note: `Fiche ${PBQ1_FICHE_REF} — quinzaine 06/09/2026–19/09/2026, Q1 septembre (enregistré en 09/2026) — Cat. ${row.cat} — ${PBQ1_SITE} (lieu/date de paiement non renseignés sur la fiche)`,
      created_at: "2026-09-20T00:00:00.000Z",
      created_by: `import-fiche-${PBQ1_FICHE_REF}`,
    });
    payments.push(pay);
    paymentIds.add(payId);
    summary.paymentsAdded += 1;
    summary.totalNet = Math.round((summary.totalNet + pay.net_verse + Number.EPSILON) * 100) / 100;
  });

  return summary;
}
