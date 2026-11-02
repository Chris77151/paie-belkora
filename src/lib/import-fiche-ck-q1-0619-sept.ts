/**
 * Import de la fiche d'émargement N° CK-EM/QZ-2026-18 (CHAKIR, Kénitra, Q1 septembre).
 *
 * SOURCE UNIQUE : `Fiche-emargement-CK-KENITRA-QZ-2026-18-du-06-09-au-19-09-2026.pdf` :
 *   - BELKORA CHAKIR, Contribuable Personne Unique — Chakir BELKORA
 *     (Siège Douar El Hancha, Groupe Ftihat, Sidi Taïbi, Kénitra ;
 *     ICE/IF/RC vierges — pointillés — CNSS 5776458).
 *   - Quinzaine du 06/09/2026 au 19/09/2026 = Q1 de septembre
 *     (référentiel QUINZAINES_REELLES) ; chantier Kénitra.
 *   - 3 salariés émargés, total 4 825,00 DH vérifié terme à terme
 *     (1 375 + 1 775 + 1 675).
 *   - Colonne Avances à « — » sur toutes les lignes → avance 0 (jamais inventée).
 *   - Colonne CIN VIERGE → aucun CIN renseigné. « H / F » = code de paie (Cat.).
 *   - Lieu et date de paiement NON renseignés (pointillés) → non repris, jamais devinés.
 *
 * Rattachement 09/2026 Q1 (06–19/09). Période exacte reprise telle quelle
 * en `periode`, tag Q1.
 *
 * Idempotent : rejoué sans doublon (salarié apparié par nom normalisé + société,
 * versement par id déterministe). Un salarié déjà immatriculé CNSS est IGNORÉ
 * (paie normale, étanchéité). Entité CHAKIR réutilisée si elle existe, sinon
 * créée depuis les mentions exactes de la fiche.
 */
import type { AppState, Employee } from "@/data/types";
import { getParams } from "./params";
import { buildPayment, type NonDeclarePayment } from "./non-declares";
import { ndMatchKey } from "./employee-dedupe";
import { resolveChakirFirmId, ensureChakirFirm } from "./import-fiche-chakir";

export const CKQ1_FICHE_REF = "CK-EM/QZ-2026-18";
export const CKQ1_YEAR = 2026;
// SEPTEMBRE Q1 : quinzaine 06/09–19/09 rattachée au mois 09/2026
// (référentiel QUINZAINES_REELLES).
export const CKQ1_MONTH = 9;
export const CKQ1_PERIODE = "du 06/09/2026 au 19/09/2026";
export const CKQ1_SITE = "Kénitra";

interface CkQ1Row {
  /** Nom EXACTEMENT comme sur la fiche (orthographe conservée). */
  nom: string;
  /** Code de paie journalier (H / F), non interprété. */
  cat: string;
  jours: number;
  /** Montant dû = net remis (avances à « — » sur toute la fiche). */
  montantDu: number;
}

export const CKQ1_ROWS: CkQ1Row[] = [
  { nom: "RACHID CHALH", cat: "H", jours: 11.0, montantDu: 1375.0 },
  { nom: "BRAHIM GNI", cat: "H", jours: 13.0, montantDu: 1775.0 },
  { nom: "BRAHIM SWAFA", cat: "H", jours: 11.0, montantDu: 1675.0 },
];

/** Totaux de la fiche (recomptés terme à terme, verrouillés par test) : 3 lignes, brut 4 825, avances 0, remis 4 825. */
export const CKQ1_TOTAUX = { lignes: 3, brut: 4825, avances: 0, remis: 4825 };

export interface CkQ1ImportSummary {
  firmId: string | null;
  firmCreated: boolean;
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
export function ensureFicheCkQ1(s: AppState): CkQ1ImportSummary {
  const summary: CkQ1ImportSummary = {
    firmId: null, firmCreated: false, employeesAdded: 0, employeesReused: 0,
    paymentsAdded: 0, paymentsSkippedDeclared: 0, totalNet: 0,
  };
  const employees: Employee[] = (s.employees = s.employees ?? []);
  // Ancien rattachement erroné (octobre) : purgé avant réimport en septembre Q1.
  s.nonDeclarePayments = (s.nonDeclarePayments ?? []).filter(
    (x) => !(x.created_by === `import-fiche-${CKQ1_FICHE_REF}` && (x.month !== 9 || x.year !== CKQ1_YEAR)),
  );
  const payments: NonDeclarePayment[] = s.nonDeclarePayments;

  const existing = resolveChakirFirmId(s);
  let firmId: string;
  if (existing) { firmId = existing; }
  else {
    const created = ensureChakirFirm(s);
    firmId = created.id;
    summary.firmCreated = created.created;
  }
  summary.firmId = firmId;

  const p = getParams(CKQ1_YEAR);
  const hourlyRate = p.smigHourly; // préremplissage SMIG, comme la création manuelle
  const keyOf = (name: string): string => ndMatchKey(firmId, name);

  const byKey = new Map(
    employees.filter((e) => e.firm_id === firmId).map((e) => [keyOf(`${e.first_name} ${e.last_name}`), e]),
  );
  const paymentIds = new Set(payments.map((x) => x.id));

  CKQ1_ROWS.forEach((row, i) => {
    const nn = String(i + 1).padStart(2, "0");
    const tokens = row.nom.trim().split(/\s+/);
    const firstName = tokens[0] ?? row.nom;
    // Nom de famille inconnu : laissé VIDE (jamais de placeholder « - » qui casserait l'appariement).
    const lastName = tokens.slice(1).join(" ");

    let emp = byKey.get(keyOf(row.nom));
    if (!emp) {
      emp = {
        id: `emp-nd-ck09-${nn}`,
        firm_id: firmId,
        matricule: `ND-CK09-${nn}`,
        first_name: firstName,
        last_name: lastName,
        // CIN : colonne vierge sur la fiche → non renseigné (jamais inventé).
        hire_date: "2026-09-06",
        contract_type: "CDD",
        position: "Ouvrier",
        site: CKQ1_SITE,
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

    const payId = `ndp-ck-2026-09-${nn}`;
    if (paymentIds.has(payId)) return;
    const pay = buildPayment({
      id: payId,
      firm_id: firmId,
      employee_id: emp.id,
      year: CKQ1_YEAR,
      month: CKQ1_MONTH,
      quinzaine: "Q1",
      periode: CKQ1_PERIODE,
      jours: row.jours,
      brut_verse: row.montantDu,
      avance_deduite: 0, // colonne « Avances » à « — » sur toute la fiche
      mode: "especes",
      note: `Fiche ${CKQ1_FICHE_REF} — quinzaine 06/09/2026–19/09/2026, Q1 septembre (enregistré en 09/2026) — Cat. ${row.cat} — ${CKQ1_SITE} (lieu/date de paiement non renseignés sur la fiche)`,
      created_at: "2026-09-20T00:00:00.000Z",
      created_by: `import-fiche-${CKQ1_FICHE_REF}`,
    });
    payments.push(pay);
    paymentIds.add(payId);
    summary.paymentsAdded += 1;
    summary.totalNet = Math.round((summary.totalNet + pay.net_verse + Number.EPSILON) * 100) / 100;
  });

  return summary;
}
