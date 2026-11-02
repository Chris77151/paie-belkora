import { describe, expect, it } from "vitest";
import {
  KENITRA0417_ROWS, KENITRA0417_TOTALS, KENITRA0417_NON_SALARIAL,
  ensureFicheKenitra0417,
} from "./import-fiche-kenitra-04-17-oct";
import type { AppState } from "@/data/types";

function blankState(): AppState {
  return {
    firms: [{ id: "firm_chakir_test", name: "BELKORA CHAKIR", regime: "SMIG" } as never],
    employees: [], periods: [], payslips: [], leaves: [],
    currentFirmId: "firm_chakir_test",
  } as unknown as AppState;
}

describe("import-fiche-kenitra-04-17-oct", () => {
  it("108 lignes ouvriers, totaux recomputes exacts", () => {
    expect(KENITRA0417_ROWS).toHaveLength(108);
    const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
    let brut = 0, av = 0;
    for (const r of KENITRA0417_ROWS) {
      brut = r2(brut + r.montantDu);
      av = r2(av + r.avance);
    }
    expect(brut).toBe(KENITRA0417_TOTALS.brut);
    expect(av).toBe(KENITRA0417_TOTALS.avances);
    expect(r2(brut - av)).toBe(KENITRA0417_TOTALS.net);
  });

  it("non-salarial exclu (charges, pas paie)", () => {
    expect(KENITRA0417_NON_SALARIAL.map((x) => x.label)).toEqual(
      expect.arrayContaining(["3attach", "transport zdegh", "fahim transport"]),
    );
    const names = new Set(KENITRA0417_ROWS.map((r) => r.name.trim().toLowerCase()));
    for (const x of KENITRA0417_NON_SALARIAL) expect(names.has(x.label)).toBe(false);
  });

  it("montant - avance = net pour les 69 actifs (les 39 payes sont soldes a 0)", () => {
    const actifs = KENITRA0417_ROWS.filter((r) => r.section !== "Paye et demissionne");
    expect(actifs).toHaveLength(69);
    for (const r of actifs) {
      const net = Math.round((r.montantDu - r.avance) * 100) / 100;
      expect(net).toBeGreaterThan(0);
    }
    const payes = KENITRA0417_ROWS.filter((r) => r.section === "Paye et demissionne");
    expect(payes).toHaveLength(39);
    for (const r of payes) expect(Math.round((r.montantDu - r.avance) * 100) / 100).toBe(0);
  });

  it("import idempotent, ignore les immatricules CNSS", () => {
    const s = blankState();
    // La fiche CHAKIR manque ici (nom différent) : l'import crée firm_chakir.
    const s1 = ensureFicheKenitra0417(s);
    expect(s1.paymentsAdded).toBe(108);
    expect(s1.totalBrut).toBe(KENITRA0417_TOTALS.brut);
    const s2 = ensureFicheKenitra0417(s);
    expect(s2.paymentsAdded).toBe(0);
    // Immatriculation CNSS -> versement ignoré (paie normale).
    const emp = s.employees[0];
    emp.cnss_number = "1234567";
    s.nonDeclarePayments = [];
    const s3 = ensureFicheKenitra0417(s);
    expect(s3.paymentsSkippedDeclared).toBeGreaterThanOrEqual(1);
  });

  it("régression victor : rejoué N fois = 1 seul salarié, 1 seul versement", () => {
    const s = blankState();
    ensureFicheKenitra0417(s);
    ensureFicheKenitra0417(s);
    ensureFicheKenitra0417(s);
    const victors = s.employees.filter(
      (e) => `${e.first_name} ${e.last_name}`.toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim() === "victor",
    );
    // Un seul « victor », sans placeholder, sans doublon de versement.
    expect(victors).toHaveLength(1);
    expect(victors[0].last_name).toBe("");
    expect(victors[0].matricule).toBe("ND-KN1017-016");
    expect(s.nonDeclarePayments!.filter((p) => p.employee_id === victors[0].id)).toHaveLength(1);
  });

  it("anti-doublon : versement déjà (re)créé par la décharge = non re-créé", () => {
    const s = blankState();
    ensureFicheKenitra0417(s);
    // La décharge a remplacé le pointage supprimé d'un salarié.
    const victim = s.nonDeclarePayments!.find((p) => p.id === "ndp-kn1017-2026-10-001")!;
    s.nonDeclarePayments = s.nonDeclarePayments!.filter((p) => p.id !== victim.id);
    s.nonDeclarePayments!.push({
      ...victim,
      id: "ndp-dchg1017-2026-10-001",
      periode: "du 04/10/2026 au 17/10/2026",
      note: "Décharge 04-17/10 v2",
      created_by: "import-decharge-DECHARGE-04-17-OCT-2026-V2",
    });
    const before = s.nonDeclarePayments!.length;
    const r = ensureFicheKenitra0417(s);
    // Le salarié garde son unique versement décharge : aucun doublon recréé.
    expect(r.paymentsSkippedDecharge).toBe(1);
    expect(s.nonDeclarePayments!.filter((p) => p.employee_id === victim.employee_id).length).toBe(1);
    expect(s.nonDeclarePayments!.length).toBe(before);
  });
});
