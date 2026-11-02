import { describe, expect, it } from "vitest";
import type { AppState, Employee } from "@/data/types";
import { buildMonthlyReport } from "./non-declares-report";

function state(): AppState {
  return {
    firms: [
      { id: "firm_chakir", name: "BELKORA CHAKIR", regime: "SMIG" },
      { id: "firm_pep", name: "Pépinière Belkora", regime: "SMAG" },
    ],
    employees: [
      { id: "e1", firm_id: "firm_chakir", first_name: "Mohamed", last_name: "Hiban", matricule: "M1", hire_date: "2026-10-01", contract_type: "CDD", base_hourly_rate: 17.92, monthly_hours: 191, dependents: 0, is_active: true, exit_date: "2026-10-23", exit_reason: "licenciement" },
      { id: "e2", firm_id: "firm_chakir", first_name: "Adil", last_name: "Ben Damo", matricule: "M2", hire_date: "2026-10-01", contract_type: "CDD", base_hourly_rate: 17.92, monthly_hours: 191, dependents: 1, is_active: true },
      { id: "e3", firm_id: "firm_pep", first_name: "Karim", last_name: "Zidane", hire_date: "2026-10-01", contract_type: "CDD", base_hourly_rate: 17.92, monthly_hours: 191, dependents: 0, is_active: true, cnss_number: "123456789" },
    ],
    nonDeclarePayments: [
      { id: "p1", firm_id: "firm_chakir", employee_id: "e1", year: 2026, month: 10, jours: 0, brut_verse: 1081.5, avance_deduite: 0, net_verse: 1081.5, mode: "especes", quinzaine: "Q2", note: "Wafacash — solde intégral", created_at: "2026-10-26T00:00:00.000Z", created_by: "import-caisse-test" },
      { id: "p2", firm_id: "firm_chakir", employee_id: "e2", year: 2026, month: 10, jours: 10, brut_verse: 2000, avance_deduite: 200, net_verse: 1800, mode: "especes", periode: "du 04/10/2026 au 17/10/2026", note: "Kenitra", created_at: "2026-10-18T00:00:00.000Z", created_by: "import-fiche-KENITRA" },
      { id: "orpheline", firm_id: "firm_chakir", employee_id: "fantome", year: 2026, month: 10, jours: 5, brut_verse: 500, avance_deduite: 0, net_verse: 500, mode: "especes", created_at: "2026-10-01T00:00:00.000Z" },
    ],
    cashMovements: [
      { id: "m1", firm_id: "firm_chakir", year: 2026, month: 10, date: "2026-10-21", sens: "in", kind: "alimentation", montant: 62000, acteur: "Khalifa", created_at: "x" },
      { id: "m2", firm_id: "firm_chakir", year: 2026, month: 10, date: "2026-10-23", sens: "in", kind: "alimentation", montant: null, acteur: "Nihad", note: "[À COMPLÉTER]", created_at: "x" },
      { id: "m3", firm_id: "firm_chakir", year: 2026, month: 10, date: "2026-10-23", sens: "out", kind: "transfert_wafacash", montant: 21700, acteur: "Khalifa", mode: "wafacash", created_at: "x" },
    ],
    payrollAttachments: [
      { id: "a1", firm_id: "firm_chakir", year: 2026, month: 10, kind: "mise_a_disposition", filename: "recu.pdf", mime: "application/pdf", size: 10, sha256: "abc", montant: 10000, uploaded_at: "2026-10-21T00:00:00.000Z" },
    ],
  } as unknown as AppState;
}

describe("rapport mensuel non-déclarés — exhaustif, réel, sans invention", () => {
  it("synthèse : mises (scannées + constatées) vs versé (détaillé), reliquat signé", () => {
    const r = buildMonthlyReport(state(), "firm_chakir", 2026, 10);
    expect(r.firmName).toBe("BELKORA CHAKIR");
    expect(r.synthese.effectifND).toBe(2);
    expect(r.synthese.netDetaille).toBe(2881.5); // 1081,5 + 1800 (orphelin hors périmètre, voir alerte)
    expect(r.synthese.misesScannees).toBe(10000);
    expect(r.synthese.misesConstatees).toBe(62000);
    expect(r.synthese.misesTotal).toBe(72000);
    expect(r.synthese.verseTotal).toBe(2881.5);
    expect(r.synthese.reliquat).toBe(69118.5);
    expect(r.synthese.equilibre).toBe(false);
    expect(r.synthese.aMatiere).toBe(true);
  });

  it("chaque versement est tracé à sa source, l'orphelin est signalé, jamais rattaché", () => {
    const r = buildMonthlyReport(state(), "firm_chakir", 2026, 10);
    expect(r.versements).toHaveLength(2);
    const waf = r.versements.find((v) => v.salarie.includes("Hiban"))!;
    expect(waf.source).toBe("dossier de caisse octobre 2026");
    expect(waf.soldeLicenciement).toBe(true);
    const kenitra = r.versements.find((v) => v.salarie.includes("Ben Damo"))!;
    expect(kenitra.source).toBe("fiche KENITRA");
    expect(r.alertes.some((a) => a.includes("hors périmètre") && a.includes("500,00"))).toBe(true);
  });

  it("montants inconnus exclus des totaux + alertés, jamais mis à 0", () => {
    const r = buildMonthlyReport(state(), "firm_chakir", 2026, 10);
    expect(r.mouvements.find((m) => m.acteur === "Nihad")!.montant).toBeNull();
    expect(r.alertes.some((a) => a.includes("[À COMPLÉTER]"))).toBe(true);
  });

  it("sorties : licencié non déclaré = solde versé + action écrite, pas de STC", () => {
    const r = buildMonthlyReport(state(), "firm_chakir", 2026, 10);
    const hiban = r.sorties.find((x) => x.salarie.includes("Hiban"))!;
    expect(hiban.dateSortie).toBe("2026-10-23");
    expect(hiban.declare).toBe(false);
    expect(hiban.percu).toBe(1081.5);
  });

  it("sorties : déclaré = STC à calculer (pas de STC inventé dans le rapport)", () => {
    const s = state();
    (s.employees as Employee[]).push({
      id: "e9", firm_id: "firm_pep", first_name: "Rachid", last_name: "S", matricule: "M9",
      hire_date: "2024-01-01", contract_type: "CDI", base_hourly_rate: 20, monthly_hours: 191,
      dependents: 0, is_active: false, cnss_number: "987654321",
      exit_date: "2026-10-23", exit_reason: "licenciement",
    });
    const r = buildMonthlyReport(s, "firm_pep", 2026, 10);
    const rachid = r.sorties.find((x) => x.salarie.includes("Rachid"))!;
    expect(rachid.declare).toBe(true);
    expect(rachid.cnss).toBe("987654321");
  });

  it("périmètre strict : ni autre mois ni autre entité", () => {
    const r = buildMonthlyReport(state(), "firm_chakir", 2026, 9);
    expect(r.versements).toHaveLength(0);
    expect(r.mouvements).toHaveLength(0);
    expect(r.sorties).toHaveLength(0);
    expect(r.synthese.aMatiere).toBe(false);
  });
});
