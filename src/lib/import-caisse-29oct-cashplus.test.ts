import { describe, expect, it } from "vitest";
import type { AppState } from "@/data/types";
import { seed } from "@/data/seed";
import { ensureFicheKenitra0417 } from "./import-fiche-kenitra-04-17-oct";
import { ensureChakirFirm, resolveChakirFirmId } from "./import-fiche-chakir";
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
    ensureFicheKenitra0417(s); // Bouchaib existe déjà (11,8 j → 1 475, Q1 octobre)
    const r = ensureCaisseCashplus2810(s);
    expect(r.firmCreated).toBe(false);
    expect([r.employeesAdded, r.employeesReused]).toEqual([1, 1]); // Mostafa créé, Bouchaib réutilisé
    expect(r.paymentsAdded).toBe(2);
    expect(r.mouvementsAdded).toBe(4);
    expect(r.totalNet).toBe(4500);

    const chakirId = resolveChakirFirmId(s)!;
    const mostafa = s.employees.find((e) => e.id === "emp-nd-cp2810-01")!;
    expect(mostafa.firm_id).toBe(chakirId);
    expect(mostafa.hire_date).toBe("2026-10-18");
    const pm = s.nonDeclarePayments!.find((p) => p.id === "ndp-cp2810-2026-10-01")!;
    expect([pm.year, pm.month, pm.quinzaine, pm.jours, pm.brut_verse, pm.net_verse]).toEqual([2026, 10, "Q2", 0, 2800, 2800]);
    expect(pm.periode).toBe("du 18/10/2026 au 31/10/2026");
    expect(pm.note).toContain("22842498781681");

    // Bouchaib : versement DISTINCT du Kenitra (même salarié, autre site/montant).
    const pb = s.nonDeclarePayments!.find((p) => p.id === "ndp-cp2810-2026-10-02")!;
    expect(pb.employee_id).not.toBe(mostafa.id);
    const kenitra = s.nonDeclarePayments!.find((p) => p.employee_id === pb.employee_id && p.id.startsWith("ndp-kn1017-"))!;
    expect([kenitra.jours, kenitra.brut_verse]).toEqual([11.8, 1475]);
    expect([pb.jours, pb.brut_verse, pb.net_verse]).toEqual([0, 1700, 1700]);
    expect(pb.note).toContain("22932844273336");
    expect(pb.note).toContain("DISTINCT");

    // Mouvements : 2 transferts + 2 frais (charges), jamais du salaire.
    const cms = (s.cashMovements ?? []).filter((m) => m.created_by === CASHPLUS_TAG);
    expect(cms).toHaveLength(4);
    const kinds = cms.map((m) => m.kind).sort();
    expect(kinds).toEqual(["frais_cashplus", "frais_cashplus", "transfert_cashplus", "transfert_cashplus"]);
    expect(cms.every((m) => m.mode === "cashplus" && m.date === "2026-10-28")).toBe(true);
    expect(cms.filter((m) => m.kind === "frais_cashplus").reduce((t, m) => t + (m.montant ?? 0), 0)).toBe(94);
    expect(ensureChakirFirm(s).created).toBe(false);
  });

  it("idempotent : rejoué sans doublon", () => {
    const s = blankState();
    ensureFicheKenitra0417(s);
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
    ensureFicheKenitra0417(s);
    const chakirId = resolveChakirFirmId(s)!;
    s.employees.push({
      id: "emp-nd-cp2810-01", firm_id: chakirId, matricule: "ND-CP2810-01",
      first_name: "Mostafa", last_name: "Baddi", cnss_number: "123456789",
      hire_date: "2026-10-18", contract_type: "CDD", position: "Ouvrier",
      base_hourly_rate: 17.92, monthly_hours: 191, dependents: 0, is_active: true,
    } as unknown as AppState["employees"][number]);
    const r = ensureCaisseCashplus2810(s);
    expect(r.paymentsSkippedDeclared).toBeGreaterThanOrEqual(1);
    expect(s.nonDeclarePayments!.some((p) => p.id === "ndp-cp2810-2026-10-01")).toBe(false);
  });
});
