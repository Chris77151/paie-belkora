import { describe, expect, it } from "vitest";
import type { AppState, Employee } from "@/data/types";
import { seed } from "@/data/seed";
import { NIHAD_TOTAL, nihadTotal } from "./caisse-bilan";
import { ensureCaisseOctobre2026 } from "./import-caisse-oct2026";

function base(extra?: Partial<AppState>): AppState {
  const s = { ...seed(), employees: [], nonDeclarePayments: [], cashMovements: [] } as unknown as AppState;
  return { ...s, ...(extra ?? {}) };
}

const emp = (o: Partial<Employee>): Employee =>
  ({
    id: "x", firm_id: "f_chakir", first_name: "A", last_name: "B",
    hire_date: "2026-10-04", contract_type: "CDD", base_hourly_rate: 18,
    monthly_hours: 191, dependents: 0, is_active: true, ...o,
  }) as Employee;

describe("import-caisse-oct2026", () => {
  it("intègre les 14 versements Q2 (total 21 659,50) + journal + 3 sorties, sans doublon", () => {
    const s = base({
      firms: [
        { id: "firm_chakir", name: "BELKORA CHAKIR", regime: "SMIG" },
        { id: "firm_miya", name: "Miya", regime: "SMIG" },
        { id: "firm_pep", name: "Pep", regime: "SMAG" },
      ] as never,
      employees: [
        // doublon multi-entités volontaire : rattachement prioritaire Chakir, conflit signalé
        emp({ id: "e-hailam-ch", firm_id: "firm_chakir", first_name: "mohamed", last_name: "hailam" }),
        emp({ id: "e-hailam-mi", firm_id: "firm_miya", first_name: "mohamed", last_name: "hailam" }),
      ],
    });
    const r1 = ensureCaisseOctobre2026(s);
    expect(r1.paymentsAdded).toBe(14);
    expect(s.nonDeclarePayments!.filter((p) => p.id.startsWith("ndp-caisse-2026-10-")).length).toBe(14);
    expect(s.nonDeclarePayments!.every((p) => p.quinzaine === "Q2")).toBe(true);
    expect(nihadTotal()).toBe(NIHAD_TOTAL);
    expect(r1.totalNet).toBe(21659.5);
    // journal : 9 mouvements (dont 3 [À COMPLÉTER] sans montant)
    expect(r1.mouvementsAdded).toBe(9);
    expect(s.cashMovements!.filter((m) => m.montant == null)).toHaveLength(3);
    // sorties des 3 licenciés au 23/10
    expect(r1.sortiesMarquees).toBe(3);
    for (const name of ["Mohamed Sekrati", "Mohamed Naaija", "Hanane Lhmar"]) {
      const e = s.employees.find((x) => `${x.first_name} ${x.last_name}`.toLowerCase() === name.toLowerCase() || x.matricule?.startsWith("ND-CAISSE10"));
      expect(e, name).toBeDefined();
    }
    const sekrati = s.employees.find((x) => x.first_name.toLowerCase() === "mohamed" && x.last_name.toLowerCase().includes("sekrat"));
    expect(sekrati?.exit_date).toBe("2026-10-23");
    expect(sekrati?.exit_reason).toBe("licenciement");
    expect(sekrati?.is_active).toBe(false);
    // conflit multi-entités signalé (hailam ×2)
    expect(r1.conflits.some((c) => c.name === "Mohamed Hiban")).toBe(true);

    // rejoué : strictement idempotent
    const n1 = { pay: s.nonDeclarePayments!.length, mov: s.cashMovements!.length, emp: s.employees.length };
    const r2 = ensureCaisseOctobre2026(s);
    expect(r2.paymentsAdded).toBe(0);
    expect(r2.mouvementsAdded).toBe(0);
    expect(r2.sortiesMarquees).toBe(0);
    expect({ pay: s.nonDeclarePayments!.length, mov: s.cashMovements!.length, emp: s.employees.length }).toEqual(n1);
  });

  it("un salarié déjà immatriculé CNSS est ignoré ici et versé à la liste STC", () => {
    const s = base({
      firms: [{ id: "firm_chakir", name: "BELKORA CHAKIR", regime: "SMIG" }] as never,
      employees: [emp({ id: "e-dec", firm_id: "firm_chakir", first_name: "mohamed", last_name: "sekkrati", cnss_number: "123456789" })],
    });
    const r = ensureCaisseOctobre2026(s);
    // 13 versements non déclarés + 1 déclaré ignoré
    expect(r.paymentsAdded).toBe(13);
    expect(r.paymentsSkippedDeclared).toBe(1);
    expect(r.stcRequis).toHaveLength(1);
    expect(r.stcRequis[0].employee_id).toBe("e-dec");
    // …mais sa sortie licenciement est quand même marquée
    const e = s.employees.find((x) => x.id === "e-dec")!;
    expect(e.exit_date).toBe("2026-10-23");
    expect(e.exit_reason).toBe("licenciement");
    expect(r.sortiesMarquees).toBe(3);
  });
});
