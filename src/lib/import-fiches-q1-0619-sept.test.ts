import { describe, expect, it } from "vitest";
import type { AppState } from "@/data/types";
import { seed } from "@/data/seed";
import {
  MBDQ1_ROWS, MBDQ1_TOTAUX, ensureFicheMbdQ1,
} from "./import-fiche-mbd-q1-0619-sept";
import {
  CKQ1_ROWS, CKQ1_TOTAUX, ensureFicheCkQ1,
} from "./import-fiche-ck-q1-0619-sept";
import {
  PBQ1_ROWS, PBQ1_TOTAUX, ensureFichePbQ1,
} from "./import-fiche-pb-q1-0619-sept";
import { versementDansQuinzaine } from "./non-declares";

const norm = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();

function blankState(): AppState {
  return { ...seed(), employees: [], nonDeclarePayments: [], cashMovements: [] } as unknown as AppState;
}

/**
 * Preuve de saisie : les 3 fiches d'émargement de la Q1 de septembre 2026
 * (06–19/09, Kénitra) — MBD 34 lignes, CHAKIR 3, Pépinière 6 — transcrites à
 * l'exact, rattachées en 09/2026 Q1, sans aucun doublon entre elles.
 */
describe("paie non-déclarée septembre Q1 2026 — 3 fiches Kénitra", () => {
  it("totaux fiches recomptés terme à terme (34 620 + 4 825 + 7 245)", () => {
    const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
    expect(MBDQ1_ROWS).toHaveLength(34);
    expect(PBQ1_ROWS).toHaveLength(6);
    expect(CKQ1_ROWS).toHaveLength(3);
    for (const [rows, tot] of [[MBDQ1_ROWS, MBDQ1_TOTAUX], [CKQ1_ROWS, CKQ1_TOTAUX], [PBQ1_ROWS, PBQ1_TOTAUX]] as const) {
      let brut = 0;
      for (const r of rows) brut = r2(brut + r.montantDu);
      expect(rows.length).toBe(tot.lignes);
      expect(brut).toBe(tot.brut);
      expect(tot.avances).toBe(0);
      expect(tot.remis).toBe(tot.brut); // avances à « — » sur les 3 fiches
    }
    expect(MBDQ1_TOTAUX.brut + CKQ1_TOTAUX.brut + PBQ1_TOTAUX.brut).toBe(46690);
  });

  it("43 humains distincts : aucun doublon entre les 3 fiches", () => {
    const all = [...MBDQ1_ROWS.map((r) => r.nom), ...CKQ1_ROWS.map((r) => r.nom), ...PBQ1_ROWS.map((r) => r.nom)];
    expect(all).toHaveLength(43);
    // Même patronyme ≠ même humain : la clé est le nom COMPLET normalisé.
    expect(new Set(all.map(norm)).size).toBe(43);
  });

  it("import complet : 43 salariés, 43 versements en 09/Q1, nets conformes", () => {
    const s = blankState();
    const rm = ensureFicheMbdQ1(s);
    const rc = ensureFicheCkQ1(s);
    const rp = ensureFichePbQ1(s);
    expect([rm.employeesAdded, rm.paymentsAdded]).toEqual([34, 34]);
    expect([rc.employeesAdded, rc.paymentsAdded]).toEqual([3, 3]);
    expect([rp.employeesAdded, rp.paymentsAdded]).toEqual([6, 6]);
    expect(rm.totalNet).toBe(34620);
    expect(rc.totalNet).toBe(4825);
    expect(rp.totalNet).toBe(7245);

    // Traçabilité : chaque versement porte mois, tag, période exacte et source.
    for (const p of s.nonDeclarePayments!) {
      expect(p.year).toBe(2026);
      expect(p.month).toBe(9);
      expect(p.quinzaine).toBe("Q1");
      expect(p.periode).toBe("du 06/09/2026 au 19/09/2026");
      expect(p.mode).toBe("especes");
      expect(p.created_by ?? "").toMatch(/^import-fiche-/);
    }
    // Appartenance entités : MBD → firm_miya, CK → entité Chakir, PB → firm_pep.
    const firmOf = (prefix: string): string => {
      const ids = new Set(
        (s.nonDeclarePayments ?? []).filter((p) => p.id.startsWith(prefix)).map((p) => p.firm_id),
      );
      expect(ids.size).toBe(1);
      return [...ids][0];
    };
    expect(firmOf("ndp-mbd-2026-09-")).toBe("firm_miya");
    expect(firmOf("ndp-pb-2026-09-")).toBe("firm_pep");
    const ckFirm = firmOf("ndp-ck-2026-09-");
    expect(s.firms.some((f) => f.id === ckFirm && f.name.toLowerCase().includes("chakir"))).toBe(true);

    // Étanchéité : aucun sans-CNSS en paie normale (tous créés sans CNSS).
    for (const e of s.employees) expect(e.cnss_number ?? "").toBe("");
    // Rien en octobre : ces fiches ne polluent pas le mois 10.
    expect((s.nonDeclarePayments ?? []).some((p) => p.month === 10)).toBe(false);
  });

  it("idempotent : rejoué sans doublon, immatriculés ignorés", () => {
    const s = blankState();
    ensureFicheMbdQ1(s);
    ensureFicheCkQ1(s);
    ensureFichePbQ1(s);
    const n = s.nonDeclarePayments!.length;
    const r2 = ensureFicheMbdQ1(s);
    ensureFicheCkQ1(s);
    ensureFichePbQ1(s);
    expect(r2.paymentsAdded).toBe(0);
    expect(s.nonDeclarePayments!.length).toBe(n);
    // Immatriculation CNSS → versement ignoré (paie normale).
    const emp = s.employees[0];
    emp.cnss_number = "123456789";
    s.nonDeclarePayments = [];
    const r3 = ensureFicheMbdQ1(s);
    expect(r3.paymentsSkippedDeclared).toBeGreaterThanOrEqual(1);
  });

  it("Q1 de septembre = 06–19/09 : les 43 versements y relèvent, jamais en octobre", () => {
    const s = blankState();
    ensureFicheMbdQ1(s);
    ensureFicheCkQ1(s);
    ensureFichePbQ1(s);
    for (const p of s.nonDeclarePayments!) {
      expect(versementDansQuinzaine(p, 2026, 9, "Q1")).toBe(true);
      expect(versementDansQuinzaine(p, 2026, 9, "Q2")).toBe(false);
      expect(versementDansQuinzaine(p, 2026, 10, "Q1")).toBe(false);
      expect(versementDansQuinzaine(p, 2026, 10, "Q2")).toBe(false);
    }
  });
});
