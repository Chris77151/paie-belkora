import { describe, expect, it } from "vitest";
import {
  backfillPeriodes, buildPayment, deriveImportPeriode, exactPeriodeLabel, isNonDeclare, lastDayOfMonth,
  parsePeriodeRange, paymentPeriodLabel, paymentsOfFirmPeriod, paymentsOfNonDeclares,
  periodOptionsFor, quinzaineLabel, quinzaineRange, resolveFicheQuinzaine, resolveFicheQuinzaineAvecAttestation,
  totalsByFirm, totalsOf, versementDansPeriode, versementDansQuinzaine,
} from "./non-declares";
import type { AppState } from "@/data/types";

const emp = (id: string, firm_id: string, cnss?: string) =>
  ({
    id, firm_id, first_name: "A", last_name: "B", hire_date: "2025-01-01",
    contract_type: "CDI", base_hourly_rate: 17.92, monthly_hours: 191,
    dependents: 0, is_active: true, cnss_number: cnss,
  }) as never;

describe("non-declares", () => {
  it("sans CNSS = suivi ici, avec CNSS = paie normale", () => {
    expect(isNonDeclare(emp("1", "f1") as never)).toBe(true);
    expect(isNonDeclare(emp("2", "f1", "  ") as never)).toBe(true);
    expect(isNonDeclare(emp("3", "f1", "123") as never)).toBe(false);
  });

  it("net = brut - avance (jamais saisi)", () => {
    const p = buildPayment({
      id: "p1", firm_id: "f1", employee_id: "e1", year: 2026, month: 6,
      jours: 26, brut_verse: 3000, avance_deduite: 200, mode: "especes",
      created_at: "2026-06-30",
    });
    expect(p.net_verse).toBe(2800);
  });

  it("totaux par entité et par période, sans mélange", () => {
    const s = {
      firms: [{ id: "f1", name: "Miya" }, { id: "f2", name: "Ahmed" }],
      employees: [emp("e1", "f1"), emp("e2", "f1", "999"), emp("e3", "f2")],
      nonDeclarePayments: [
        { id: "p1", firm_id: "f1", employee_id: "e1", year: 2026, month: 6, jours: 26, brut_verse: 3000, avance_deduite: 0, net_verse: 3000, mode: "especes", created_at: "2026-06-30" },
        { id: "p2", firm_id: "f2", employee_id: "e3", year: 2026, month: 6, jours: 20, brut_verse: 2000, avance_deduite: 100, net_verse: 1900, mode: "especes", created_at: "2026-06-30" },
      ],
    } as unknown as AppState;
    const t = totalsOf(s.nonDeclarePayments!.filter((p) => p.firm_id === "f1"));
    expect(t.net).toBe(3000);
    const byFirm = totalsByFirm(s, s.firms as never, 2026, 6);
    expect(byFirm.find((x) => x.firm_id === "f1")!.effectifND).toBe(1);
    expect(byFirm.find((x) => x.firm_id === "f2")!.net).toBe(1900);
  });

  it("les quinzaines suivent le référentiel réel (repli civil hors référentiel)", () => {
    expect(lastDayOfMonth(2026, 2)).toBe(28);
    expect(lastDayOfMonth(2024, 2)).toBe(29); // bissextile
    expect(lastDayOfMonth(2026, 10)).toBe(31);
    // Référentiel : vraies quinzaines de paie, pas des demi-mois civils.
    expect(quinzaineLabel(2026, 9, "Q1")).toBe("du 06/09/2026 au 19/09/2026");
    expect(quinzaineLabel(2026, 9, "Q2")).toBe("du 20/09/2026 au 03/10/2026");
    expect(quinzaineLabel(2026, 10, "Q1")).toBe("du 04/10/2026 au 17/10/2026");
    expect(quinzaineLabel(2026, 10, "Q2")).toBe("du 18/10/2026 au 31/10/2026");
    // Repli civil pour un mois sans fiche connue.
    expect(quinzaineLabel(2026, 11, "Q1")).toBe("du 01/11/2026 au 15/11/2026");
    expect(quinzaineLabel(2026, 2, "Q2")).toBe("du 16/02/2026 au 28/02/2026");
    const p = buildPayment({
      id: "p", firm_id: "f", employee_id: "e", year: 2026, month: 10,
      jours: 12, brut_verse: 1000, avance_deduite: 0, mode: "especes",
      quinzaine: "Q1", periode: "du 20/09/2026 au 03/10/2026", created_at: "2026-10-05",
    });
    expect(paymentPeriodLabel(p)).toBe("10/2026 · Q1 (du 20/09/2026 au 03/10/2026)");
  });

  it("backfill : versement importé sans période exacte = intact, jamais inventé", () => {
    const s = {
      nonDeclarePayments: [
        { id: "a", firm_id: "f", employee_id: "e", year: 2026, month: 10, jours: 1, brut_verse: 100, net_verse: 100, mode: "especes", created_at: "x", created_by: "import-fiche-12/EM-2026-10-MIYA" },
        { id: "b", firm_id: "f", employee_id: "e", year: 2026, month: 10, jours: 1, brut_verse: 100, net_verse: 100, mode: "especes", created_at: "x", created_by: "saisie-manuelle", quinzaine: "Q2" as const, periode: "du 18/10/2026 au 31/10/2026" },
      ],
    } as unknown as AppState;
    expect(backfillPeriodes(s)).toBe(0);
    expect(s.nonDeclarePayments![0].month).toBe(10);
    expect(s.nonDeclarePayments![0].quinzaine).toBeUndefined();
    expect(s.nonDeclarePayments![0].periode).toBeUndefined();
    expect(s.nonDeclarePayments![1].periode).toBe("du 18/10/2026 au 31/10/2026"); // saisie intacte
    expect(backfillPeriodes(s)).toBe(0);
  });

  it("exactPeriodeLabel : période fiche unique, multiples, ou vide", () => {
    expect(exactPeriodeLabel([])).toBe("");
    expect(exactPeriodeLabel([{ periode: "du 20/09/2026 au 03/10/2026" }, { periode: "du 20/09/2026 au 03/10/2026" }])).toBe("du 20/09/2026 au 03/10/2026");
    expect(exactPeriodeLabel([{ periode: "du 01/09/2026 au 15/09/2026" }, { periode: "du 16/09/2026 au 30/09/2026" }])).toBe("du 01/09/2026 au 15/09/2026 / du 16/09/2026 au 30/09/2026");
    expect(exactPeriodeLabel([{ periode: undefined }, { periode: "  " }])).toBe("");
  });

  it("resolveFicheQuinzaine : exact versement, puis exact lot, puis manuel — JAMAIS de générique inventé", () => {
    // Cas réel : fiche Kenitra 04–17/10 affichée sous filtre Q1 → pas de « du 01/10 au 15/10 ».
    expect(resolveFicheQuinzaine("", "du 04/10/2026 au 17/10/2026", "du 01/10/2026 au 15/10/2026")).toBe("du 04/10/2026 au 17/10/2026");
    expect(resolveFicheQuinzaine("du 04/10/2026 au 17/10/2026", "du 20/09/2026 au 03/10/2026", "")).toBe("du 04/10/2026 au 17/10/2026");
    expect(resolveFicheQuinzaine("", "", "du 04/10/2026 au 17/10/2026")).toBe("du 04/10/2026 au 17/10/2026");
    // Sans aucune source : vide affiché tel quel, jamais de Q1/Q2 généré.
    expect(resolveFicheQuinzaine("", "", "")).toBe("");
    expect(resolveFicheQuinzaine(undefined, "", "  ")).toBe("");
  });

  it("resolveFicheQuinzaineAvecAttestation : frappe attestée respectée, sinon exact", () => {
    // L'employeur recopie « du 01/10/2026 au 15/10/2026 » depuis sa fiche : la fiche
    // l'imprime tel quel même si les versements portent une autre période exacte.
    expect(resolveFicheQuinzaineAvecAttestation("du 01/10/2026 au 15/10/2026", "du 20/09/2026 au 03/10/2026", "du 20/09/2026 au 03/10/2026", true)).toBe("du 01/10/2026 au 15/10/2026");
    // Frappe vide malgré attestation : repli sur l'exact (jamais de vide masqué).
    expect(resolveFicheQuinzaineAvecAttestation("  ", "du 04/10/2026 au 17/10/2026", "", true)).toBe("du 04/10/2026 au 17/10/2026");
    // Sans attestation : l'exact prime, comme resolveFicheQuinzaine.
    expect(resolveFicheQuinzaineAvecAttestation("du 01/10/2026 au 15/10/2026", "du 20/09/2026 au 03/10/2026", "", false)).toBe("du 20/09/2026 au 03/10/2026");
    expect(resolveFicheQuinzaineAvecAttestation("", "", "", false)).toBe("");
  });

  it("versementDansQuinzaine : tag prioritaire, sinon chevauchement réel, jamais de perte", () => {
    // Tag explicite : foi au tag (Q1/Q2 = quinzaines réelles du mois de rattachement).
    expect(versementDansQuinzaine({ quinzaine: "Q1", periode: "du 20/09/2026 au 03/10/2026" }, 2026, 9, "Q2")).toBe(false);
    expect(versementDansQuinzaine({ quinzaine: "Q2", periode: "du 20/09/2026 au 03/10/2026" }, 2026, 9, "Q2")).toBe(true);
    // Fiche Kenitra 04–17/10 SANS tag : Q1 d'octobre (04–17/10) et elle seule.
    const kenitra = { periode: "du 04/10/2026 au 17/10/2026" };
    expect(versementDansQuinzaine(kenitra, 2026, 10, "Q1")).toBe(true);
    expect(versementDansQuinzaine(kenitra, 2026, 10, "Q2")).toBe(false);
    expect(versementDansQuinzaine(kenitra, 2026, 9, "Q2")).toBe(false);
    // Fiche 20/09–03/10 SANS tag : Q2 de septembre (20/09–03/10) et elle seule.
    const sept = { periode: "du 20/09/2026 au 03/10/2026" };
    expect(versementDansQuinzaine(sept, 2026, 9, "Q2")).toBe(true);
    expect(versementDansQuinzaine(sept, 2026, 9, "Q1")).toBe(false);
    expect(versementDansQuinzaine(sept, 2026, 10, "Q1")).toBe(false);
    expect(versementDansQuinzaine(sept, 2026, 10, "Q2")).toBe(false);
    // Ni tag ni période lisible : mois entier uniquement.
    expect(versementDansQuinzaine({}, 2026, 10, "Q1")).toBe(false);
    expect(versementDansQuinzaine({ periode: "illisible" }, 2026, 10, "Q1")).toBe(false);
  });

  it("parsePeriodeRange / quinzaineRange : référentiel réel puis repli civil", () => {
    expect(parsePeriodeRange("du 04/10/2026 au 17/10/2026")).toEqual({ from: "2026-10-04", to: "2026-10-17" });
    expect(parsePeriodeRange("  DU 1/9/2026 AU 15/9/2026 ")).toEqual({ from: "2026-09-01", to: "2026-09-15" });
    expect(parsePeriodeRange("")).toBeNull();
    expect(parsePeriodeRange("n'importe quoi")).toBeNull();
    expect(parsePeriodeRange("du 17/10/2026 au 04/10/2026")).toBeNull(); // inversé
    expect(quinzaineRange(2026, 9, "Q1")).toEqual({ from: "2026-09-06", to: "2026-09-19" });
    expect(quinzaineRange(2026, 9, "Q2")).toEqual({ from: "2026-09-20", to: "2026-10-03" });
    expect(quinzaineRange(2026, 10, "Q1")).toEqual({ from: "2026-10-04", to: "2026-10-17" });
    expect(quinzaineRange(2026, 10, "Q2")).toEqual({ from: "2026-10-18", to: "2026-10-31" });
    expect(quinzaineRange(2026, 11, "Q1")).toEqual({ from: "2026-11-01", to: "2026-11-15" }); // repli civil
    expect(quinzaineRange(2026, 2, "Q2")).toEqual({ from: "2026-02-16", to: "2026-02-28" }); // repli civil
  });

  it("backfill : fiche 20/09–03/10 rangée en octobre ramenée en 09/Q2 (correction)", () => {
    const s = {
      nonDeclarePayments: [
        { id: "m", firm_id: "f", employee_id: "e", year: 2026, month: 10, jours: 1, brut_verse: 100, net_verse: 100, mode: "especes", created_at: "x", created_by: "import-fiche-12/EM-2026-10-MIYA", quinzaine: "Q1" as const, periode: "du 20/09/2026 au 03/10/2026" },
      ],
    } as unknown as AppState;
    expect(backfillPeriodes(s)).toBe(1);
    expect(s.nonDeclarePayments![0].month).toBe(9);
    expect(s.nonDeclarePayments![0].quinzaine).toBe("Q2");
    expect(s.nonDeclarePayments![0].periode).toBe("du 20/09/2026 au 03/10/2026");
    expect(backfillPeriodes(s)).toBe(0); // idempotent : déjà correct
  });

  it("periodOptionsFor : options déduites des périodes exactes importées, Q1/Q2 en repli", () => {
    const pays = [
      { id: "a", net_verse: 1000, periode: "du 04/10/2026 au 17/10/2026" },
      { id: "b", net_verse: 2000, periode: "du 04/10/2026 au 17/10/2026" },
      { id: "c", net_verse: 500, periode: "du 20/09/2026 au 03/10/2026" },
      { id: "d", net_verse: 100, quinzaine: "Q2" },
      { id: "e", net_verse: 50 },
    ] as never[];
    const opts = periodOptionsFor(pays as never, 2026, 10);
    // Mois entier + 1 période exacte hors référentiel (20/09–03/10 = Q2 de
    // septembre, pas d'octobre) + Q1 + Q2. La fiche 04–17/10, QUI EST la Q1
    // d'octobre, ne fait PAS d'option séparée (anti-doublon).
    expect(opts.map((o) => o.key)).toEqual([
      "all",
      "periode:du 20/09/2026 au 03/10/2026",
      "Q1",
      "Q2",
    ]);
    expect(opts[0]).toMatchObject({ count: 5 });
    expect(opts[1]).toMatchObject({ count: 1, net: 500 });
    // Q1/Q2 d'octobre = quinzaines réelles : a,b (04–17/10) sous Q1 ; d (tag Q2)
    // sous Q2 ; c (20/09–03/10, Q2 de septembre) sous aucune des deux.
    const q1 = opts.find((o) => o.key === "Q1")!;
    const q2 = opts.find((o) => o.key === "Q2")!;
    expect(q1).toMatchObject({ count: 2, net: 3000 });
    expect(q2).toMatchObject({ count: 1, net: 100 });
    expect(q1.label).toContain("du 04/10/2026 au 17/10/2026");
    expect(q2.label).toContain("du 18/10/2026 au 31/10/2026");
  });

  it("versementDansPeriode : période exacte stricte, Q1/Q2 en repli, sans invention", () => {
    const kenitra = { periode: "du 04/10/2026 au 17/10/2026" };
    expect(versementDansPeriode(kenitra, 2026, 10, "periode:du 04/10/2026 au 17/10/2026")).toBe(true);
    expect(versementDansPeriode(kenitra, 2026, 10, "periode:du 20/09/2026 au 03/10/2026")).toBe(false);
    expect(versementDansPeriode(kenitra, 2026, 10, "Q1")).toBe(true); // repli : quinzaine réelle 04–17/10
    expect(versementDansPeriode(kenitra, 2026, 10, "Q2")).toBe(false); // 04–17/10 ne touche pas 18–31/10
    expect(versementDansPeriode({ quinzaine: "Q2" }, 2026, 10, "periode:du 04/10/2026 au 17/10/2026")).toBe(false);
    expect(versementDansPeriode({ quinzaine: "Q2" }, 2026, 10, "Q2")).toBe(true);
    expect(versementDansPeriode({}, 2026, 10, "all")).toBe(true);
    expect(versementDansPeriode({}, 2026, 10, "Q1")).toBe(false); // ni tag ni période : mois entier uniquement
    expect(versementDansPeriode({}, 2026, 10, "cle-inconnue")).toBe(true); // repli sûr
  });

  it("régularisé = sortie COMPLÈTE du processus (historique conservé, pilotage purgé)", () => {
    const s = {
      firms: [{ id: "f1", name: "Miya" }],
      employees: [emp("e1", "f1"), emp("e2", "f1")],
      nonDeclarePayments: [
        { id: "p1", firm_id: "f1", employee_id: "e1", year: 2026, month: 10, jours: 12, brut_verse: 1620, avance_deduite: 0, net_verse: 1620, mode: "especes", created_at: "x" },
        { id: "p2", firm_id: "f1", employee_id: "e2", year: 2026, month: 10, jours: 11, brut_verse: 1485, avance_deduite: 0, net_verse: 1485, mode: "especes", created_at: "x" },
      ],
    } as unknown as AppState;
    // Avant régularisation : les 2 versements pilotent le volet.
    expect(paymentsOfNonDeclares(s, "f1", 2026, 10)).toHaveLength(2);
    // e1 reçoit son N° CNSS → paie normale.
    (s.employees.find((e) => e.id === "e1") as { cnss_number?: string }).cnss_number = "123";
    // Historique brut conservé, mais le processus ne le voit plus.
    expect(paymentsOfFirmPeriod(s, "f1", 2026, 10)).toHaveLength(2);
    expect(paymentsOfNonDeclares(s, "f1", 2026, 10).map((p) => p.id)).toEqual(["p2"]);
    const t = totalsByFirm(s, s.firms as never, 2026, 10).find((x) => x.firm_id === "f1")!;
    expect(t).toMatchObject({ effectifND: 1, count: 1, net: 1485 });
  });
});

describe("deriveImportPeriode — rattachement d'import déduit de la période exacte", () => {
  it("référentiel d'abord : 04–17/10 = 10/2026 Q1, 20/09–03/10 = 09/2026 Q2", () => {
    expect(deriveImportPeriode("du 04/10/2026 au 17/10/2026")).toMatchObject({ year: 2026, month: 10, quinzaine: "Q1" });
    expect(deriveImportPeriode("du 20/09/2026 au 03/10/2026")).toMatchObject({ year: 2026, month: 9, quinzaine: "Q2" });
    expect(deriveImportPeriode("du 06/09/2026 au 19/09/2026")).toMatchObject({ year: 2026, month: 9, quinzaine: "Q1" });
  });
  it("repli civil hors référentiel : mois de début, Q1 si jour ≤ 15", () => {
    expect(deriveImportPeriode("du 01/11/2026 au 15/11/2026")).toMatchObject({ year: 2026, month: 11, quinzaine: "Q1" });
    expect(deriveImportPeriode("du 18/11/2026 au 30/11/2026")).toMatchObject({ year: 2026, month: 11, quinzaine: "Q2" });
  });
  it("illisible = null, jamais deviné", () => {
    expect(deriveImportPeriode("")).toBeNull();
    expect(deriveImportPeriode(undefined)).toBeNull();
    expect(deriveImportPeriode("Q1")).toBeNull();
  });
});
