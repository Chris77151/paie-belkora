import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState } from "@/data/types";
import { seed } from "@/data/seed";

// Stockage minimal (suite Node, sans DOM) pour pouvoir charger le store.
const g = globalThis as unknown as { localStorage?: Storage; sessionStorage?: Storage };
function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => { map.delete(k); },
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
  } as Storage;
}
if (typeof g.localStorage === "undefined") g.localStorage = memoryStorage();
if (typeof g.sessionStorage === "undefined") g.sessionStorage = memoryStorage();

beforeEach(() => {
  g.localStorage!.clear();
  g.sessionStorage!.clear();
  vi.resetModules();
});
import { ensureFicheEmargementSidiYahya } from "./import-fiche-sidi-yahya";
import { ensureFicheEmargementChakir } from "./import-fiche-chakir";
import { ensureFicheEmargementPepiniere } from "./import-fiche-pepiniere";
import { ensureFicheKenitra0417 } from "./import-fiche-kenitra-04-17-oct";
import { paymentsOfNonDeclares, periodOptionsFor } from "./non-declares";

/**
 * Preuve d'exécution groupée : les 3 fiches de la Q2 de septembre 20/09–03/10/2026
 * (payées le 05/10/2026 — la date de remise ne déplace pas le rattachement) alimentent
 * la paie non-déclarée de SEPTEMBRE 2026 dans les 3 entités (09/Q2), et la fiche
 * Kenitra 04/10–17/10/2026 (108 versements CHAKIR, Q1 d'octobre) celle d'OCTOBRE.
 */
describe("paie non-déclarée octobre 2026 — 3 entités", () => {
  it("MIYA 33 + CHAKIR 17 réels, Pépinière Q2 50 doublons ignorés (réalité)", () => {
    const s = { ...seed(), employees: [], nonDeclarePayments: [] } as unknown as AppState;
    // L'entité CHAKIR n'existe pas dans le seed : créée depuis sa fiche.
    // Ordre = migrate : Sidi Yahya puis Chakir puis Pépinière (doublons détectés).
    const rm = ensureFicheEmargementSidiYahya(s);
    const rc = ensureFicheEmargementChakir(s);
    const rp = ensureFicheEmargementPepiniere(s);
    expect([rm.employeesAdded, rm.paymentsAdded]).toEqual([33, 33]);
    expect([rc.employeesAdded, rc.paymentsAdded]).toEqual([17, 17]);
    // Réalité (skill emargement-realite) : la fiche Pépinière Q2 reprend
    // ligne à ligne les 17 CHAKIR + 33 MIYA — 0 ajout, 50 doublons ignorés.
    expect([rp.employeesAdded, rp.paymentsAdded]).toEqual([0, 0]);
    expect(rp.paymentsSkippedDuplicate).toBe(50);

    const net9 = (firmId: string): number =>
      Math.round(
        s.nonDeclarePayments!.filter((p) => p.firm_id === firmId && p.year === 2026 && p.month === 9)
          .reduce((a, p) => a + p.net_verse, 0) * 100,
      ) / 100;
    // Totaux NETS de septembre (Q2) réels : MIYA 21 842 + CHAKIR 19 906 ;
    // Pépinière Q2 = 0 (consolidation, pas un second paiement).
    expect(net9("firm_miya")).toBe(21842);
    expect(net9(rc.firmId!)).toBe(19906);
    expect(net9("firm_pep")).toBe(0);
    // 50 versements réels Q2, pas 100.
    expect(s.nonDeclarePayments!.length).toBe(50);
    // Rattachement 09/Q2 + période exacte sur chaque versement réel.
    for (const p of s.nonDeclarePayments!) {
      expect(p.month).toBe(9);
      expect(p.quinzaine).toBe("Q2");
      expect(p.periode).toBe("du 20/09/2026 au 03/10/2026");
    }

    // Jours et montants fidèles aux fiches (exemples de contrôle).
    const empOf = (payId: string): string => {
      const pay = s.nonDeclarePayments!.find((p) => p.id === payId)!;
      const e = s.employees.find((x) => x.id === pay.employee_id)!;
      return `${e.first_name} ${e.last_name}`;
    };
    expect(empOf("ndp-sy-2026-09-01")).toBe("hassan neaija");
    expect(s.nonDeclarePayments!.find((p) => p.id === "ndp-sy-2026-09-01")!.jours).toBe(12);
    expect(empOf("ndp-ch-2026-09-04")).toBe("Aziz chlima");
    expect(s.nonDeclarePayments!.find((p) => p.id === "ndp-ch-2026-09-04")!.net_verse).toBe(325);
    // Pas de versement Pépinière Q2 : doublon (ex. abdelmotalib salih déjà payé MIYA).
    expect(s.nonDeclarePayments!.some((p) => p.id === "ndp-pep-2026-09-50")).toBe(false);

    // Période exacte fiche respectée sur chaque versement.
    for (const p of s.nonDeclarePayments!)
      expect((p.note ?? "")).toContain("20/09/2026–03/10/2026");

    // Étanchéité : aucun sans-CNSS en paie normale (tous créés sans CNSS).
    for (const e of s.employees) expect(e.cnss_number ?? "").toBe("");
  });

  it("correction 10→09 : les anciens versements d'octobre sont purgés, sans doublon", () => {
    const s = { ...seed(), employees: [], nonDeclarePayments: [] } as unknown as AppState;
    // Ancien état : versements d'octobre déjà présents (rattachement précédent, erroné).
    s.nonDeclarePayments = [
      {
        id: "ndp-sy-2026-10-01", firm_id: "firm_miya", employee_id: "x", year: 2026, month: 10,
        jours: 12, brut_verse: 1620, avance_deduite: 0, net_verse: 1620, mode: "especes",
        note: "ancien", created_at: "2026-10-05T00:00:00.000Z", created_by: "import-fiche-12/EM-2026-10-MIYA",
      },
    ];
    ensureFicheEmargementSidiYahya(s);
    // L'ancien octobre a disparu, le septembre Q2 est en place : aucun doublon.
    expect(s.nonDeclarePayments!.some((p) => p.id === "ndp-sy-2026-10-01")).toBe(false);
    expect(s.nonDeclarePayments!.filter((p) => p.year === 2026 && p.month === 10 && p.firm_id === "firm_miya").length).toBe(0);
    const fresh = s.nonDeclarePayments!.filter((p) => p.firm_id === "firm_miya" && p.month === 9);
    expect(fresh.length).toBe(33);
    expect(fresh.every((p) => p.quinzaine === "Q2" && p.periode === "du 20/09/2026 au 03/10/2026")).toBe(true);
  });

  it("installation fraîche : le chargement applique les imports sans double-compte (réalité)", async () => {
    // Aucun localStorage → load() part du seed : migrate doit y appliquer les fiches.
    const st = await import("@/data/store");
    const s = st.getState();
    const chakirId = s.firms.find((f) => f.name.toLowerCase().includes("chakir"))!.id;
    const count = (firmId: string, month: number): number =>
      (s.nonDeclarePayments ?? []).filter((p) => p.firm_id === firmId && p.year === 2026 && p.month === month).length;
    // Septembre : Q2 réelle 20/09–03/10 = MIYA 33 + CHAKIR 17 (Pépinière Q2 50
    // doublons ignorés, skill emargement-realite)
    // + Q1 (3 fiches 06–19/09 Kénitra : MIYA 34, CHAKIR 3, Pépinière 6).
    expect(count("firm_miya", 9)).toBe(67);
    expect(count(chakirId, 9)).toBe(20);
    expect(count("firm_pep", 9)).toBe(6);
    // Octobre : 108 (Kenitra 04–17/10, Q1) + 14 (lot Wafacash 23/10, Q2) chez CHAKIR ;
    // 2 (lot Cash Plus 28/10 MIYA : Mostafa Baddi 2 800 + Bouchaib 1 700, Q2) chez MIYA ; rien ailleurs.
    expect(count("firm_miya", 10)).toBe(2);
    expect(count(chakirId, 10)).toBe(122);
    expect(count("firm_pep", 10)).toBe(0);
    expect(s.nonDeclarePayments!.filter((p) => p.year === 2026 && p.month === 10).length).toBe(124);
    // Lot Wafacash : 14 versements Q2 tracés au transfert du 23/10/2026 à Mostafa (Q2 réelle 18–31/10).
    const wafacash = s.nonDeclarePayments!.filter((p) => p.created_by === "import-caisse-CAISSE-2026-10-YOUSSEF-WAFACASH");
    expect(wafacash).toHaveLength(14);
    expect(wafacash.every((p) => p.quinzaine === "Q2" && (p.note ?? "").includes("Wafacash"))).toBe(true);
    expect(wafacash.reduce((t, p) => t + p.net_verse, 0)).toBe(21659.5);
    // Lot Cash Plus 28/10 : 2 versements Q2 (Mostafa Baddi 2 800 + Bouchaib
    // 1 700) + 4 mouvements (2 transferts + 2 frais 47, charges).
    const cashplus = s.nonDeclarePayments!.filter((p) => p.created_by === "import-caisse-CAISSE-2026-10-CASHPLUS-2810");
    expect(cashplus).toHaveLength(2);
    expect(cashplus.every((p) => p.quinzaine === "Q2" && p.periode === "du 18/10/2026 au 31/10/2026")).toBe(true);
    expect(cashplus.reduce((t, p) => t + p.net_verse, 0)).toBe(4500);
    const cmcp = (s.cashMovements ?? []).filter((m) => (m.created_by ?? "").startsWith("import-caisse-CAISSE-2026-10-CASHPLUS-2810"));
    expect(cmcp).toHaveLength(4);
    expect(cmcp.filter((m) => m.kind === "frais_cashplus").reduce((t, m) => t + (m.montant ?? 0), 0)).toBe(94);
    // La quinzaine Kenitra est présente avec sa période exacte.
    expect(
      (s.nonDeclarePayments ?? []).some((p) => p.periode === "du 04/10/2026 au 17/10/2026"),
    ).toBe(true);
  });

  it("sélecteur CHAKIR octobre : la fiche Kenitra 04-17/10 est portée par Q1 (108 versements)", async () => {
    // Chaîne complète volet NonDéclarés : migration -> versements -> options du sélecteur.
    const st = await import("@/data/store");
    const s = st.getState();
    const chakirId = s.firms.find((f) => f.name.toLowerCase().includes("chakir"))!.id;
    const pays = paymentsOfNonDeclares(s, chakirId, 2026, 10);
    const opts = periodOptionsFor(pays, 2026, 10);
    // Pas d'option exacte séparée : la fiche EST la Q1 d'octobre (anti-doublon).
    expect(opts.map((o) => o.key)).toEqual(["all", "Q1", "Q2"]);
    const q1 = opts.find((o) => o.key === "Q1");
    expect(q1).toBeDefined();
    expect(q1!).toMatchObject({ count: 108 });
    expect(q1!.label).toContain("du 04/10/2026 au 17/10/2026");
  });
});
