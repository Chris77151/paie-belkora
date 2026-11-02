import { describe, expect, it } from "vitest";
import { KENITRA0417_ROWS } from "./import-fiche-kenitra-04-17-oct";
import { DECHARGE_ROWS } from "./import-decharge-04-17-oct";
import { MBDQ1_ROWS } from "./import-fiche-mbd-q1-0619-sept";
import { CKQ1_ROWS } from "./import-fiche-ck-q1-0619-sept";
import { PBQ1_ROWS } from "./import-fiche-pb-q1-0619-sept";
import { CHAKIR_PAID_ROWS } from "./import-fiche-chakir";
import { FICHE_PAID_ROWS as MIYA_ROWS } from "./import-fiche-sidi-yahya";

/**
 * Cohérence des heures/jours transcrits — garde-fou permanent.
 *
 * Contexte : les fiches de pointage portent des cases journalières (ex. 1,2)
 * ET un total de quinzaine (ex. 11,8 pour bouchaib ouasmine → 1 475 DH).
 * Seul le TOTAL fait foi (`normalizePointageRows` l'impose ; les imports
 * reprennent le TOT tel quel). La signature d'une confusion case/total est un
 * taux implicite absurde (montant / jours ≈ ×10, ex. 1 475 / 1,2 = 1 229).
 *
 * Règle : sur les 270 lignes transcrites (pointage Kenitra 108 + décharge 69 +
 * Q1 43 + Q2 50), chaque ligne bloquée porte 0 < jours ≤ 22 avec un taux
 * implicite dans [50, 300] DH/jour — SAUF 3 anomalies documentées,
 * fidèles aux fiches et jamais redressées :
 *  - kenitra/victor : 6,8 j → 225 DH (taux ~33, fiche confirmée) ;
 *  - decharge/ayman shaimat : jours illisibles → null, 200 DH reproduits ;
 *  - mbdQ1/AZIZ CHLIMA : 12,0 j → 150 DH (photo confirmée, sous-SMIG signalé).
 */
interface Ligne {
  src: string;
  name: string;
  jours: number | null;
  montant: number;
}

const CORPUS: Ligne[] = [
  ...KENITRA0417_ROWS.map((r) => ({ src: "kenitra0417", name: r.name, jours: r.jours as number | null, montant: r.montantDu })),
  ...DECHARGE_ROWS.map((r) => ({ src: "decharge", name: r.nom, jours: r.jours, montant: r.brut })),
  ...MBDQ1_ROWS.map((r) => ({ src: "mbdQ1", name: r.nom, jours: r.jours as number | null, montant: r.montantDu })),
  ...CKQ1_ROWS.map((r) => ({ src: "ckQ1", name: r.nom, jours: r.jours as number | null, montant: r.montantDu })),
  ...PBQ1_ROWS.map((r) => ({ src: "pbQ1", name: r.nom, jours: r.jours as number | null, montant: r.montantDu })),
  ...CHAKIR_PAID_ROWS.map((r) => ({ src: "chakirQ2", name: r.name, jours: r.jours as number | null, montant: r.montantDu })),
  ...MIYA_ROWS.map((r) => ({ src: "miyaQ2", name: r.name, jours: r.jours as number | null, montant: r.montantDu })),
];

const norm = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();
const keyOf = (l: Pick<Ligne, "src" | "name">): string => `${l.src.toLowerCase()}::${norm(l.name)}`;

/** Les 3 anomalies documentées — toute autre ligne suspecte fait échouer le test. */
const EXCEPTIONS = new Set(["kenitra0417::victor", "decharge::ayman shaimat", "mbdq1::aziz chlima"]);

describe("cohérence des heures/jours transcrits — aucune confusion case journalière / total", () => {
  it("270 lignes scannées : taux implicite plausible, sauf 3 anomalies documentées", () => {
    expect(CORPUS.length).toBe(108 + 69 + 34 + 3 + 6 + 17 + 33);
    const bloquees: string[] = [];
    for (const l of CORPUS) {
      if (EXCEPTIONS.has(keyOf(l))) continue;
      const taux = l.jours ? l.montant / l.jours : null;
      if (l.jours == null || l.jours <= 0 || l.jours > 22 || taux == null || taux < 50 || taux > 300) {
        bloquees.push(`[${l.src}] ${l.name} : jours=${l.jours}, montant=${l.montant}, taux=${taux}`);
      }
    }
    expect(bloquees).toEqual([]);
  });

  it("bouchaib ouasmine : 11,8 j → 1 475 DH au pointage comme à la décharge (taux 125)", () => {
    const k = KENITRA0417_ROWS.find((r) => norm(r.name) === "bouchaib ouasmine")!;
    const d = DECHARGE_ROWS.find((r) => norm(r.nom) === "bouchaib ouasmine")!;
    expect([k.jours, k.montantDu]).toEqual([11.8, 1475]);
    expect([d.jours, d.brut]).toEqual([11.8, 1475]);
    expect(k.montantDu / (k.jours as number)).toBeCloseTo(125, 8);
  });

  it("les 3 anomalies documentées restent exactement telles quelles (garde-fou anti-dérive)", () => {
    const v = KENITRA0417_ROWS.find((r) => norm(r.name) === "victor")!;
    expect([v.jours, v.montantDu]).toEqual([6.8, 225]);
    const a = DECHARGE_ROWS.find((r) => norm(r.nom) === "ayman shaimat")!;
    expect([a.jours, a.brut]).toEqual([null, 200]);
    const z = MBDQ1_ROWS.find((r) => norm(r.nom) === "aziz chlima")!;
    expect([z.jours, z.montantDu]).toEqual([12.0, 150]);
  });
});
