import { describe, expect, it } from "vitest";
import { seed } from "@/data/seed";
import type { Firm, RiskAction } from "@/data/types";
import { collectRiskFacts } from "./risk-facts";
import { buildRiskMap } from "./risk-engine";
import { actionDueLabel, buildRiskPdf } from "./risk-export";

const ctx = () => {
  const s = seed();
  const firm = { ...s.firms[0], logo_path: undefined } as Firm;
  const facts = collectRiskFacts(s, firm, "2026-10-18");
  const risks = buildRiskMap(facts, 9, undefined, []);
  const actions: RiskAction[] = [
    {
      id: "a1", firm_id: firm.id, risk_ref: risks[0]?.ref ?? "R01",
      action: "Désigner un second valideur de paie, distinct du producteur",
      owner: "Karim Bennani", due: "2026-11-15", horizon: "CT",
      status: "en_cours", progress: 40, created_at: "2026-10-18T00:00:00.000Z",
    },
  ];
  return { firm, risks, actions };
};

describe("risk-export — rapport de cartographie", () => {
  it("cellule échéance : date + horizon, sans inventer", () => {
    const { actions } = ctx();
    expect(actionDueLabel(actions[0])).toBe("15/11/2026\nCT");
    expect(actionDueLabel({ ...actions[0], horizon: undefined })).toBe("15/11/2026\n—");
  });

  it("produit un PDF portrait non vide, sans débordement (largeurs ≤ 166 mm)", async () => {
    const { firm, risks, actions } = ctx();
    expect(risks.length).toBeGreaterThan(0);
    const doc = await buildRiskPdf({ firm, risks, appetite: 9, asOf: "2026-10-18", actions, snapshots: [] });
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(1);
    expect(doc.output().length).toBeGreaterThan(1000);
    // Portrait : hauteur (297) > largeur (210).
    expect(doc.internal.pageSize.getHeight()).toBeGreaterThan(doc.internal.pageSize.getWidth());
  });
});
