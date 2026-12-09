import { describe, expect, it } from "vitest";
import type { AppState } from "@/data/types";
import { seed } from "@/data/seed";
import { CASHPLUS_TAG, ensureCaisseCashplus2810 } from "./import-caisse-29oct-cashplus";

function blankState(): AppState {
  return { ...seed(), employees: [], nonDeclarePayments: [], cashMovements: [] } as unknown as AppState;
}

/**
 * Lot Cash Plus du 28/10/2026 (messages Nihad 29/10 + 2 reçus) :
 * salaire Mostafa Baddi 2 800 (Q2 octobre, CHAKIR) + complément Bouchaib
 * 1 700 via Youssef (Sidi Yahya) + 4 mouvements (2 transferts + 2 frais 47).
 */
describe("lot Cash Plus 28/10/2026 — Mostafa Baddi 2800 + Bouchaib 1700", () => {
  it("2 versements + 4 mouvements, totaux et traçabilité exacts", () => {
    const s = blankState();
    const r = ensureCaisseCashplus2810(s);
    expect(r.firmCreated).toBe(false);
    expect([r.employeesAdded, r.employeesReused]).toEqual([2, 0]); // Mostafa + Bouchaib créés en MIYA
    expect(r.paymentsAdded).toBe(2);
    expect(r.mouvementsAdded).toBe(4);
    expect(r.totalNet).toBe(4500);

    const mostafa = s.employees.find((e) => e.id === "emp-nd-cp2810-01")!;
    expect(mostafa.firm_id).toBe("firm_miya");
    expect(mostafa.hire_date).toBe("2026-10-18");
    const pm = s.nonDeclarePayments!.find((p) => p.id === "ndp-cp2810-2026-10-01")!;
    expect([pm.year, pm.month, pm.quinzaine, pm.jours, pm.brut_verse, pm.net_verse]).toEqual([2026, 10, "Q2", 0, 2800, 2800]);
    expect(pm.periode).toBe("du 18/10/2026 au 31/10/2026");
    expect(pm.note).toContain("22842498781681");

    // Bouchaib : complément Sidi Yahya via Youssef (même lot MIYA Q2).
    const pb = s.nonDeclarePayments!.find((p) => p.id === "ndp-cp2810-2026-10-02")!;
    expect(pb.employee_id).not.toBe(mostafa.id);
    expect(pb.firm_id).toBe("firm_miya");
    expect([pb.jours, pb.brut_verse, pb.net_verse]).toEqual([0, 1700, 1700]);
    expect(pb.note).toContain("22932844273336");

    // Mouvements : 2 transferts + 2 frais (charges), jamais du salaire.
    const cms = (s.cashMovements ?? []).filter((m) => m.created_by === CASHPLUS_TAG);
    expect(cms).toHaveLength(4);
    const kinds = cms.map((m) => m.kind).sort();
    expect(kinds).toEqual(["frais_cashplus", "frais_cashplus", "transfert_cashplus", "transfert_cashplus"]);
    expect(cms.every((m) => m.mode === "cashplus" && m.date === "2026-10-28")).toBe(true);
    expect(cms.filter((m) => m.kind === "frais_cashplus").reduce((t, m) => t + (m.montant ?? 0), 0)).toBe(94);
    expect((s.payrollAttachments ?? []).filter((a) => String(a.uploaded_by).includes("CASHPLUS-2810"))).toHaveLength(2);
  });

  it("idempotent : rejoué sans doublon", () => {
    const s = blankState();
    ensureCaisseCashplus2810(s);
    const n = s.nonDeclarePayments!.length;
    const m = (s.cashMovements ?? []).length;
    const r2 = ensureCaisseCashplus2810(s);
    expect([r2.paymentsAdded, r2.mouvementsAdded, r2.employeesAdded]).toEqual([0, 0, 0]);
    expect(s.nonDeclarePayments!.length).toBe(n);
    expect((s.cashMovements ?? []).length).toBe(m);
  });

  it("immatriculé CNSS : versement ignoré (paie normale, étanchéité)", () => {
    const s = blankState();
    s.employees.push({
      id: "emp-nd-cp2810-01", firm_id: "firm_miya", matricule: "ND-CP2810-01",
      first_name: "Mostafa", last_name: "Baddi", cnss_number: "123456789",
      hire_date: "2026-10-18", contract_type: "CDD", position: "Ouvrier",
      base_hourly_rate: 17.92, monthly_hours: 191, dependents: 0, is_active: true,
    } as unknown as AppState["employees"][number]);
    const r = ensureCaisseCashplus2810(s);
    expect(r.paymentsSkippedDeclared).toBeGreaterThanOrEqual(1);
    expect(s.nonDeclarePayments!.some((p) => p.id === "ndp-cp2810-2026-10-01")).toBe(false);
  });
});
