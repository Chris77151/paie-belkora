import { describe, expect, it } from "vitest";
import type { AppState } from "@/data/types";
import { seed } from "@/data/seed";
import { ensureFicheEmargementSidiYahya } from "./import-fiche-sidi-yahya";
import { ensureFicheEmargementChakir } from "./import-fiche-chakir";
import { ensureFicheEmargementPepiniere } from "./import-fiche-pepiniere";
import { ensureFicheMbdQ1 } from "./import-fiche-mbd-q1-0619-sept";
import { ensureFicheCkQ1 } from "./import-fiche-ck-q1-0619-sept";
import { ensureFichePbQ1 } from "./import-fiche-pb-q1-0619-sept";
import { ensureFicheKenitra0417 } from "./import-fiche-kenitra-04-17-oct";
import { ensureDecharge0417 } from "./import-decharge-04-17-oct";
import { ensureCaisseOctobre2026 } from "./import-caisse-oct2026";
import { backfillPeriodes } from "./non-declares";
import { buildSorties } from "./non-declares-report";
import { duplicateNameKey, findDuplicateGroups, mergeDuplicateEmployees } from "./employee-dedupe";

/**
 * Intégrité des effectifs non déclarés après CHAÎNE COMPLÈTE de chargement
 * (même ordre que le store) : chaque salarié est rattaché à UNE entreprise
 * précise, aucun doublon inutile ne subsiste, chaque versement pointe un
 * salarié existant de la même entité, et les sortis du mois sortent
 * automatiquement (exit_date + motif posés).
 */
function fullState(): AppState {
  const s = { ...seed(), employees: [], nonDeclarePayments: [], cashMovements: [] } as unknown as AppState;
  ensureFicheEmargementSidiYahya(s);
  ensureFicheEmargementChakir(s);
  ensureFicheEmargementPepiniere(s);
  ensureFicheMbdQ1(s);
  ensureFicheCkQ1(s);
  ensureFichePbQ1(s);
  ensureFicheKenitra0417(s);
  ensureDecharge0417(s);
  backfillPeriodes(s);
  ensureCaisseOctobre2026(s);
  mergeDuplicateEmployees(s);
  return s;
}

describe("effectifs non déclarés — rattachement précis, zéro doublon inutile", () => {
  it("aucun doublon intra-entité après fusion (ni avant, par appariement)", () => {
    const s = fullState();
    // La fusion auto du chargement n'a rien eu à supprimer : les imports
    // apparient déjà par (société, nom normalisé).
    expect(findDuplicateGroups(s.employees!).length).toBe(0);
  });

  it("chaque versement pointe un salarié existant DE LA MÊME entité", () => {
    const s = fullState();
    const byId = new Map(s.employees!.map((e) => [e.id, e]));
    for (const p of s.nonDeclarePayments ?? []) {
      const e = byId.get(p.employee_id);
      expect(e, `versement orphelin ${p.id}`).toBeDefined();
      expect(e!.firm_id, `versement ${p.id} hors entité`).toBe(p.firm_id);
    }
  });

  it("Q1 septembre : 43 versements rattachés en 09/Q1 (34 + 3 + 6, net 46 690)", () => {
    const s = fullState();
    const q1 = (s.nonDeclarePayments ?? []).filter(
      (p) => p.year === 2026 && p.month === 9 && p.quinzaine === "Q1",
    );
    expect(q1.length).toBe(43);
    expect(q1.every((p) => p.periode === "du 06/09/2026 au 19/09/2026")).toBe(true);
    const net = Math.round(q1.reduce((a, p) => a + p.net_verse, 0) * 100) / 100;
    expect(net).toBe(46690);
  });

  it("sortis d'octobre automatiques : les 3 licenciés Wafacash, motif + perçu, sans ambiguïté", () => {
    const s = fullState();
    const all = s.firms.flatMap((f) => buildSorties(s, f.id, 2026, 10));
    expect(all.length).toBe(3);
    for (const x of all) {
      expect(x.motif).toBe("licenciement");
      expect(x.dateSortie).toBe("2026-10-23");
      expect(x.percu).toBeGreaterThan(0);
    }
    // Traçabilité : chaque nom normalisé est unique dans le dossier.
    const keys = all.map((x) => {
      const [first, ...rest] = x.salarie.split(" ");
      return duplicateNameKey(first, rest.join(" "));
    });
    expect(new Set(keys).size).toBe(3);
  });
});
