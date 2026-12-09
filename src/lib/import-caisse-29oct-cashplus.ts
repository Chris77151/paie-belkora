/**
 * Lot Cash Plus du 28/10/2026 — salaire Mostafa Baddi + complément Bouchaib (Sidi Yahya).
 *
 * SOURCE UNIQUE : messages Nihad du 29/10/2026 (11:15) + 2 reçus Cash Plus :
 *   - Cash Plus 28/10/2026 14:18 (code 22842498781681, agence Ain Aouda) :
 *     Khalifa EZ ZAITOUNY → MOSTAFA BADDI, 2 800 DH (+ 47 frais, net 2 847) —
 *     « salaire Mostafa baddi 2800 deuxième quinzaine ».
 *   - Cash Plus 28/10/2026 18:26 (code 22932844273336, agence Tamesna) :
 *     Nihad FATOUHI → YOUSSEF BENNIS, 1 700 DH (+ 47 frais, net 1 747) —
 *     « paiement pointage de Sidi Yahya, Youssef donnera à Bouchaib, pour
 *     compléter, à inclure dans les mouvements faits pour eux ».
 *
 * Intégration (zéro invention, conventions du dossier caisse d'octobre 2026) :
 *   - 2 versements détaillés, octobre 2026 Q2 (18–31/10), entité MIYA BELKORA DESIGN SARL
 *     (alimentation Sidi Yahya, validée par l'utilisateur) :
 *     Bouchaib garde son rattachement existant, jamais déplacé) :
 *     Mostafa Baddi 2 800 brut (créé : CDD, embauche 18/10, SMIG prérempli) et
 *     Bouchaib Ouasmine 1 700 brut (versement DISTINCT de son Kenitra
 *     04-17/10 à 1 475 DH — autre site, autre montant). Jours non transmis :
 *     0 + note, jamais devinés ; avances : aucune transmise (= 0).
 *   - 4 mouvements de caisse : 2 transferts Cash Plus (sorties) + 2 frais
 *     47 DH (charges, hors paie — jamais du salaire).
 *   - Un salarié déjà immatriculé CNSS est IGNORÉ ici (paie normale).
 *
 * Idempotent : rejoué sans doublon (ids déterministes `cm-cashplus-*` /
 * `ndp-cp2810-*`, tag `created_by` du lot).
 */
import type { AppState, CashMovement, Employee, PayrollAttachment } from "@/data/types";
import { getParams } from "./params";
import { buildPayment, type NonDeclarePayment } from "./non-declares";
import { ndMatchKey } from "./employee-dedupe";

/** Entité concernée : MIYA BELKORA DESIGN SARL (alimentation Sidi Yahya). */
export const CASHPLUS_FIRM_ID = "firm_miya";

export const CASHPLUS_REF = "CAISSE-2026-10-CASHPLUS-2810";
export const CASHPLUS_TAG = `import-caisse-${CASHPLUS_REF}`;
export const CASHPLUS_YEAR = 2026;
export const CASHPLUS_MONTH = 10;
/** Q2 d'octobre (référentiel QUINZAINES_REELLES) : mois de la « deuxième quinzaine ». */
export const CASHPLUS_PERIODE = "du 18/10/2026 au 31/10/2026";
export const CASHPLUS_Q = "Q2" as const;

export interface CashplusImportSummary {
  firmId: string | null;
  firmCreated: boolean;
  employeesAdded: number;
  employeesReused: number;
  paymentsAdded: number;
  paymentsSkippedDeclared: number;
  mouvementsAdded: number;
  mouvementsSkipped: number;
  totalNet: number;
}

const norm = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();
const tokenKey = (s: string): string => norm(s).split(" ").filter(Boolean).sort().join(" ");

/** Applique le lot Cash Plus sur l'état (MUTATION idempotente). */
export function ensureCaisseCashplus2810(s: AppState): CashplusImportSummary {
  const summary: CashplusImportSummary = {
    firmId: null, firmCreated: false, employeesAdded: 0, employeesReused: 0,
    paymentsAdded: 0, paymentsSkippedDeclared: 0,
    mouvementsAdded: 0, mouvementsSkipped: 0, totalNet: 0,
  };
  const employees: Employee[] = (s.employees = s.employees ?? []);
  s.nonDeclarePayments = s.nonDeclarePayments ?? [];
  const payments: NonDeclarePayment[] = s.nonDeclarePayments;
  s.cashMovements = s.cashMovements ?? [];
  const mouvements: CashMovement[] = s.cashMovements;

  const existing = (s.firms ?? []).some((f) => f.id === CASHPLUS_FIRM_ID) ? CASHPLUS_FIRM_ID : null;
  if (!existing) {
    // Garde-fou : sans l'entité MIYA, aucun rattachement possible — on n'importe rien.
    return summary;
  }
  const firmId: string = existing;
  summary.firmId = firmId;

  const p = getParams(CASHPLUS_YEAR);
  const hourlyRate = p.smigHourly;
  const paymentIds = new Set(payments.map((x) => x.id));
  const movementIds = new Set(mouvements.map((x) => x.id));

  /* ------------------------------ journal des mouvements ------------------------------ */
  const putMovement = (m: Omit<CashMovement, "created_at">): void => {
    if (movementIds.has(m.id)) { summary.mouvementsSkipped += 1; return; }
    mouvements.push({ ...m, created_at: "2026-10-29T00:00:00.000Z", created_by: CASHPLUS_TAG });
    movementIds.add(m.id);
    summary.mouvementsAdded += 1;
  };
  const M = (id: string, sens: CashMovement["sens"], kind: CashMovement["kind"], montant: number, acteur: string, extra: Partial<CashMovement> = {}): void =>
    putMovement({ id, firm_id: firmId, year: CASHPLUS_YEAR, month: CASHPLUS_MONTH, date: "2026-10-28", sens, kind, montant, acteur, ...extra });

  M("cm-cashplus-2026-10-mostafa-2800", "out", "transfert_cashplus", 2800, "Khalifa → Mostafa",
    { mode: "cashplus", site: "Sidi Yahya / MIYA (Q2)", note: "Cash Plus du 28/10/2026 à 14:18 (code 22842498781681, agence Ain Aouda) : salaire Mostafa Baddi 2 800 DH, 2e quinzaine d'octobre (message Nihad 29/10/2026). Frais 47 DH à part (charge)." });
  M("cm-cashplus-2026-10-mostafa-frais47", "out", "frais_cashplus", 47, "Khalifa",
    { mode: "cashplus", note: "Frais du transfert (2 847 − 2 800) : charge, hors paie — jamais du salaire." });
  M("cm-cashplus-2026-10-youssef-1700", "out", "transfert_cashplus", 1700, "Nihad → Youssef",
    { mode: "cashplus", site: "Sidi Yahya / MIYA (relais Bouchaib)", note: "Cash Plus du 28/10/2026 à 18:26 (code 22932844273336, agence Tamesna) : paiement pointage de Sidi Yahya, à remettre à Bouchaib par Youssef — pour compléter (message Nihad 29/10/2026). Enregistré dans les mouvements faits pour eux." });
  M("cm-cashplus-2026-10-youssef-frais47", "out", "frais_cashplus", 47, "Nihad",
    { mode: "cashplus", note: "Frais du transfert (1 747 − 1 700) : charge, hors paie — jamais du salaire." });

  /* ------------------------------ versements détaillés (2) ------------------------------ */
  const byExact = new Map(employees.filter((e) => e.firm_id === firmId).map((e) => [ndMatchKey(firmId, `${e.first_name} ${e.last_name}`), e]));
  const byTokens = new Map<string, Employee>();
  for (const e of employees.filter((e) => e.firm_id === firmId)) {
    byTokens.set(tokenKey(`${e.first_name} ${e.last_name}`), e);
  }
  const resolve = (fullName: string): Employee | undefined =>
    byExact.get(ndMatchKey(firmId, fullName)) ?? byTokens.get(tokenKey(fullName));

  const versement = (args: { payId: string; emp: Employee; brut: number; note: string }): void => {
    if ((args.emp.cnss_number ?? "").trim()) { summary.paymentsSkippedDeclared += 1; return; }
    if (paymentIds.has(args.payId)) return;
    payments.push(buildPayment({
      id: args.payId,
      firm_id: firmId,
      employee_id: args.emp.id,
      year: CASHPLUS_YEAR,
      month: CASHPLUS_MONTH,
      jours: 0, // jours non transmis : 0 + note, jamais devinés
      brut_verse: args.brut,
      avance_deduite: 0, // aucune avance transmise (= 0, jamais deviné)
      mode: "especes",
      section: "OUVRIERS",
      quinzaine: CASHPLUS_Q,
      periode: CASHPLUS_PERIODE,
      note: args.note,
      created_at: "2026-10-29T00:00:00.000Z",
      created_by: CASHPLUS_TAG,
    }));
    paymentIds.add(args.payId);
    summary.paymentsAdded += 1;
    summary.totalNet = Math.round((summary.totalNet + args.brut + Number.EPSILON) * 100) / 100;
  };

  // 1. Mostafa Baddi — salaire 2e quinzaine (créé : absent de tous les imports).
  let mostafa = resolve("Mostafa Baddi");
  if (!mostafa) {
    mostafa = {
      id: "emp-nd-cp2810-01",
      firm_id: firmId,
      matricule: "ND-CP2810-01",
      first_name: "Mostafa",
      last_name: "Baddi",
      hire_date: "2026-10-18",
      contract_type: "CDD",
      position: "Ouvrier",
      site: "Kénitra",
      base_hourly_rate: hourlyRate,
      monthly_hours: p.legalMonthlyHours,
      dependents: 0,
      is_active: true,
    } as Employee;
    employees.push(mostafa);
    byExact.set(ndMatchKey(firmId, "Mostafa Baddi"), mostafa);
    summary.employeesAdded += 1;
  } else {
    summary.employeesReused += 1;
  }
  versement({
    payId: "ndp-cp2810-2026-10-01",
    emp: mostafa,
    brut: 2800,
    note: "Cash Plus Khalifa→Mostafa du 28/10/2026 (code 22842498781681) — salaire 2e quinzaine d'octobre, 2 800 DH (message Nihad 29/10/2026). Jours non transmis (pointage en attente). Distributeur du lot Wafacash/Gotion.",
  });

  // 2. Bouchaib Ouasmine — complément Sidi Yahya via Youssef (salarié EXISTANT réutilisé).
  let bouchaib = resolve("bouchaib ouasmine");
  if (!bouchaib) {
    bouchaib = {
      id: "emp-nd-cp2810-02",
      firm_id: firmId,
      matricule: "ND-CP2810-02",
      first_name: "bouchaib",
      last_name: "ouasmine",
      hire_date: "2026-10-18",
      contract_type: "CDD",
      position: "Ouvrier",
      site: "Kénitra",
      base_hourly_rate: hourlyRate,
      monthly_hours: p.legalMonthlyHours,
      dependents: 0,
      is_active: true,
    } as Employee;
    employees.push(bouchaib);
    summary.employeesAdded += 1;
  } else {
    summary.employeesReused += 1;
  }
  versement({
    payId: "ndp-cp2810-2026-10-02",
    emp: bouchaib,
    brut: 1700,
    note: "Cash Plus Nihad→Youssef du 28/10/2026 (code 22932844273336) — paiement pointage de Sidi Yahya remis à Bouchaib par Youssef, pour compléter (message Nihad 29/10/2026). Jours non transmis. Versement DISTINCT de son Kenitra 04-17/10 (1 475 DH).",
  });

  // 3. Preuves : 2 reçus Cash Plus rattachés à la Q2 MIYA (mise à disposition).
  s.payrollAttachments = s.payrollAttachments ?? [];
  const atts: PayrollAttachment[] = s.payrollAttachments;
  const attIds = new Set(atts.map((a) => a.id));
  const putAtt = (a: PayrollAttachment): void => {
    if (attIds.has(a.id)) return;
    atts.push(a);
    attIds.add(a.id);
  };
  putAtt({
    id: "pa-cp2810-q2-mostafa-2800", firm_id: firmId, year: CASHPLUS_YEAR, month: CASHPLUS_MONTH,
    kind: "mise_a_disposition", label: "Q2 18–31/10/2026 — Cash Plus 22842498781681 Khalifa→Mostafa 2800 DH",
    filename: "WhatsApp Image 2026-10-29 at 11.14.51.jpeg", mime: "image/jpeg", size: 0,
    sha256: "voir-binaire-IndexedDB", montant: 2800,
    uploaded_at: "2026-10-29T00:00:00.000Z", uploaded_by: CASHPLUS_TAG,
  });
  putAtt({
    id: "pa-cp2810-q2-youssef-1700", firm_id: firmId, year: CASHPLUS_YEAR, month: CASHPLUS_MONTH,
    kind: "mise_a_disposition", label: "Q2 18–31/10/2026 — Cash Plus 22932844273336 Nihad→Youssef 1700 DH (Sidi Yahya→Bouchaib)",
    filename: "WhatsApp Image 2026-10-29 at 11.14.51 (2).jpeg", mime: "image/jpeg", size: 0,
    sha256: "voir-binaire-IndexedDB", montant: 1700,
    uploaded_at: "2026-10-29T00:00:00.000Z", uploaded_by: CASHPLUS_TAG,
  });

  return summary;
}
