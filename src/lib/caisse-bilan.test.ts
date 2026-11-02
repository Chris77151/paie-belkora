import { describe, expect, it } from "vitest";
import {
  NIHAD_ROWS,
  NIHAD_TOTAL,
  WAFACASH_ENVOYE,
  WAFACASH_FRAIS,
  WAFACASH_RELIQUAT,
  WAFACASH_TOTAL_KHALIFA,
  YOUSSEF_TOTAL,
  bilanCaisse,
  cashTotals,
  ecartsOctobre2026,
  groupEcarts,
  matchExistant,
  nihadTotal,
  verifieComplementKhalifa,
  type Ecart,
} from "./caisse-bilan";
import { ecartsDecharge0417 } from "./import-decharge-04-17-oct";
import type { CashMovement, Employee } from "@/data/types";

const emp = (o: Partial<Employee>): Employee =>
  ({
    id: "x", firm_id: "f_ch", first_name: "A", last_name: "B",
    hire_date: "2026-10-04", contract_type: "CDD", base_hourly_rate: 18,
    monthly_hours: 191, dependents: 0, is_active: true, ...o,
  }) as Employee;

describe("caisse-bilan — montants du dossier (jamais recalculés à la main)", () => {
  it("le lot des 14 totalise 21 659,50 DH", () => {
    expect(nihadTotal()).toBe(NIHAD_TOTAL);
    expect(NIHAD_TOTAL).toBe(21659.5);
  });

  it("reliquat Wafacash = 21 700 − 21 659,5 = 40,50", () => {
    expect(Math.round((WAFACASH_ENVOYE - NIHAD_TOTAL + Number.EPSILON) * 100) / 100).toBe(WAFACASH_RELIQUAT);
  });

  it("frais Wafacash = 21 870,09 − 21 700 = 170,09 (charge, hors paie)", () => {
    expect(Math.round((WAFACASH_TOTAL_KHALIFA - WAFACASH_ENVOYE + Number.EPSILON) * 100) / 100).toBe(WAFACASH_FRAIS);
  });

  it("vagues Youssef : 32 100 + 44 895 = 76 995", () => {
    expect(YOUSSEF_TOTAL).toBe(76995);
  });

  it("complément Khalifa : 62 000 + 14 995 − 76 995 = 0", () => {
    expect(verifieComplementKhalifa()).toEqual({ attendu: 0, ok: true });
  });

  it("les 3 licenciés reçoivent le solde intégral (3 235 + 2 040 + 2 025 = 7 300)", () => {
    const soldes = NIHAD_ROWS.filter((r) => r.licencie).reduce((t, r) => t + r.montant, 0);
    expect(soldes).toBe(7300);
  });
});

describe("cashTotals — montants null ignorés, jamais mis à 0", () => {
  const mv = (o: Partial<CashMovement>): CashMovement =>
    ({ id: "m", firm_id: "f", year: 2026, month: 10, date: "2026-10-21", sens: "in", kind: "alimentation", ...o }) as CashMovement;

  it("ignore les [À COMPLÉTER] et bloque le solde", () => {
    const t = cashTotals([mv({ montant: 62000 }), mv({ montant: null, acteur: "Nihad" })]);
    expect(t.inMontants).toBe(62000);
    expect(t.inConnus).toHaveLength(1);
    expect(t.solde).toBeNull();
  });

  it("solde exact quand tout est chiffré", () => {
    const t = cashTotals([
      mv({ montant: 62000 }), mv({ montant: 14995 }),
      mv({ sens: "out", kind: "versement_agrege", montant: 32100 }),
      mv({ sens: "out", kind: "versement_agrege", montant: 44895 }),
    ]);
    expect(t.outMontants).toBe(76995);
    expect(t.solde).toBe(0);
  });
});

describe("matchExistant — correspondance aux fiches existantes", () => {
  const staff = [
    emp({ id: "e1", firm_id: "f_ch", first_name: "mohamed", last_name: "hailam" }),
    emp({ id: "e2", firm_id: "f_mi", first_name: "mohamed", last_name: "hailam" }),
    emp({ id: "e3", firm_id: "f_ch", first_name: "driss", last_name: "jibli" }),
  ];

  it("retrouve le salarié et signale le doublon multi-entités", () => {
    const r = matchExistant(staff, ["f_ch", "f_mi", "f_pep"], "Mohamed Hiban", "mohamed hailam");
    expect(r.employee?.id).toBe("e1");
    expect(r.conflits).toEqual(["f_mi"]);
  });

  it("priorise le nom transmis sur le nom vérifié", () => {
    const r = matchExistant([...staff, emp({ id: "e4", firm_id: "f_ch", first_name: "mohamed", last_name: "hiban" })], ["f_ch"], "Mohamed Hiban", "mohamed hailam");
    expect(r.employee?.id).toBe("e4");
  });

  it("ne crée jamais : absent → null", () => {
    expect(matchExistant(staff, ["f_ch"], "Inconnu X", "inconnu x").employee).toBeNull();
  });

  it("retrouve une fiche à placeholder (« victor », « - ») depuis « victor »", () => {
    const r = matchExistant(
      [...staff, emp({ id: "e5", firm_id: "f_mi", first_name: "victor", last_name: "-" })],
      ["f_mi"],
      "victor",
      "victor",
    );
    expect(r.employee?.id).toBe("e5");
  });
});

describe("bilanCaisse — rapprochement unifié", () => {
  it("mises (scannées + constatées) vs versé (détaillé + agrégés)", () => {
    const b = bilanCaisse({
      firmId: "f", year: 2026, month: 10,
      misesScannees: 0,
      mouvements: [
        { id: "a", firm_id: "f", year: 2026, month: 10, date: "2026-10-21", sens: "in", kind: "alimentation", montant: 62000, created_at: "x" } as CashMovement,
        { id: "b", firm_id: "f", year: 2026, month: 10, date: "2026-10-22", sens: "in", kind: "complement", montant: 14995, created_at: "x" } as CashMovement,
        { id: "c", firm_id: "f", year: 2026, month: 10, date: "2026-10-21", sens: "out", kind: "versement_agrege", montant: 32100, created_at: "x" } as CashMovement,
        { id: "d", firm_id: "f", year: 2026, month: 10, date: "2026-10-22", sens: "out", kind: "versement_agrege", montant: 44895, created_at: "x" } as CashMovement,
      ],
      versements: [{ net_verse: 1000 }, { net_verse: 500.5 }] as never,
    });
    expect(b.mises).toBe(76995);
    expect(b.verseDetaille).toBe(1500.5);
    expect(b.verseAgreges).toBe(76995);
    expect(b.verseTotal).toBe(78495.5);
    expect(b.reliquat).toBe(-1500.5);
    expect(b.equilibre).toBe(false);
    expect(b.aMatiere).toBe(true);
  });
});

describe("groupEcarts — écarts structurés par famille de lecture", () => {
  const all: Ecart[] = [...ecartsOctobre2026(), ...ecartsDecharge0417()];

  it("les 11 écarts documentés portent catégorie + action explicite", () => {
    expect(all).toHaveLength(11);
    for (const e of all) {
      expect(["a_traiter", "constat", "charge_hors_paie", "en_attente"]).toContain(e.categorie);
      expect(e.action.trim().length).toBeGreaterThan(0);
      expect(e.detail.trim().length).toBeGreaterThan(0);
    }
  });

  it("groupes dans l'ordre d'affichage, vides omis, sans perte", () => {
    const groups = groupEcarts(all);
    expect(groups.map((g) => g.key)).toEqual(["a_traiter", "en_attente", "charge_hors_paie", "constat"]);
    expect(groups.reduce((a, g) => a + g.items.length, 0)).toBe(11);
    // L'action d'abord : reliquat Wafacash et avances Abderrahim en tête.
    expect(groups[0].items.map((e) => e.label)).toContain(
      "Reliquat Wafacash chez Mostafa : 40,50 DH",
    );
    // Constats vérifiés en fin : complément Khalifa classé, aucun ouvrier inventé.
    const constats = groups[groups.length - 1].items.map((e) => e.label);
    expect(constats.some((l) => l.includes("Complément Khalifa"))).toBe(true);
    expect(constats.some((l) => l.includes("69 (4 + 12 + 17 + 36)"))).toBe(true);
  });

  it("charges hors paie isolées : jamais imputables aux salaires", () => {
    const groups = groupEcarts(all);
    const charges = groups.find((g) => g.key === "charge_hors_paie")!;
    expect(charges.items.map((e) => e.label)).toContain("Frais Wafacash : 170,09 DH");
    for (const e of charges.items) expect(e.action).toMatch(/hors paie|charges/);
  });

  it("en attente : rattachement MIYA/Kénitra, décision explicite", () => {
    const groups = groupEcarts(all);
    const attente = groups.find((g) => g.key === "en_attente")!;
    expect(attente.items).toHaveLength(1);
    expect(attente.items[0].label).toContain("Entité payeuse MIYA");
    expect(attente.items[0].action).toContain("gérance");
  });
});
