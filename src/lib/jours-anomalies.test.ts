import { describe, expect, it } from "vitest";
import {
  auditerJours, classerLigne, comparerPointageSaisi, tauxAttenduPour,
} from "./jours-anomalies";
import { KENITRA0417_ROWS } from "./import-fiche-kenitra-04-17-oct";
import { DECHARGE_ROWS } from "./import-decharge-04-17-oct";
import { MBDQ1_ROWS } from "./import-fiche-mbd-q1-0619-sept";
import { CKQ1_ROWS } from "./import-fiche-ck-q1-0619-sept";
import { PBQ1_ROWS } from "./import-fiche-pb-q1-0619-sept";
import { CHAKIR_PAID_ROWS } from "./import-fiche-chakir";
import { FICHE_PAID_ROWS as MIYA_ROWS } from "./import-fiche-sidi-yahya";

describe("jours-anomalies — anti-faux-positifs par entite/section", () => {
  it("correspondances : H125/F80, gotion H135/F125", () => {
    expect(tauxAttenduPour("H", "OUVRIERS D")).toBe(125);
    expect(tauxAttenduPour("F", "OUVRIER N.D")).toBe(80);
    expect(tauxAttenduPour("H", "par miya gotion")).toBe(135);
    expect(tauxAttenduPour("F", "par miya gotion")).toBe(125);
    expect(tauxAttenduPour("H", "PAR MIYA GOTION")).toBe(135);
  });

  it("ok : PB parfait, CHAKIR/MIYA Q2 dans la tolerance", () => {
    expect(classerLigne({ src: "t", name: "ALLAL", cat: "H", section: "x", jours: 12, montant: 1500 }).verdict).toBe("ok");
    expect(classerLigne({ src: "t", name: "HASSNA", cat: "F", section: "x", jours: 11, montant: 880 }).verdict).toBe("ok");
    // Gotion 135 prouve : benacher 11,4j->1539
    expect(classerLigne({ src: "t", name: "benacher", cat: "H", section: "par miya gotion", jours: 11.4, montant: 1539 }).verdict).toBe("ok");
    // Gotion F 125 : HANANE 10,8j->1350
    expect(classerLigne({ src: "t", name: "HANANE", cat: "F", section: "par miya gotion", jours: 10.8, montant: 1350 }).verdict).toBe("ok");
  });

  it("3 documentees jamais redressees", () => {
    expect(classerLigne({ src: "kenitra0417", name: "victor", cat: "H", section: "OUVRIER N.D", jours: 6.8, montant: 225 }).verdict).toBe("anomalie-documentee");
    expect(classerLigne({ src: "mbdQ1", name: "AZIZ CHLIMA", cat: "H", section: "", jours: 12, montant: 150 }).verdict).toBe("anomalie-documentee");
    expect(classerLigne({ src: "decharge", name: "ayman shaimat", cat: "H", section: "GOT", jours: null, montant: 200 }).verdict).toBe("anomalie-documentee");
  });

  it("vraie anomalie : confusion case/total", () => {
    expect(classerLigne({ src: "t", name: "X", cat: "H", section: "", jours: 1.2, montant: 1475 }).verdict).toBe("anomalie");
    expect(classerLigne({ src: "t", name: "Y", cat: "H", section: "", jours: 0, montant: 1500 }).verdict).toBe("anomalie");
    expect(classerLigne({ src: "t", name: "Z", cat: "H", section: "", jours: 32, montant: 1500 }).verdict).toBe("anomalie");
  });

  it("faux-positifs MBD Q1 : dans [50,300] mais hors grille (bonus/HS fondus)", () => {
    const fp = ["JILALI SWAFA", "OTMAN GOMAR", "RACHID DEKNI", "MILOUD ELBAHRI", "AHMED BSOURA", "HAMZA BSOURA", "AHMED SHAIMAT"];
    for (const n of fp) {
      const r = MBDQ1_ROWS.find((x) => x.nom === n)!;
      const c = classerLigne({ src: "mbdQ1", name: r.nom, cat: r.cat, section: "MBD Q1", jours: r.jours, montant: r.montantDu });
      expect(c.verdict, n).toBe("faux-positif");
    }
  });

  it("audit corpus complet : 270 lignes, 0 anomalie brute, 3 documentees, 12 faux-positifs", () => {
    const corpus = [
      ...KENITRA0417_ROWS.map((r) => ({ src: "kenitra0417", name: r.name, cat: r.cat, section: r.section, jours: r.jours as number | null, montant: r.montantDu })),
      ...DECHARGE_ROWS.map((r) => ({ src: "decharge", name: r.nom, cat: "H", section: r.section, jours: r.jours, montant: r.brut })),
      ...MBDQ1_ROWS.map((r) => ({ src: "mbdQ1", name: r.nom, cat: r.cat, section: "MBD Q1", jours: r.jours as number | null, montant: r.montantDu })),
      ...CKQ1_ROWS.map((r) => ({ src: "ckQ1", name: r.nom, cat: r.cat, section: "CK Q1", jours: r.jours as number | null, montant: r.montantDu })),
      ...PBQ1_ROWS.map((r) => ({ src: "pbQ1", name: r.nom, cat: r.cat, section: "PB Q1", jours: r.jours as number | null, montant: r.montantDu })),
      ...CHAKIR_PAID_ROWS.map((r) => ({ src: "chakirQ2", name: r.name, cat: r.cat, section: r.section, jours: r.jours as number | null, montant: r.montantDu })),
      ...MIYA_ROWS.map((r) => ({ src: "miyaQ2", name: r.name, cat: r.cat, section: "SIDI YAHYA", jours: r.jours as number | null, montant: r.montantDu })),
    ];
    expect(corpus.length).toBe(108 + 69 + 34 + 3 + 6 + 17 + 33);
    const a = auditerJours(corpus);
    expect(a.anomalies).toEqual([]);
    expect(a.documentees.map((d) => d.name.toLowerCase()).sort()).toEqual(
      ["ayman shaimat", "aziz chlima", "victor"].sort(),
    );
    // 12 faux-positifs, pas des anomalies : 7 MBD Q1 (bonus/HS fondus dans
    // le montant, fiche fait foi) + 5 Kenitra/decharge avec bonus (hassan
    // 90, YOUNESS 100, Brahim/Karim corriges par la decharge).
    expect(a.fauxPositifs.length).toBe(12);
    expect(a.ok).toBe(270 - 3 - 12);
  });

  it("comparerPointageSaisi : la decharge corrige victor 225->1010 et Aziz", () => {
    const ecarts = comparerPointageSaisi(
      KENITRA0417_ROWS.map((r) => ({ name: r.name, jours: r.jours as number | null, montant: r.montantDu })),
      DECHARGE_ROWS.map((r) => ({ name: r.nom, jours: r.jours, montant: r.brut })),
    );
    const v = ecarts.find((e) => e.name.toLowerCase() === "victor")!;
    expect(v).toMatchObject({ joursPointage: 6.8, brutPointage: 225, joursSaisi: 6.8, brutSaisi: 1010 });
    const az = ecarts.find((e) => e.name.toLowerCase() === "aziz chlima")!;
    expect(az.brutPointage).toBe(2625);
    expect(az.brutSaisi).toBe(2820);
  });
});
