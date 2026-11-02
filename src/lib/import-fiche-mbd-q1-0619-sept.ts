/**
 * Import de la fiche d'émargement N° MBD-EM/QZ-2026-18 (MIYA, Kénitra, Q1 septembre).
 *
 * SOURCE UNIQUE : `Fiche-emargement-MBD-KENITRA-QZ-2026-18-du-06-09-au-19-09-2026.pdf` :
 *   - MIYA BELKORA DESIGN SARL AU (ICE 002811161000086 · IF 50276102 · TP 26101036
 *     · RC 133051 Témara · CNSS 2615838).
 *   - Quinzaine du 06/09/2026 au 19/09/2026 = Q1 de septembre
 *     (référentiel QUINZAINES_REELLES) ; chantier Kénitra.
 *   - 34 salariés émargés, total 34 620,00 DH vérifié terme à terme.
 *   - Colonne Avances à « — » sur toutes les lignes → avance 0 (jamais inventée).
 *   - Colonne CIN VIERGE → aucun CIN renseigné. « H / F » = code de paie (Cat.).
 *   - Lieu et date de paiement NON renseignés (pointillés) → non repris, jamais devinés.
 *
 * Rattachement 09/2026 Q1 (06–19/09). Période exacte reprise telle quelle
 * en `periode`, tag Q1.
 *
 * Idempotent : rejoué sans doublon (salarié apparié par nom normalisé + société,
 * versement par id déterministe). Un salarié déjà immatriculé CNSS est IGNORÉ
 * (paie normale, étanchéité).
 */
import type { AppState, Employee } from "@/data/types";
import { getParams } from "./params";
import { buildPayment, type NonDeclarePayment } from "./non-declares";
import { ndMatchKey } from "./employee-dedupe";

export const MBDQ1_FICHE_REF = "MBD-EM/QZ-2026-18";
export const MBDQ1_FIRM_ID = "firm_miya";
export const MBDQ1_YEAR = 2026;
// SEPTEMBRE Q1 : quinzaine 06/09–19/09 rattachée au mois 09/2026
// (référentiel QUINZAINES_REELLES).
export const MBDQ1_MONTH = 9;
export const MBDQ1_PERIODE = "du 06/09/2026 au 19/09/2026";
export const MBDQ1_SITE = "Kénitra";

interface MbdQ1Row {
  /** Nom EXACTEMENT comme sur la fiche (orthographe conservée). */
  nom: string;
  /** Code de paie journalier (H / F), non interprété. */
  cat: string;
  jours: number;
  /** Montant dû = net remis (avances à « — » sur toute la fiche). */
  montantDu: number;
}

export const MBDQ1_ROWS: MbdQ1Row[] = [
  { nom: "AZIZ CHLIMA", cat: "H", jours: 12.0, montantDu: 150.0 },
  { nom: "BRAHIM SAMIH", cat: "H", jours: 13.2, montantDu: 1650.0 },
  { nom: "MOHAMED EL ABDI", cat: "H", jours: 9.0, montantDu: 1125.0 },
  { nom: "KARIM FAYTH", cat: "H", jours: 11.0, montantDu: 1375.0 },
  { nom: "JILALI KHARIM", cat: "H", jours: 11.0, montantDu: 1375.0 },
  { nom: "HASSAN NEAIJA", cat: "H", jours: 12.0, montantDu: 1620.0 },
  { nom: "MOHAMED HAILAM", cat: "H", jours: 5.0, montantDu: 675.0 },
  { nom: "BENACHER DEROUICH", cat: "H", jours: 12.0, montantDu: 1620.0 },
  { nom: "ABDESSALAM FLIOU", cat: "H", jours: 13.0, montantDu: 1755.0 },
  { nom: "JILALI SWAFA", cat: "H", jours: 11.0, montantDu: 2125.0 },
  { nom: "BADER SALAOUA", cat: "H", jours: 5.0, montantDu: 700.0 },
  { nom: "AYMEN SHAIMAT", cat: "H", jours: 5.0, montantDu: 700.0 },
  { nom: "OTMAN GOMAR", cat: "H", jours: 11.0, montantDu: 2125.0 },
  { nom: "SOUFIANE KADIRI", cat: "H", jours: 4.0, montantDu: 500.0 },
  { nom: "SAID AMARI", cat: "H", jours: 3.0, montantDu: 375.0 },
  { nom: "DRISS SHAIMAT", cat: "H", jours: 10.0, montantDu: 2000.0 },
  { nom: "MILOUD ELBAHRI", cat: "H", jours: 12.0, montantDu: 1950.0 },
  { nom: "MOHAMED BOURZAMA", cat: "H", jours: 8.0, montantDu: 1600.0 },
  { nom: "RACHID DEKNI", cat: "H", jours: 11.0, montantDu: 2125.0 },
  { nom: "HAMZA BSOURA", cat: "H", jours: 4.0, montantDu: 625.0 },
  { nom: "AHMED SHAIMAT", cat: "H", jours: 4.0, montantDu: 575.0 },
  { nom: "AHMED BSOURA", cat: "H", jours: 12.0, montantDu: 2125.0 },
  { nom: "AMMAR AOUICHATE", cat: "H", jours: 2.0, montantDu: 250.0 },
  { nom: "ABDELOUAHED SHAIMAT", cat: "H", jours: 5.0, montantDu: 700.0 },
  { nom: "MOHAMED SOIFA", cat: "H", jours: 5.0, montantDu: 625.0 },
  { nom: "BILAL AMMARI", cat: "H", jours: 2.0, montantDu: 250.0 },
  { nom: "YOUNES EL KADIRI", cat: "H", jours: 5.0, montantDu: 625.0 },
  { nom: "TAREK MREMDA", cat: "H", jours: 5.0, montantDu: 625.0 },
  { nom: "OUSSAMA SHAIMAT", cat: "H", jours: 4.0, montantDu: 550.0 },
  { nom: "ANAS BENJEDID", cat: "H", jours: 6.0, montantDu: 750.0 },
  { nom: "JAWAD BSOURA", cat: "H", jours: 4.0, montantDu: 500.0 },
  { nom: "AYOUB MAITI", cat: "H", jours: 3.0, montantDu: 375.0 },
  { nom: "JILALI BOURZAMA", cat: "H", jours: 2.0, montantDu: 250.0 },
  { nom: "ANAS GOUMARA", cat: "H", jours: 2.0, montantDu: 250.0 },
];

/** Totaux de la fiche (recomptés terme à terme, verrouillés par test) : 34 lignes, brut 34 620, avances 0, remis 34 620. */
export const MBDQ1_TOTAUX = { lignes: 34, brut: 34620, avances: 0, remis: 34620 };

const empKey = (firmId: string, name: string): string => ndMatchKey(firmId, name);

export interface MbdQ1ImportSummary {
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
export function ensureFicheMbdQ1(s: AppState): MbdQ1ImportSummary {
  const summary: MbdQ1ImportSummary = {
    employeesAdded: 0, employeesReused: 0, paymentsAdded: 0, paymentsSkippedDeclared: 0, totalNet: 0,
  };
  const employees: Employee[] = (s.employees = s.employees ?? []);
  // Ancien rattachement erroné (octobre) : purgé avant réimport en septembre Q1.
  s.nonDeclarePayments = (s.nonDeclarePayments ?? []).filter(
    (x) => !(x.created_by === `import-fiche-${MBDQ1_FICHE_REF}` && (x.month !== 9 || x.year !== MBDQ1_YEAR)),
  );
  const payments: NonDeclarePayment[] = s.nonDeclarePayments;
  // Garde-fou : sans l'entité MIYA, aucun rattachement possible — on n'importe rien.
  if (!(s.firms ?? []).some((f) => f.id === MBDQ1_FIRM_ID)) return summary;

  const p = getParams(MBDQ1_YEAR);
  const hourlyRate = p.smigHourly; // préremplissage SMIG, comme la création manuelle

  const byKey = new Map(employees.filter((e) => e.firm_id === MBDQ1_FIRM_ID).map((e) => [empKey(MBDQ1_FIRM_ID, `${e.first_name} ${e.last_name}`), e]));
  const paymentIds = new Set(payments.map((x) => x.id));

  MBDQ1_ROWS.forEach((row, i) => {
    const nn = String(i + 1).padStart(2, "0");
    const tokens = row.nom.trim().split(/\s+/);
    const firstName = tokens[0] ?? row.nom;
    // Nom de famille inconnu : laissé VIDE (jamais de placeholder « - » qui casserait l'appariement).
    const lastName = tokens.slice(1).join(" ");
    const key = empKey(MBDQ1_FIRM_ID, row.nom);

    let emp = byKey.get(key);
    if (!emp) {
      emp = {
        id: `emp-nd-mbd09-${nn}`,
        firm_id: MBDQ1_FIRM_ID,
        matricule: `ND-MBD09-${nn}`,
        first_name: firstName,
        last_name: lastName,
        // CIN : colonne vierge sur la fiche → non renseigné (jamais inventé).
        hire_date: "2026-09-06",
        contract_type: "CDD",
        position: "Ouvrier",
        site: MBDQ1_SITE,
        base_hourly_rate: hourlyRate,
        monthly_hours: p.legalMonthlyHours,
        dependents: 0,
        is_active: true,
      } as Employee;
      employees.push(emp);
      byKey.set(key, emp);
      summary.employeesAdded += 1;
    } else {
      summary.employeesReused += 1;
    }

    // Déjà immatriculé entre-temps → paie normale, pas de versement interne.
    if ((emp.cnss_number ?? "").trim()) {
      summary.paymentsSkippedDeclared += 1;
      return;
    }

    const payId = `ndp-mbd-2026-09-${nn}`;
    if (paymentIds.has(payId)) return;
    const pay: NonDeclarePayment = buildPayment({
      id: payId,
      firm_id: MBDQ1_FIRM_ID,
      employee_id: emp.id,
      year: MBDQ1_YEAR,
      month: MBDQ1_MONTH,
      quinzaine: "Q1",
      periode: MBDQ1_PERIODE,
      jours: row.jours,
      brut_verse: row.montantDu,
      avance_deduite: 0, // colonne « Avances » à « — » sur toute la fiche
      mode: "especes",
      note: `Fiche ${MBDQ1_FICHE_REF} — quinzaine 06/09/2026–19/09/2026, Q1 septembre (enregistré en 09/2026) — Cat. ${row.cat} — ${MBDQ1_SITE} (lieu/date de paiement non renseignés sur la fiche)`,
      created_at: "2026-09-20T00:00:00.000Z",
      created_by: `import-fiche-${MBDQ1_FICHE_REF}`,
    });
    payments.push(pay);
    paymentIds.add(payId);
    summary.paymentsAdded += 1;
    summary.totalNet = Math.round((summary.totalNet + pay.net_verse + Number.EPSILON) * 100) / 100;
  });

  return summary;
}
