/**
 * Import de la fiche de pointage Belkora Kenitra 04/10/2026 au 17/10/2026.
 *
 * SOURCE UNIQUE : fiche Google Sheets exportee en PDF (8 pages, 4 utiles).
 *   - Titre : Fiche de paie Belkora kenitra 2026 du 04-10-2026 au 17-10-2026.
 *   - Periode exacte : du 04/10/2026 au 17/10/2026 (chevauche Q1/Q2, rattachee au mois 10/2026).
 *   - Taux affiches : H 125,00 - F 80,00 ; mentions chantier (200/150/135), CONGE 125, Nbre H/jrs 8.
 *   - 108 lignes ouvriers : 69 actifs (D 4 + N.D 12 + miya production 17 + miya gotion 36)
 *     + 39 Paye et demissionne (brut = avance, net 0, soldes).
 *   - Non-salarial EXCLU (charges, pas paie) : 3attach 763,00 + transport zdegh 8 400,00
 *     + fahim transport 2 000,00 (dont avance 400).
 *   - Totaux ouvriers recomputes : brut 109 399,50 / avances 28 370,00 / net 81 029,50
 *     (TOTAL GENERAL fiche 119 062,50 / 27 270,00 / 91 792,50 incluant non-salarial
 *     et ajustement Miya : avance Aziz chlima 1 500 payee par Miya par virement).
 *   - Seule avance partielle hors Paye : Aziz chlima (2 625 - 1 500 = 1 125) + gotion
 *     (ADIL 200, SAID ZAIDI 400, LAARJA 200, HESHAS 200, bouchouk 200, krime 400,
 *     rahouia 400, benayad 400, laamari/moddene/channa 200).
 *   - Anomalies signalees, jamais corrigees : victor 6,8 j -> 225 (taux implicite ~33),
 *     ayoub maiti 9,9 j -> 1 235 (ecart -2,5 vs 125).
 *   - H/F = code de paie journalier (Cat.), pas un sexe declare.
 *
 * HYPOTHESES EXPLICITES : entite CHAKIR (Kénitra, titre de la fiche) ; mois 10/2026 ;
 * embauche 04/10/2026 (1er jour), CDD ; taux horaire prérempli SMIG (le REEL payé vit
 * dans le versement). Quinzaine NON découpée (04-17 chevauche Q1/Q2) : periode exacte
 * portée, quinzaine laissée vide (visible en « Mois entier »).
 *
 * Idempotent : rejoué sans doublon ; ignore les déjà immatriculés CNSS (paie normale).
 */
import type { AppState, Employee } from "@/data/types";
import { getParams } from "./params";
import { buildPayment, type NonDeclarePayment } from "./non-declares";
import { ndMatchKey } from "./employee-dedupe";
import { ensureChakirFirm, resolveChakirFirmId } from "./import-fiche-chakir";

export const KENITRA0417_REF = "KENITRA-2026-10-04-17";
export const KENITRA0417_YEAR = 2026;
export const KENITRA0417_MONTH = 10;
export const KENITRA0417_PERIODE = "du 04/10/2026 au 17/10/2026";
export const KENITRA0417_SITE = "K\u00e9nitra";
export const KENITRA0417_CHANTIER = "Fiche de paie Belkora kenitra (travaux exterieur, Sidi Yahya, Gotion)";
export const KENITRA0417_TOTALS = { count: 108, brut: 109399.5, avances: 28370, net: 81029.5 };

interface KenitraRow { name: string; cat: string; section: string; jours: number; montantDu: number; avance: number; bonus?: string; }

export const KENITRA0417_ROWS: KenitraRow[] = [
  { name: "RACHID CHALH", cat: "H", section: "OUVRIERS D", jours: 15.8, montantDu: 1975.0, avance: 0.0 },
  { name: "Brahim gni", cat: "H", section: "OUVRIERS D", jours: 21.0, montantDu: 2625.0, avance: 0.0 },
  { name: "Brahim Swafa", cat: "H", section: "OUVRIERS D", jours: 16.7, montantDu: 2087.5, avance: 0.0 },
  { name: "Aziz chlima", cat: "H", section: "OUVRIERS D", jours: 21.0, montantDu: 2625.0, avance: 1500.0 },
  { name: "ALLAL ARDOUCH", cat: "H", section: "OUVRIER N.D", jours: 13.6, montantDu: 1700.0, avance: 0.0 },
  { name: "Abderrahman sehraoui", cat: "H", section: "OUVRIER N.D", jours: 12.0, montantDu: 1500.0, avance: 0.0 },
  { name: "Brahim samih", cat: "H", section: "OUVRIER N.D", jours: 13.4, montantDu: 1750.0, avance: 0.0, bonus: "75" },
  { name: "Hassna swafa", cat: "F", section: "OUVRIER N.D", jours: 11.0, montantDu: 880.0, avance: 0.0 },
  { name: "Fatima laamamra", cat: "F", section: "OUVRIER N.D", jours: 10.0, montantDu: 800.0, avance: 0.0 },
  { name: "salima ben salem", cat: "F", section: "OUVRIER N.D", jours: 7.0, montantDu: 560.0, avance: 0.0 },
  { name: "Bader fares", cat: "H", section: "OUVRIER N.D", jours: 12.0, montantDu: 1500.0, avance: 0.0 },
  { name: "Karim fayth", cat: "H", section: "OUVRIER N.D", jours: 14.5, montantDu: 1887.5, avance: 0.0, bonus: "75" },
  { name: "jilali kharim", cat: "H", section: "OUVRIER N.D", jours: 13.6, montantDu: 1700.0, avance: 0.0 },
  { name: "mohamed el abdi", cat: "H", section: "OUVRIER N.D", jours: 10.2, montantDu: 1275.0, avance: 0.0 },
  { name: "othman kour", cat: "H", section: "OUVRIER N.D", jours: 9.0, montantDu: 1125.0, avance: 0.0 },
  { name: "victor", cat: "H", section: "OUVRIER N.D", jours: 6.8, montantDu: 225.0, avance: 0.0 },
  { name: "bader salaoua", cat: "H", section: "par miya production", jours: 11.1, montantDu: 1522.5, avance: 0.0, bonus: "135" },
  { name: "abdessalam amari", cat: "H", section: "par miya production", jours: 6.0, montantDu: 750.0, avance: 0.0 },
  { name: "ayoub maiti", cat: "H", section: "par miya production", jours: 9.9, montantDu: 1235.0, avance: 0.0 },
  { name: "tarek mremda", cat: "H", section: "par miya production", jours: 10.2, montantDu: 1275.0, avance: 0.0 },
  { name: "omar maiti", cat: "H", section: "par miya production", jours: 5.6, montantDu: 700.0, avance: 0.0 },
  { name: "driss aouichate", cat: "H", section: "par miya production", jours: 7.2, montantDu: 900.0, avance: 0.0 },
  { name: "oussama shaimat", cat: "H", section: "par miya production", jours: 2.1, montantDu: 262.5, avance: 0.0 },
  { name: "ammar aouichate", cat: "H", section: "par miya production", jours: 6.0, montantDu: 750.0, avance: 0.0 },
  { name: "soufiane kadiri", cat: "H", section: "par miya production", jours: 3.5, montantDu: 437.5, avance: 0.0 },
  { name: "abdellah salaoua", cat: "H", section: "par miya production", jours: 7.0, montantDu: 875.0, avance: 0.0 },
  { name: "jamal swafa", cat: "H", section: "par miya production", jours: 0.9, montantDu: 112.5, avance: 0.0 },
  { name: "HAMZA BSOURA", cat: "H", section: "par miya production", jours: 5.2, montantDu: 650.0, avance: 0.0 },
  { name: "otmane zabti", cat: "H", section: "par miya production", jours: 6.0, montantDu: 750.0, avance: 0.0 },
  { name: "youness elkadiri", cat: "H", section: "par miya production", jours: 1.9, montantDu: 237.5, avance: 0.0 },
  { name: "BILAL HARBOUL", cat: "H", section: "par miya production", jours: 3.6, montantDu: 450.0, avance: 0.0 },
  { name: "soufiane hmidchat", cat: "H", section: "par miya production", jours: 3.8, montantDu: 475.0, avance: 0.0 },
  { name: "abderahim bouhach", cat: "H", section: "par miya production", jours: 2.1, montantDu: 262.5, avance: 0.0 },
  { name: "bouchaib ouasmine", cat: "H", section: "par miya gotion", jours: 11.8, montantDu: 1475.0, avance: 0.0 },
  { name: "hassan neaija", cat: "H", section: "par miya gotion", jours: 10.2, montantDu: 1467.0, avance: 0.0, bonus: "90" },
  { name: "benacher derouich", cat: "H", section: "par miya gotion", jours: 11.4, montantDu: 1539.0, avance: 0.0 },
  { name: "abdessalam fliou", cat: "H", section: "par miya gotion", jours: 13.2, montantDu: 1782.0, avance: 0.0 },
  { name: "mohamed hailam", cat: "H", section: "par miya gotion", jours: 7.9, montantDu: 1081.5, avance: 0.0, bonus: "15" },
  { name: "ZAKARIA CHELIMA", cat: "H", section: "par miya gotion", jours: 13.8, montantDu: 1725.0, avance: 0.0 },
  { name: "otman gomar", cat: "H", section: "par miya gotion", jours: 15.6, montantDu: 1950.0, avance: 0.0 },
  { name: "jilali swafa", cat: "H", section: "par miya gotion", jours: 15.4, montantDu: 1925.0, avance: 0.0 },
  { name: "said amari", cat: "H", section: "par miya gotion", jours: 19.2, montantDu: 2400.0, avance: 0.0 },
  { name: "ahmed bsoura", cat: "H", section: "par miya gotion", jours: 14.0, montantDu: 1750.0, avance: 0.0 },
  { name: "Miloud Elbahri", cat: "H", section: "par miya gotion", jours: 19.0, montantDu: 2375.0, avance: 0.0 },
  { name: "mohamed bourzama", cat: "H", section: "par miya gotion", jours: 18.0, montantDu: 2250.0, avance: 0.0 },
  { name: "rachid deKni", cat: "H", section: "par miya gotion", jours: 20.4, montantDu: 2550.0, avance: 0.0 },
  { name: "mohamed sekkrati", cat: "H", section: "par miya gotion", jours: 20.0, montantDu: 2500.0, avance: 0.0 },
  { name: "anas mis", cat: "H", section: "par miya gotion", jours: 6.0, montantDu: 750.0, avance: 0.0 },
  { name: "ikram samadi", cat: "F", section: "par miya gotion", jours: 1.6, montantDu: 200.0, avance: 0.0 },
  { name: "mehjouba attaqi", cat: "F", section: "par miya gotion", jours: 4.4, montantDu: 550.0, avance: 0.0 },
  { name: "zouhair hagouch", cat: "H", section: "par miya gotion", jours: 6.4, montantDu: 800.0, avance: 0.0 },
  { name: "FOUAD TAHIRI", cat: "H", section: "par miya gotion", jours: 6.4, montantDu: 800.0, avance: 0.0 },
  { name: "ADIL BENDAMO", cat: "H", section: "par miya gotion", jours: 16.0, montantDu: 2000.0, avance: 200.0 },
  { name: "SAID ZAIDI", cat: "H", section: "par miya gotion", jours: 12.4, montantDu: 1550.0, avance: 400.0 },
  { name: "LAARJA RACHID", cat: "H", section: "par miya gotion", jours: 11.6, montantDu: 1450.0, avance: 200.0 },
  { name: "ABDESSALAM HESHAS", cat: "H", section: "par miya gotion", jours: 17.6, montantDu: 2200.0, avance: 200.0 },
  { name: "HANANE LAHMAR", cat: "F", section: "par miya gotion", jours: 10.8, montantDu: 1350.0, avance: 0.0 },
  { name: "mohamed bouchouk", cat: "H", section: "par miya gotion", jours: 14.0, montantDu: 1750.0, avance: 200.0 },
  { name: "adil krime", cat: "H", section: "par miya gotion", jours: 10.8, montantDu: 1350.0, avance: 400.0 },
  { name: "mohamed rahouia", cat: "H", section: "par miya gotion", jours: 12.4, montantDu: 1550.0, avance: 400.0 },
  { name: "mohamed benayad", cat: "H", section: "par miya gotion", jours: 12.4, montantDu: 1550.0, avance: 400.0 },
  { name: "mohamed neaija", cat: "H", section: "par miya gotion", jours: 12.0, montantDu: 1500.0, avance: 0.0 },
  { name: "mohamed stiti", cat: "H", section: "par miya gotion", jours: 11.2, montantDu: 1400.0, avance: 0.0 },
  { name: "oussama laamari", cat: "H", section: "par miya gotion", jours: 3.2, montantDu: 400.0, avance: 200.0 },
  { name: "abdelrazzak moddene", cat: "H", section: "par miya gotion", jours: 3.2, montantDu: 400.0, avance: 200.0 },
  { name: "ahmed channa", cat: "H", section: "par miya gotion", jours: 3.2, montantDu: 400.0, avance: 200.0 },
  { name: "ayman shaimat", cat: "H", section: "par miya gotion", jours: 1.6, montantDu: 200.0, avance: 0.0 },
  { name: "driss jibli", cat: "H", section: "par miya gotion", jours: 1.2, montantDu: 150.0, avance: 0.0 },
  { name: "neaija maka", cat: "H", section: "par miya gotion", jours: 4.8, montantDu: 600.0, avance: 0.0 },
  { name: "OTMANE LAMINE", cat: "H", section: "Paye et demissionne", jours: 7.6, montantDu: 950.0, avance: 950.0 },
  { name: "FAHED JAOUI", cat: "H", section: "Paye et demissionne", jours: 12.8, montantDu: 1600.0, avance: 1600.0 },
  { name: "abderahim ikram", cat: "H", section: "Paye et demissionne", jours: 12.4, montantDu: 1550.0, avance: 1550.0 },
  { name: "ali meftah", cat: "H", section: "Paye et demissionne", jours: 6.4, montantDu: 800.0, avance: 800.0 },
  { name: "yacine aoua", cat: "H", section: "Paye et demissionne", jours: 7.2, montantDu: 900.0, avance: 900.0 },
  { name: "mohamed fatouhi", cat: "H", section: "Paye et demissionne", jours: 10.4, montantDu: 1600.0, avance: 1600.0, bonus: "300" },
  { name: "abderazzak lezrag", cat: "H", section: "Paye et demissionne", jours: 12.8, montantDu: 1600.0, avance: 1600.0 },
  { name: "houcien touri", cat: "H", section: "Paye et demissionne", jours: 17.6, montantDu: 2200.0, avance: 2200.0 },
  { name: "LEKBIR MEHJOUB", cat: "H", section: "Paye et demissionne", jours: 9.6, montantDu: 1200.0, avance: 1200.0 },
  { name: "abdelmotalib salih", cat: "H", section: "Paye et demissionne", jours: 12.8, montantDu: 1600.0, avance: 1600.0 },
  { name: "YOUNES LAAOUAD", cat: "H", section: "Paye et demissionne", jours: 8.8, montantDu: 1300.0, avance: 1300.0, bonus: "200" },
  { name: "YOUNESS BEGGAR", cat: "H", section: "Paye et demissionne", jours: 6.4, montantDu: 900.0, avance: 900.0, bonus: "100" },
  { name: "benaissa garnoun", cat: "H", section: "Paye et demissionne", jours: 9.6, montantDu: 1300.0, avance: 1300.0, bonus: "100" },
  { name: "radia sghir", cat: "F", section: "Paye et demissionne", jours: 1.2, montantDu: 150.0, avance: 150.0 },
  { name: "lakhlifi laissaoui", cat: "H", section: "Paye et demissionne", jours: 1.2, montantDu: 150.0, avance: 150.0 },
  { name: "abdelkader haboula", cat: "H", section: "Paye et demissionne", jours: 1.6, montantDu: 200.0, avance: 200.0 },
  { name: "fetah homia", cat: "H", section: "Paye et demissionne", jours: 1.6, montantDu: 200.0, avance: 200.0 },
  { name: "kamal benissa", cat: "H", section: "Paye et demissionne", jours: 6.3, montantDu: 790.0, avance: 790.0 },
  { name: "said imani", cat: "H", section: "Paye et demissionne", jours: 2.4, montantDu: 300.0, avance: 300.0 },
  { name: "achraf chertal", cat: "H", section: "Paye et demissionne", jours: 4.7, montantDu: 590.0, avance: 590.0 },
  { name: "ahmed saikek", cat: "H", section: "Paye et demissionne", jours: 2.7, montantDu: 340.0, avance: 340.0 },
  { name: "ahmed jenah", cat: "H", section: "Paye et demissionne", jours: 1.5, montantDu: 190.0, avance: 190.0 },
  { name: "ayoub krim", cat: "H", section: "Paye et demissionne", jours: 3.1, montantDu: 390.0, avance: 390.0 },
  { name: "hamid lhor", cat: "H", section: "Paye et demissionne", jours: 1.5, montantDu: 190.0, avance: 190.0 },
  { name: "abdeljabar bouazzaoui", cat: "H", section: "Paye et demissionne", jours: 1.5, montantDu: 190.0, avance: 190.0 },
  { name: "othman zinia", cat: "H", section: "Paye et demissionne", jours: 1.5, montantDu: 190.0, avance: 190.0 },
  { name: "mohamed lkhal", cat: "H", section: "Paye et demissionne", jours: 1.5, montantDu: 190.0, avance: 190.0 },
  { name: "abdelfatah bohiyate", cat: "H", section: "Paye et demissionne", jours: 1.5, montantDu: 190.0, avance: 190.0 },
  { name: "said akrite", cat: "H", section: "Paye et demissionne", jours: 1.5, montantDu: 190.0, avance: 190.0 },
  { name: "abdelkader kdadra", cat: "H", section: "Paye et demissionne", jours: 1.5, montantDu: 190.0, avance: 190.0 },
  { name: "miloud kessar", cat: "H", section: "Paye et demissionne", jours: 1.5, montantDu: 190.0, avance: 190.0 },
  { name: "homia redouane", cat: "H", section: "Paye et demissionne", jours: 1.2, montantDu: 150.0, avance: 150.0 },
  { name: "driss naoui", cat: "H", section: "Paye et demissionne", jours: 2.8, montantDu: 350.0, avance: 350.0 },
  { name: "mohamed jedou", cat: "H", section: "Paye et demissionne", jours: 1.2, montantDu: 150.0, avance: 150.0 },
  { name: "mohamed leaasili", cat: "H", section: "Paye et demissionne", jours: 1.2, montantDu: 150.0, avance: 150.0 },
  { name: "said nia", cat: "H", section: "Paye et demissionne", jours: 1.6, montantDu: 200.0, avance: 200.0 },
  { name: "ahmed rahouli", cat: "H", section: "Paye et demissionne", jours: 1.6, montantDu: 200.0, avance: 200.0 },
  { name: "mohamed rahouli", cat: "H", section: "Paye et demissionne", jours: 1.6, montantDu: 200.0, avance: 200.0 },
  { name: "mohamed laarja", cat: "H", section: "Paye et demissionne", jours: 1.2, montantDu: 150.0, avance: 150.0 },
];

/** Lignes NON salariales de la fiche — EXCLUES (charges). */
export const KENITRA0417_NON_SALARIAL = [
  { label: "3attach", montant: 763 },
  { label: "transport zdegh", montant: 8400 },
  { label: "fahim transport", montant: 2000, avance: 400, net: 1600 },
];

const norm = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();

export interface Kenitra0417Summary {
  firmId: string | null;
  firmCreated: boolean;
  employeesAdded: number;
  employeesReused: number;
  paymentsAdded: number;
  paymentsSkippedDeclared: number;
  /** Versement déjà couvert par la décharge (re-créé `ndp-dchg1017-*` après suppression) : non re-créé. */
  paymentsSkippedDecharge: number;
  totalBrut: number;
  totalNet: number;
}

export function ensureFicheKenitra0417(s: AppState): Kenitra0417Summary {
  const summary: Kenitra0417Summary = {
    firmId: null, firmCreated: false, employeesAdded: 0, employeesReused: 0,
    paymentsAdded: 0, paymentsSkippedDeclared: 0, paymentsSkippedDecharge: 0, totalBrut: 0, totalNet: 0,
  };
  const employees: Employee[] = (s.employees = s.employees ?? []);
  s.nonDeclarePayments = s.nonDeclarePayments ?? [];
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

  const p = getParams(KENITRA0417_YEAR);
  const hourlyRate = p.smigHourly;
  const keyOf = (name: string): string => ndMatchKey(firmId, name);
  const byKey = new Map(
    employees.filter((e) => e.firm_id === firmId).map((e) => [ndMatchKey(e.firm_id, `${e.first_name} ${e.last_name}`), e]),
  );
  const paymentIds = new Set(payments.map((x) => x.id));

  KENITRA0417_ROWS.forEach((row, i) => {
    const nn = String(i + 1).padStart(3, "0");
    const tokens = row.name.trim().split(/\s+/);
    const firstName = tokens[0] ?? row.name;
    // Nom de famille inconnu (prénom seul sur la fiche) : laissé VIDE —
    // un placeholder (« - ») casserait l'appariement au prochain passage.
    const lastName = tokens.slice(1).join(" ");
    let emp = byKey.get(keyOf(row.name));
    if (!emp) {
      emp = {
        id: `emp-nd-kn1017-${nn}`,
        firm_id: firmId,
        matricule: `ND-KN1017-${nn}`,
        first_name: firstName,
        last_name: lastName,
        hire_date: "2026-10-04",
        contract_type: "CDD",
        position: "Ouvrier",
        site: KENITRA0417_SITE,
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
    if ((emp.cnss_number ?? "").trim()) { summary.paymentsSkippedDeclared += 1; return; }
    const payId = `ndp-kn1017-2026-10-${nn}`;
    if (paymentIds.has(payId)) return;
    // Anti-doublon : la décharge a déjà (re)créé le versement de ce salarié pour
    // cette quinzaine (`ndp-dchg1017-*`, après suppression du pointage) — le
    // recréer ici ferait deux versements pour la même paie. On n'y touche pas.
    if (payments.some((x) => x.employee_id === emp.id && x.year === KENITRA0417_YEAR && x.month === KENITRA0417_MONTH && (x.created_by ?? "").startsWith("import-decharge-") && (x.periode ?? "") === KENITRA0417_PERIODE)) {
      summary.paymentsSkippedDecharge += 1;
      return;
    }
    const isAziz = norm(row.name) === "aziz chlima";
    const pay = buildPayment({
      id: payId,
      firm_id: firmId,
      employee_id: emp.id,
      year: KENITRA0417_YEAR,
      month: KENITRA0417_MONTH,
      jours: row.jours,
      brut_verse: row.montantDu,
      avance_deduite: row.avance,
      mode: "especes",
      section: row.section,
      periode: KENITRA0417_PERIODE,
      note: `Fiche ${KENITRA0417_REF} — ${row.section} — ${KENITRA0417_PERIODE} — Cat. ${row.cat}${row.bonus ? ` — Bonus/Malus ${row.bonus}` : ""} — ${KENITRA0417_SITE}${isAziz ? " — avance 1 500 payee par Miya par virement (note fiche)" : ""}`,
      created_at: "2026-10-18T00:00:00.000Z",
      created_by: `import-fiche-${KENITRA0417_REF}`,
    });
    payments.push(pay);
    paymentIds.add(payId);
    summary.paymentsAdded += 1;
    summary.totalBrut = Math.round((summary.totalBrut + pay.brut_verse + Number.EPSILON) * 100) / 100;
    summary.totalNet = Math.round((summary.totalNet + pay.net_verse + Number.EPSILON) * 100) / 100;
  });
  return summary;
}
