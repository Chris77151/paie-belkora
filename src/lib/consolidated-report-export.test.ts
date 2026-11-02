import { describe, expect, it } from "vitest";
import type { AppState, Employee, Firm, Payslip, PayslipInput } from "@/data/types";
import type { NonDeclarePayment } from "@/lib/non-declares";
import { computePayslip } from "./payroll-engine";
import { buildConsolidatedReport } from "./consolidated-report";
import { buildConsolidatedPdf, buildConsolidatedWorkbook } from "./consolidated-report-export";

const F1 = { id: "f1", name: "Miya", regime: "SMIG" } as unknown as Firm;
const F2 = { id: "f2", name: "Ahmed", regime: "SMIG" } as unknown as Firm;

function emp(o: Partial<Employee>): Employee {
  return {
    id: "e", firm_id: "f1", first_name: "A", last_name: "B",
    hire_date: "2022-01-01", contract_type: "CDI", base_hourly_rate: 20,
    monthly_hours: 191, dependents: 0, is_active: true, ...o,
  } as Employee;
}

function state(): AppState {
  const a = emp({ id: "a", firm_id: "f1", cnss_number: "111111111" });
  const n = emp({ id: "n", firm_id: "f1", first_name: "N" });
  const inp: PayslipInput = {
    days_worked: 26, hours_normal: 191, hours_ot_25: 0, hours_ot_50: 0, hours_ot_100: 0,
    panier: 0, transport: 0, salissure: 0, other_gross: 0,
  };
  const slip: Payslip = {
    id: "s1", period_id: "p1", employee_id: "a", input: inp,
    result: computePayslip({
      year: 2026, month: 10, regime: "SMIG", hireDate: a.hire_date, dependents: 0,
      hourlyRate: 20, daysWorked: 26, hoursNormal: 191,
      hoursOt25: 0, hoursOt50: 0, hoursOt100: 0, panier: 0, transport: 0, salissure: 0, otherGross: 0,
    }),
  };
  const versement: NonDeclarePayment = {
    id: "v1", firm_id: "f1", employee_id: "n", year: 2026, month: 10,
    jours: 13, brut_verse: 1500, net_verse: 1500, mode: "especes", quinzaine: "Q1",
    created_at: "2026-10-15T00:00:00",
  };
  return {
    firms: [F1, F2],
    employees: [a, n],
    periods: [{ id: "p1", firm_id: "f1", year: 2026, month: 10, status: "validated" }],
    payslips: [slip],
    nonDeclarePayments: [versement],
    current_firm_id: "f1",
  } as unknown as AppState;
}

const rep = () => buildConsolidatedReport(state(), [F1, F2], 2026, 10, "mois", "2026-10-27");
const repSept = () => buildConsolidatedReport(state(), [F1, F2], 2026, 9, "mois", "2026-10-27");

describe("consolidated-report-export", () => {
  it("classeur Excel : 5 feuilles, totaux repris du rapport", () => {
    const r = rep();
    const wb = buildConsolidatedWorkbook(r);
    expect(wb.SheetNames).toEqual(["NOTICE", "Synthese", "NonDeclares", "Sorties", "Annexes"]);
    const synth = wb.Sheets["Synthese"];
    // Ligne TOTAL GROUPE : brut consolidé repris tel quel.
    const found = Object.values(synth).some(
      (c) => typeof (c as { v?: unknown }).v === "number" && (c as { v?: number }).v === r.declared.total.brut,
    );
    expect(found).toBe(true);
    // Annexe preuves du MOIS : octobre = pointage DÛ + décharge REMIS
    // (total corrigé 108, jamais 108+69 ; le REMIS fait foi).
    const annexes = wb.Sheets["Annexes"];
    const vals = Object.values(annexes).map((c) => (c as { v?: unknown }).v);
    expect(vals).toContain("KENITRA-2026-10-04-17");
    expect(vals).toContain("DECHARGE-04-17-OCT-2026-V2");
    expect(vals).toContain(81284.5);
  });

  it("classeur septembre : annexe 6 fiches + total 88 438 (consolidation à 0)", () => {
    const r = repSept();
    const wb = buildConsolidatedWorkbook(r);
    const vals = Object.values(wb.Sheets["Annexes"]).map((c) => (c as { v?: unknown }).v);
    expect(vals).toContain("12/EM-2026-10");
    expect(vals).toContain(41748);
    expect(vals).toContain(88438);
  });

  it("PDF consolidé : se construit sans erreur (quatre blocs paysage)", async () => {
    const r = rep();
    const doc = await buildConsolidatedPdf(r);
    expect(doc.output().length).toBeGreaterThan(2000);
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(1);
  });
});
