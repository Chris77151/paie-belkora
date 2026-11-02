/**
 * Dossier de caisse d'octobre 2026 — vagues Youssef (21-22/10) + lot Wafacash (23/10).
 *
 * SOURCE UNIQUE : messages Nihad du 26/10/2026 + montants transmis :
 *   - Fonds initial (alimentation à Khalifa) : 62 000 (21/10/2026).
 *   - Paiements par Youssef (Pépinière et Gotion) : 32 100 le 21/10/2026
 *     et 44 895 le 22/10/2026 (total 76 995).
 *   - Montant complété par Khalifa : 14 995 (62 000 + 14 995 = 76 995 ✓).
 *   - Wafacash à Mostafa le 23/10/2026 à 13:31 : 21 700 envoyés,
 *     21 870,09 payés par Khalifa (frais 170,09 = charge, hors paie).
 *   - Liste de 14 ouvriers couverte par le transfert : total 21 659,50
 *     (reliquat 40,50 DH chez Mostafa, à justifier).
 *   - 3 licenciés ayant reçu leur solde intégral : Hanane Lhmar, Mohamed
 *     Sekrati, Mohamed Naaija (sortie 23/10/2026).
 *   - Nihad a réalimenté en espèces ; Mariyam a alimenté la caisse ayant
 *     permis le remboursement d'Abderrahim (avances aux journaliers payés
 *     à l'objectif) — MONTANTS NON TRANSMIS : [À COMPLÉTER], jamais 0.
 *
 * Intégration (zéro invention) :
 *   - les 14 versements sont rattachés aux salariés EXISTANTS (Miya, Chakir,
 *     Pépinière) par correspondance de noms vérifiée (`caisse-bilan.ts`) ;
 *     un salarié déjà immatriculé CNSS est IGNORÉ ici (paie normale) et
 *     versé à la liste « STC à calculer » ;
 *   - les 3 licenciés non déclarés sortent le 23/10/2026 (exit_date +
 *     exit_reason, solde intégral versé) ; pour un déclaré, aucun STC
 *     n'est figé ici — il se calcule au volet Sorties/STC ;
 *   - les flux de fonds vivent dans `CashMovement` (journal de caisse),
 *     les versements par salarié dans `NonDeclarePayment`.
 *
 * Idempotent : rejoué sans doublon (ids déterministes `cm-`/`ndp-caisse-*`).
 */
import type { AppState, CashMovement, Employee } from "@/data/types";
import { getParams } from "./params";
import { buildPayment, type NonDeclarePayment } from "./non-declares";
import { resolveChakirFirmId } from "./import-fiche-chakir";
import {
  CAISSE_MONTH,
  CAISSE_YEAR,
  NIHAD_ROWS,
  matchExistant,
} from "./caisse-bilan";

export const CAISSE_REF = "CAISSE-2026-10-YOUSSEF-WAFACASH";
export const CAISSE_TAG = `import-caisse-${CAISSE_REF}`;
export const CAISSE_SORTIE_DATE = "2026-10-23";

export interface CaisseImportSummary {
  firmIds: string[];
  employeesAdded: number;
  employeesReused: number;
  paymentsAdded: number;
  paymentsSkippedDeclared: number;
  /** Salariés déclarés (CNSS) concernés : STC à calculer au volet Sorties/STC. */
  stcRequis: { name: string; firm_id: string; employee_id: string }[];
  /** Noms retrouvés dans plusieurs entités (rattachement prioritaire documenté). */
  conflits: { name: string; firmIds: string[] }[];
  sortiesMarquees: number;
  mouvementsAdded: number;
  mouvementsSkipped: number;
  totalNet: number;
}

const norm = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();

function splitName(full: string): { first: string; last: string } {
  const tokens = full.trim().split(/\s+/);
  // Nom de famille inconnu : laissé VIDE (jamais de placeholder qui casserait l'appariement).
  return { first: tokens[0] ?? full, last: tokens.slice(1).join(" ") };
}

/** Applique le dossier de caisse sur l'état (MUTATION idempotente). */
export function ensureCaisseOctobre2026(s: AppState): CaisseImportSummary {
  const summary: CaisseImportSummary = {
    firmIds: [], employeesAdded: 0, employeesReused: 0,
    paymentsAdded: 0, paymentsSkippedDeclared: 0, stcRequis: [], conflits: [],
    sortiesMarquees: 0, mouvementsAdded: 0, mouvementsSkipped: 0, totalNet: 0,
  };
  const employees: Employee[] = (s.employees = s.employees ?? []);
  s.nonDeclarePayments = s.nonDeclarePayments ?? [];
  const payments: NonDeclarePayment[] = s.nonDeclarePayments;
  s.cashMovements = s.cashMovements ?? [];
  const mouvements: CashMovement[] = s.cashMovements;

  // Entités de rattachement, dans l'ordre de recherche : Chakir (contexte
  // Gotion/Kénitra, 8 montants identiques au pointage), Miya, Pépinière
  // (CPU Ahmed Belkora). Seules les entités EXISTANTES participent.
  const firmOrder = [resolveChakirFirmId(s), "firm_miya", "firm_pep"].filter((f): f is string => !!f);
  summary.firmIds = firmOrder;
  if (!firmOrder.length) return summary;
  const pivot = firmOrder[0]; // caisse chantier (fonds centralisés ici, ventilation par entité à préciser)

  const p = getParams(CAISSE_YEAR);
  const hourlyRate = p.smigHourly;
  const paymentIds = new Set(payments.map((x) => x.id));
  const movementIds = new Set(mouvements.map((x) => x.id));

  /* ------------------------------ journal des mouvements ------------------------------ */
  const putMovement = (m: Omit<CashMovement, "created_at">): void => {
    if (movementIds.has(m.id)) { summary.mouvementsSkipped += 1; return; }
    mouvements.push({ ...m, created_at: "2026-10-26T00:00:00.000Z", created_by: CAISSE_TAG });
    movementIds.add(m.id);
    summary.mouvementsAdded += 1;
  };
  const M = (id: string, date: string, sens: CashMovement["sens"], kind: CashMovement["kind"], montant: number | null, acteur: string | undefined, extra: Partial<CashMovement> = {}): void =>
    putMovement({ id, firm_id: pivot, year: CAISSE_YEAR, month: CAISSE_MONTH, date, sens, kind, montant, acteur, ...extra });

  // Vague Youssef — alimentations (entrées).
  M("cm-caisse-2026-10-khalifa-62000", "2026-10-21", "in", "alimentation", 62000, "Khalifa",
    { note: "Fonds initial reçu par Khalifa le 21/10/2026 — source à préciser [À COMPLÉTER]." });
  M("cm-caisse-2026-10-khalifa-14995", "2026-10-22", "in", "complement", 14995, "Khalifa",
    { note: "Appoint versé depuis sa propre caisse (62 000 + 14 995 = 76 995 ✓)." });
  M("cm-caisse-2026-10-nihad-alim", "2026-10-23", "in", "alimentation", null, "Nihad",
    { note: "Alimentation en espèces avant l'envoi à Mostafa [MONTANT À COMPLÉTER]." });
  M("cm-caisse-2026-10-mariyam-alim", "2026-10-23", "in", "alimentation", null, "Mariyam",
    { note: "Alimentation ayant permis le remboursement d'Abderrahim [MONTANT À COMPLÉTER]." });
  // Vague Youssef — sorties agrégées (détail par salarié en attente : fiche d'émargement à importer).
  M("cm-caisse-2026-10-youssef-2110", "2026-10-21", "out", "versement_agrege", 32100, "Youssef",
    { site: "Pépinière et Gotion (ventilation par entité à préciser)", note: "Paiements Youssef du 21/10 — détail par salarié en attente [FICHE À IMPORTER]." });
  M("cm-caisse-2026-10-youssef-2210", "2026-10-22", "out", "versement_agrege", 44895, "Youssef",
    { site: "Pépinière et Gotion (ventilation par entité à préciser)", note: "Paiements Youssef du 22/10 — détail par salarié en attente [FICHE À IMPORTER]." });
  // Lot Wafacash — transfert, frais (charge) et mécanisme Abderrahim.
  M("cm-caisse-2026-10-wafacash-21700", "2026-10-23", "out", "transfert_wafacash", 21700, "Khalifa → Mostafa",
    { mode: "wafacash", note: "Wafacash du 23/10/2026 à 13:31 à Mostafa pour les ouvriers (14 versements détaillés ci-dessous)." });
  M("cm-caisse-2026-10-wafacash-frais", "2026-10-23", "out", "frais_wafacash", 170.09, "Khalifa",
    { mode: "wafacash", note: "Frais du transfert (21 870,09 − 21 700) : charge, hors paie — jamais du salaire." });
  M("cm-caisse-2026-10-abderrahim-avances", "2026-10-23", "out", "remboursement", null, "Abderrahim",
    { site: "Journaliers (2e quinzaine)", note: "Avances aux journaliers payés à l'objectif, remboursé via la caisse de Mariyam [DÉTAIL À SAISIR : bénéficiaires + montants]." });

  /* ------------------------------ versements détaillés (14) ------------------------------ */
  NIHAD_ROWS.forEach((row, i) => {
    const nn = String(i + 1).padStart(2, "0");
    const { employee: found, conflits } = matchExistant(employees, firmOrder, row.nom, row.existant);
    if (conflits.length) summary.conflits.push({ name: row.nom, firmIds: conflits });

    let emp = found;
    if (!emp) {
      // Sécurité : les 14 noms correspondent à des fiches existantes (vérifié) ;
      // toute création suit les conventions Kenitra (CDD, SMIG) avec embauche au
      // jour du versement — hypothèse documentée, corrigeable dans Salariés.
      const { first, last } = splitName(row.nom);
      emp = {
        id: `emp-nd-caisse10-${nn}`,
        firm_id: pivot,
        matricule: `ND-CAISSE10-${nn}`,
        first_name: first,
        last_name: last,
        hire_date: "2026-10-23",
        contract_type: "CDD",
        position: "Ouvrier",
        base_hourly_rate: hourlyRate,
        monthly_hours: p.legalMonthlyHours,
        dependents: 0,
        is_active: true,
      } as Employee;
      employees.push(emp);
      summary.employeesAdded += 1;
    } else {
      summary.employeesReused += 1;
    }

    const declare = !!(emp.cnss_number ?? "").trim();
    const payId = `ndp-caisse-2026-10-${nn}`;
    if (!declare) {
      if (!paymentIds.has(payId)) {
        const solde = row.licencie
          ? " — SOLDE INTÉGRAL (licencié le 23/10/2026, message Nihad 26/10)"
          : "";
        payments.push(buildPayment({
          id: payId,
          firm_id: emp.firm_id,
          employee_id: emp.id,
          year: CAISSE_YEAR,
          month: CAISSE_MONTH,
          jours: 0, // jours non transmis : 0 + note, jamais de 26 par défaut déguisé
          brut_verse: row.montant,
          avance_deduite: 0,
          mode: "especes",
          section: "OUVRIERS",
          quinzaine: "Q2",
          note: `Lot Wafacash du 23/10/2026 (transfert à Mostafa, couvert par l'envoi de 21 700 DH) — Q2 — net remis ${row.montant} DH${solde}. Jours non transmis.`,
          created_at: "2026-10-26T00:00:00.000Z",
          created_by: CAISSE_TAG,
        }));
        paymentIds.add(payId);
        summary.paymentsAdded += 1;
        summary.totalNet = Math.round((summary.totalNet + row.montant + Number.EPSILON) * 100) / 100;
      }
    } else {
      // Déclaré : PAS de versement ici (étanchéité) — STC à calculer au volet Sorties/STC.
      summary.paymentsSkippedDeclared += 1;
      if (!summary.stcRequis.some((x) => x.employee_id === emp!.id)) {
        summary.stcRequis.push({ name: `${emp.first_name} ${emp.last_name}`, firm_id: emp.firm_id, employee_id: emp.id });
      }
    }

    // Sorties des 3 licenciés (déclarés comme non déclarés : même date, même motif).
    if (row.licencie && emp.exit_date !== CAISSE_SORTIE_DATE) {
      const idx = employees.findIndex((e) => e.id === emp!.id);
      employees[idx] = { ...emp, exit_date: CAISSE_SORTIE_DATE, exit_reason: "licenciement", is_active: false };
      summary.sortiesMarquees += 1;
    }
  });
  return summary;
}
