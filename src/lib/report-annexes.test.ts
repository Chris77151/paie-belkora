import { describe, expect, it } from "vitest";
import type { AppState } from "@/data/types";
import { seed } from "@/data/seed";
import {
  ANNEXE_HEADERS, PREUVES_SEPT2026, preuveToRow, totauxAnnexe,
} from "./report-annexes";
import { MBDQ1_TOTAUX } from "./import-fiche-mbd-q1-0619-sept";
import { CKQ1_TOTAUX } from "./import-fiche-ck-q1-0619-sept";
import { PBQ1_TOTAUX } from "./import-fiche-pb-q1-0619-sept";
import { CHAKIR_NET_TOTAL, CHAKIR_BRUT_TOTAL } from "./import-fiche-chakir";
import { FICHE_TOTAL as MIYA_TOTAL } from "./import-fiche-sidi-yahya";
import { PEP_NET_TOTAL, PEP_BRUT_TOTAL } from "./import-fiche-pepiniere";
import { PREUVES_OCT2026, OCT2026_CORRIGE_TOTAUX, preuvesPourMois, totauxAnnexeMois } from "./report-annexes";
import { KENITRA0417_TOTALS } from "./import-fiche-kenitra-04-17-oct";
import { DECHARGE_OUVRIERS_TOTAUX } from "./import-decharge-04-17-oct";
import { ensureFicheEmargementSidiYahya } from "./import-fiche-sidi-yahya";
import { ensureFicheEmargementChakir } from "./import-fiche-chakir";
import { ensureFicheEmargementPepiniere } from "./import-fiche-pepiniere";
import { ensureFicheMbdQ1 } from "./import-fiche-mbd-q1-0619-sept";
import { ensureFicheCkQ1 } from "./import-fiche-ck-q1-0619-sept";
import { ensureFichePbQ1 } from "./import-fiche-pb-q1-0619-sept";
import { paymentsOfNonDeclares, totalsOf } from "./non-declares";

/**
 * Annexe « Preuves » septembre 2026 : 6 fiches sources, totaux recomptés
 * depuis les lignes d'import (jamais saisis), et réconciliation avec l'état
 * réel de l'app, entité par entité — la preuve que le rapport est correct,
 * juste et sans ambiguïté.
 */
describe("annexe preuves septembre 2026 — 6 fiches, totaux tracés", () => {
  it("6 fiches, références uniques, 5 comptées + 1 consolidation", () => {
    expect(PREUVES_SEPT2026).toHaveLength(6);
    expect(new Set(PREUVES_SEPT2026.map((f) => f.ref)).size).toBe(6);
    expect(PREUVES_SEPT2026.filter((f) => f.statut === "comptee")).toHaveLength(5);
    const pep = PREUVES_SEPT2026.find((f) => f.ref === "12/EM-2026-10")!;
    expect(pep.statut).toBe("consolidation-ignoree");
    // La consolidation reprend exactement les deux fiches réelles.
    expect(pep.lignesPayees).toBe(17 + 33);
    expect(pep.net).toBe(PEP_NET_TOTAL);
    expect(pep.brut).toBe(PEP_BRUT_TOTAL);
    expect(PEP_NET_TOTAL).toBe(CHAKIR_NET_TOTAL + MIYA_TOTAL);
    expect(PEP_BRUT_TOTAL).toBe(CHAKIR_BRUT_TOTAL + MIYA_TOTAL);
  });

  it("totaux recomptés depuis les lignes : Q1 43/46 690, Q2 réelle 50/41 748, septembre 93/88 438", () => {
    // Garde-fous des modules sources (transcription exacte des fiches).
    expect(MBDQ1_TOTAUX).toMatchObject({ lignes: 34, brut: 34620, avances: 0, remis: 34620 });
    expect(CKQ1_TOTAUX).toMatchObject({ lignes: 3, brut: 4825, avances: 0, remis: 4825 });
    expect(PBQ1_TOTAUX).toMatchObject({ lignes: 6, brut: 7245, avances: 0, remis: 7245 });
    expect([CHAKIR_BRUT_TOTAL, CHAKIR_NET_TOTAL]).toEqual([21406, 19906]);
    expect(MIYA_TOTAL).toBe(21842);
    // Annexe : mêmes chiffres, recomptés depuis les lignes (pas recopiés).
    expect(totauxAnnexe("Q1")).toEqual({ versements: 43, brut: 46690, avances: 0, net: 46690 });
    expect(totauxAnnexe("Q2-reelle")).toEqual({ versements: 50, brut: 43248, avances: 1500, net: 41748 });
    expect(totauxAnnexe("septembre")).toEqual({ versements: 93, brut: 89938, avances: 1500, net: 88438 });
  });

  it("lignes Excel : 15 colonnes, montants en nombres, périodes exactes reprises telles quelles", () => {
    expect(ANNEXE_HEADERS).toHaveLength(15);
    for (const p of PREUVES_SEPT2026) {
      const row = preuveToRow(p);
      expect(row).toHaveLength(ANNEXE_HEADERS.length);
      expect(typeof row[9]).toBe("number"); // brut
      expect(typeof row[11]).toBe("number"); // net
      expect(p.periodeExacte).toMatch(/^du \d{2}\/\d{2}\/\d{4} au \d{2}\/\d{2}\/\d{4}$/);
      expect(p.fichierSource).toMatch(/\.pdf$/);
      expect(p.photos.length).toBeGreaterThan(0);
    }
  });

  it("réconciliation entité par entité : l'état réel égale l'annexe, sans ambiguïté", () => {
    const s = { ...seed(), employees: [], nonDeclarePayments: [] } as unknown as AppState;
    ensureFicheEmargementSidiYahya(s);
    ensureFicheEmargementChakir(s);
    ensureFicheEmargementPepiniere(s);
    ensureFicheMbdQ1(s);
    ensureFicheCkQ1(s);
    ensureFichePbQ1(s);
    const chakirId = s.firms.find((f) => f.name.toLowerCase().includes("chakir"))!.id;
    const t = (firmId: string): { n: number; brut: number; av: number; net: number } => {
      const pays = paymentsOfNonDeclares(s, firmId, 2026, 9);
      const tot = totalsOf(pays);
      return { n: tot.count, brut: tot.brut, av: tot.avances, net: tot.net };
    };
    // Une ligne du rapport consolidé par entité = ces chiffres, ni plus ni moins.
    expect(t("firm_miya")).toEqual({ n: 67, brut: 56462, av: 0, net: 56462 });
    expect(t(chakirId)).toEqual({ n: 20, brut: 26231, av: 1500, net: 24731 });
    expect(t("firm_pep")).toEqual({ n: 6, brut: 7245, av: 0, net: 7245 });
    // Traçabilité : chaque versement de septembre porte période exacte + source fiche.
    for (const p of s.nonDeclarePayments!) {
      expect(p.periode).toMatch(/^du \d{2}\/\d{2}\/\d{4} au \d{2}\/\d{2}\/\d{4}$/);
      expect(p.created_by ?? "").toMatch(/^import-fiche-/);
      expect(p.year).toBe(2026);
      expect(p.month).toBe(9);
    }
  });

  it("annexe octobre : pointage DÛ + décharge REMIS, total corrigé 108 (jamais 108+69)", () => {
    expect(KENITRA0417_TOTALS).toMatchObject({ count: 108, brut: 109399.5, avances: 28370, net: 81029.5 });
    expect(DECHARGE_OUVRIERS_TOTAUX).toMatchObject({ lignes: 69, brut: 87184.5, avances: 5900, remis: 81284.5 });
    expect(PREUVES_OCT2026).toHaveLength(2);
    // Total réel corrigé : 69 REMIS + 39 soldés (23 870/23 870/0).
    expect(OCT2026_CORRIGE_TOTAUX).toEqual({ versements: 108, brut: 111054.5, avances: 29770, net: 81284.5 });
    expect(preuvesPourMois(2026, 9)).toHaveLength(6);
    expect(preuvesPourMois(2026, 10)).toHaveLength(2);
    expect(preuvesPourMois(2026, 11)).toHaveLength(0);
    expect(totauxAnnexeMois(2026, 10)).toEqual(OCT2026_CORRIGE_TOTAUX);
  });
});
