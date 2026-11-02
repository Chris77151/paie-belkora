import { describe, expect, it } from "vitest";
import {
  EVAL_TEMPLATE_COLUMNS,
  classifyEvalRow,
  customRiskFromEval,
  horizonOfEvalEcheance,
  parseEvaluationAoA,
  riskActionFromEval,
  workbookEvaluationTemplate,
} from "./risk-evaluation-io";

const HEADER = EVAL_TEMPLATE_COLUMNS;
const row = (over: (string | number)[] = []): (string | number)[] => {
  const r: (string | number)[] = [
    "", "Collecte des données", "Conformité sociale",
    "Absence de contrôle des entrées → salarié non déclaré → majoration",
    "art. 24 CT", 4, 4,
    "Revue hebdo des embauches", "Détectif", "Manuel", "Moyen", "PV du 12/03",
    "", "", "", "", "",
    "Gestionnaire de paie", "CT", "2026-11-15", "RAS",
  ];
  over.forEach((v, i) => { r[i] = v; });
  return r;
};

describe("risk-evaluation-io (fiche vierge + analyse auto)", () => {
  it("gabarit vierge : classeur XLSX non vide, 2 onglets", async () => {
    const bytes = workbookEvaluationTemplate();
    expect(bytes.length).toBeGreaterThan(1000);
    expect(bytes[0]).toBe(0x50); // ZIP (PK)
    expect(bytes[1]).toBe(0x4b);
  });

  it("parse + classification d'une ligne valide (3x4=12 → élevé, à réduire)", () => {
    const r = row();
    r[5] = 3;
    const { rows, errors } = parseEvaluationAoA([HEADER, r]);
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0].step).toBe("collecte");
    expect(rows[0].horizon).toBe("CT");
    const c = classifyEvalRow(rows[0], 9);
    expect(c.score).toBe(12);
    expect(c.level).toBe("eleve"); // seuils params.ts : ≤4 faible, ≤9 modéré, ≤14 élevé
    expect(c.treatment).toBe("Réduire");
  });

  it("codes acceptés comme libellés FR, horizon vide = MT", () => {
    const r = row();
    r[1] = "calcul"; r[2] = "fiscal"; r[5] = 2; r[6] = 2; r[18] = "";
    const { rows, errors } = parseEvaluationAoA([HEADER, r]);
    expect(errors).toEqual([]);
    expect(rows[0].horizon).toBe("MT");
    const c = classifyEvalRow(rows[0], 9);
    expect(c.score).toBe(4);
    expect(c.treatment).toBe("Accepter");
  });

  it("erreurs bloquantes : P hors 1-5, étape inconnue, événement vide, horizon faux, échéance mal formée", () => {
    const badP = row(); badP[5] = 6;
    const badStep = row(); badStep[1] = "paie magique";
    const badEvent = row(); badEvent[3] = "RAS";
    const badHz = row(); badHz[18] = "XX";
    const badDue = row(); badDue[19] = "15/11/2026";
    const { rows, errors } = parseEvaluationAoA([HEADER, badP, badStep, badEvent, badHz, badDue]);
    expect(rows).toHaveLength(0);
    expect(errors).toHaveLength(5);
    expect(errors.map((e) => e.line)).toEqual([1, 2, 3, 4, 5]);
  });

  it("lignes vides ignorées, contrôle 2 optionnel", () => {
    const r = row();
    r[12] = "Contre-appel du tiers"; r[13] = "Correctif"; r[14] = "Manuel"; r[15] = "Moyen"; r[16] = "";
    const { rows, errors } = parseEvaluationAoA([HEADER, [], [""], r]);
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0].controls).toHaveLength(2);
    expect(rows[0].controls[1].evidence).toBe(""); // preuve vide = non prouvé à la matérialisation
    expect(rows[0].controls[0].evidence).toBe("PV du 12/03");
  });

  it("matérialisation : CustomRisk + RiskAction (nulle sans responsable/échéance)", () => {
    const { rows } = parseEvaluationAoA([HEADER, row()]);
    const c = classifyEvalRow(rows[0], 9);
    const risk = customRiskFromEval(c, { id: "cr1", firm_id: "f1", ref: "L01" });
    expect(risk.ref).toBe("L01");
    expect(risk.controls[0].proven).toBe(true);
    const act = riskActionFromEval(c, { id: "a1", firm_id: "f1", risk_ref: "L01" });
    expect(act).not.toBeNull();
    expect(act!.owner).toBe("Gestionnaire de paie");
    expect(act!.horizon).toBe("CT");
    const noOwner = classifyEvalRow({ ...rows[0], owner: "", due: "" }, 9);
    expect(riskActionFromEval(noOwner, { id: "a2", firm_id: "f1", risk_ref: "L01" })).toBeNull();
  });

  it("horizon du plan 2.4 : immediat/1mois → CT, 3/6mois → MT", () => {
    expect(horizonOfEvalEcheance("immediat")).toBe("CT");
    expect(horizonOfEvalEcheance("1mois")).toBe("CT");
    expect(horizonOfEvalEcheance("3mois")).toBe("MT");
    expect(horizonOfEvalEcheance("6mois")).toBe("MT");
  });
});
