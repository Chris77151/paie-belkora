import { describe, expect, it } from "vitest";
import type { AppState, Employee, Firm, Payslip, PayslipInput, PayrollPeriod } from "@/data/types";
import type { NonDeclarePayment } from "@/lib/non-declares";
import { computePayslip } from "./payroll-engine";
import {
  buildConsolidatedReport,
  consolidatedFileName,
  type ConsolidatedFortnight,
} from "./consolidated-report";

const F1 = { id: "f1", name: "Miya", regime: "SMIG" } as unknown as Firm;
const F2 = { id: "f2", name: "Ahmed", regime: "SMIG" } as unknown as Firm;
const F3 = { id: "f3", name: "Chakir", regime: "SMAG" } as unknown as Firm;
const FIRMS = [F1, F2, F3];

const emp = (o: Partial<Employee>): Employee => ({
  id: "e", firm_id: "f1", first_name: "A", last_name: "B",
  hire_date: "2022-01-01", contract_type: "CDI", base_hourly_rate: 20,
  monthly_hours: 191, dependents: 0, is_active: true, ...o,
});

const input = (o: Partial<PayslipInput> = {}): PayslipInput => ({
  days_worked: 26, hours_normal: 191, hours_ot_25: 0, hours_ot_50: 0, hours_ot_100: 0,
  panier: 0, transport: 0, salissure: 0, other_gross: 0, ...o,
});

function frozenSlip(id: string, periodId: string, e: Employee, inp: PayslipInput): Payslip {
  // Bulletin FIGÉ par le VRAI moteur (jamais un montant fabriqué à la main).
  const result = computePayslip({
    year: 2026, month: 10, regime: e.firm_id === "f3" ? "SMAG" : "SMIG",
    hireDate: e.hire_date, dependents: e.dependents,
    hourlyRate: e.base_hourly_rate, daysWorked: inp.days_worked, hoursNormal: inp.hours_normal,
    hoursOt25: inp.hours_ot_25, hoursOt50: inp.hours_ot_50, hoursOt100: inp.hours_ot_100,
    panier: inp.panier, transport: inp.transport, salissure: inp.salissure, otherGross: inp.other_gross,
  });
  return { id, period_id: periodId, employee_id: e.id, input: inp, result };
}

const period = (id: string, firmId: string, status: PayrollPeriod["status"]): PayrollPeriod =>
  ({ id, firm_id: firmId, year: 2026, month: 10, status }) as unknown as PayrollPeriod;

const pay = (o: Partial<NonDeclarePayment>): NonDeclarePayment => ({
  id: "p", firm_id: "f1", employee_id: "n1", year: 2026, month: 10,
  jours: 13, brut_verse: 1500, net_verse: 1500, mode: "especes",
  created_at: "2026-10-15T00:00:00", ...o,
});

function state(): AppState {
  // Déclarés : F1 validée (2 bulletins figés), F2 validée (1 bulletin figé),
  // F3 en brouillon (bulletin à result null — jamais pris en compte).
  const a = emp({ id: "a", firm_id: "f1", cnss_number: "111111111" });
  const b = emp({ id: "b", firm_id: "f1", cnss_number: "222222222" });
  const c = emp({ id: "c", firm_id: "f2", cnss_number: "333333333" });
  const d = emp({ id: "d", firm_id: "f3", cnss_number: "444444444" });
  // Non déclarés (sans CNSS) : n1 payé en Q1, n2 payé en Q2, n3 sans tag
  // mais période exacte à cheval sur Q1.
  const n1 = emp({ id: "n1", firm_id: "f1", first_name: "N1", hire_date: "2024-01-01", base_hourly_rate: 17.92 });
  const n2 = emp({ id: "n2", firm_id: "f1", first_name: "N2", hire_date: "2024-01-01", base_hourly_rate: 17.92 });
  const n3 = emp({ id: "n3", firm_id: "f2", first_name: "N3", hire_date: "2024-01-01", base_hourly_rate: 17.92 });
  return {
    firms: FIRMS,
    employees: [a, b, c, d, n1, n2, n3],
    periods: [period("p1", "f1", "validated"), period("p2", "f2", "declared"), period("p3", "f3", "draft")],
    payslips: [
      frozenSlip("s1", "p1", a, input()),
      frozenSlip("s2", "p1", b, input({ hours_ot_25: 5 })),
      frozenSlip("s3", "p2", c, input()),
      { id: "s4", period_id: "p3", employee_id: "d", input: input(), result: null },
    ],
    nonDeclarePayments: [
      pay({ id: "v1", employee_id: "n1", brut_verse: 1500, net_verse: 1500, quinzaine: "Q1" }),
      pay({ id: "v2", employee_id: "n2", brut_verse: 2000, avance_deduite: 200, net_verse: 1800, quinzaine: "Q2" }),
      pay({ id: "v3", firm_id: "f2", employee_id: "n3", brut_verse: 1000, net_verse: 1000, periode: "du 10/10/2026 au 20/10/2026" }),
    ],
    current_firm_id: "f1",
  } as unknown as AppState;
}

const rep = (f: ConsolidatedFortnight = "mois") =>
  buildConsolidatedReport(state(), FIRMS, 2026, 10, f, "2026-10-27");

describe("consolidated-report — rapport consolidé groupe", () => {
  it("paie déclarée : 2 sociétés incluses, la 3e (brouillon) exclue à zéro avec motif", () => {
    const r = rep();
    expect(r.declared.rows).toHaveLength(3);
    const byId = Object.fromEntries(r.declared.rows.map((x) => [x.firmId, x]));
    const f1 = byId["f1"];
    const f2 = byId["f2"];
    const f3 = byId["f3"];
    expect(f1.included).toBe(true);
    expect(f1.slips).toBe(2);
    expect(f1.effectif).toBe(2);
    expect(f2.included).toBe(true);
    expect(f2.slips).toBe(1);
    expect(f3.included).toBe(false);
    expect(f3.brut).toBe(0);
    expect(f3.exclusionReason).toContain("brouillon");
    expect(r.declared.total.firms).toBe(2);
  });

  it("montants déclarés = bulletins figés, total = somme des incluses (identités verrouillées)", () => {
    const r = rep();
    const rows = r.declared.rows.filter((x) => x.included);
    for (const x of rows) {
      // Pont brut → imposable tenu au centime sur chaque ligne.
      expect(x.exonerations).toBeCloseTo(Math.max(0, x.brut - x.sbi), 2);
      expect(x.netFinal).toBeCloseTo(x.netAPayer - x.avances, 2);
    }
    const t = r.declared.total;
    expect(t.brut).toBeCloseTo(rows.reduce((a, x) => a + x.brut, 0), 2);
    expect(t.sbi).toBeCloseTo(rows.reduce((a, x) => a + x.sbi, 0), 2);
    expect(t.ir).toBeCloseTo(rows.reduce((a, x) => a + x.ir, 0), 2);
    expect(t.netAPayer).toBeCloseTo(rows.reduce((a, x) => a + x.netAPayer, 0), 2);
    expect(t.coutEmployeur).toBeCloseTo(rows.reduce((a, x) => a + x.coutEmployeur, 0), 2);
    expect(t.effectif).toBe(rows.reduce((a, x) => a + x.effectif, 0));
  });

  it("société sans aucune période : exclue avec motif, jamais extrapolée", () => {
    const s = state();
    const ghost = { id: "f9", name: "Fantome", regime: "SMIG" } as unknown as Firm;
    const r = buildConsolidatedReport(s, [...FIRMS, ghost], 2026, 10, "mois", "2026-10-27");
    const row = r.declared.rows.find((x) => x.firmId === "f9")!;
    expect(row.included).toBe(false);
    expect(row.brut).toBe(0);
    expect(row.exclusionReason).toContain("aucune période");
    expect(r.coverageLine).toContain("Fantome");
  });

  it("quinzaine Q1 : seul le versement Q1 (+ période exacte à cheval) compté", () => {
    const r = rep("Q1");
    expect(r.fortnightLabel).toBe("du 04/10/2026 au 17/10/2026");
    const f1 = r.nonDeclares.rows.find((x) => x.firmId === "f1")!;
    // v1 (Q1, 1500) + pas v2 (Q2) → 1 versement, brut 1500.
    expect(f1.versements).toBe(1);
    expect(f1.brut).toBe(1500);
    expect(f1.net).toBe(1500);
    const f2 = r.nonDeclares.rows.find((x) => x.firmId === "f2")!;
    // v3 « du 10/10 au 20/10 » chevauche réellement Q1 → compté sous Q1.
    expect(f2.versements).toBe(1);
    expect(f2.brut).toBe(1000);
    expect(r.nonDeclares.total.brut).toBe(2500);
  });

  it("mois entier : les 3 versements comptés, avances déduites du net", () => {
    const r = rep("mois");
    expect(r.nonDeclares.total.versements).toBe(3);
    expect(r.nonDeclares.total.brut).toBe(4500);
    expect(r.nonDeclares.total.avances).toBe(200);
    expect(r.nonDeclares.total.net).toBe(4300);
    expect(r.periodesExactes).toContain("du 10/10/2026 au 20/10/2026");
  });

  it("étanchéité : aucun total ne mélange déclarée et non déclarée", () => {
    const r = rep();
    const keys = JSON.stringify(r);
    // Les deux blocs portent chacun leur total ; pas de « grand total » commun.
    expect(r.declared.total.brut).not.toBe(r.nonDeclares.total.brut + r.nonDeclares.total.net);
    expect(keys).not.toContain("grandTotal");
    expect(keys).not.toContain("totalGeneral");
    expect(r.coverageLine).toContain("SANS valeur CNSS / DAMANCOM / fiscale");
  });

  it("Q2 septembre = fiche 20/09–03/10 : comptée en 09/Q2, jamais en octobre", () => {
    const s = state();
    (s.nonDeclarePayments ?? []).push(
      pay({ id: "s1", employee_id: "n1", year: 2026, month: 9, brut_verse: 5000, net_verse: 5000, periode: "du 20/09/2026 au 03/10/2026" }),
    );
    const sept = buildConsolidatedReport(s, FIRMS, 2026, 9, "Q2", "2026-10-27");
    expect(sept.fortnightLabel).toBe("du 20/09/2026 au 03/10/2026");
    const f1sept = sept.nonDeclares.rows.find((x) => x.firmId === "f1")!;
    expect(f1sept.versements).toBe(1);
    expect(f1sept.brut).toBe(5000);
    // … et absente du périmètre octobre Q1 (04–17/10) : aucun chevauchement.
    const oct = buildConsolidatedReport(s, FIRMS, 2026, 10, "Q1", "2026-10-27");
    const f1oct = oct.nonDeclares.rows.find((x) => x.firmId === "f1")!;
    expect(f1oct.versements).toBe(1); // v1 (tag Q1) uniquement
    expect(f1oct.brut).toBe(1500);
  });

  it("déterministe : mêmes entrées → même rapport, date d'édition portée", () => {
    const a = rep("Q2");
    const b = rep("Q2");
    expect(a).toEqual(b);
    expect(a.issuedOn).toBe("2026-10-27");
    expect(a.fortnightLabel).toBe("du 18/10/2026 au 31/10/2026");
  });

  it("sortis du mois automatiques : identité + entité + motif + perçu, sans ambiguïté", () => {
    const s = state();
    const byId = new Map(s.employees.map((e) => [e.id, e]));
    byId.get("a")!.exit_date = "2026-10-05";
    byId.get("a")!.exit_reason = "licenciement";
    byId.get("c")!.exit_date = "2026-10-20";
    byId.get("c")!.exit_reason = "demission";
    const r = buildConsolidatedReport(s, FIRMS, 2026, 10, "mois", "2026-10-27");
    expect(r.sorties.rows).toHaveLength(2);
    const a = r.sorties.rows.find((x) => x.firmId === "f1")!;
    expect(a).toMatchObject({ firmName: "Miya", motif: "licenciement", dateSortie: "2026-10-05" });
    expect(a.salarie.length).toBeGreaterThan(0);
    expect(a.percu).toBeGreaterThanOrEqual(0);
    expect(r.sorties.total).toMatchObject({ firms: 2, effectif: 2 });
    expect(r.sorties.total.percu).toBeCloseTo(
      r.sorties.rows.reduce((t, x) => t + x.percu, 0), 2,
    );
    expect(r.coverageLine).toContain("Sortis du mois");
  });

  it("nom de fichier normalisé ASCII", () => {
    expect(consolidatedFileName(2026, 10, "mois", "pdf")).toBe("Consolide_Groupe_2026-10.pdf");
    expect(consolidatedFileName(2026, 10, "Q1", "xlsx")).toBe("Consolide_Groupe_2026-10_Q1.xlsx");
  });
});
