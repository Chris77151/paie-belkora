import { describe, expect, it } from "vitest";
import { mapPdfPagesToPointage, mergeThousands, type PdfPage } from "./pointage-pdf";

/** Construit une page factice : une ligne = liste de (texte, x). */
function page(lines: [string, number][][]): PdfPage {
  return {
    rows: lines.map((words, i) => ({
      words: words.map(([str, x]) => ({ str, x, y: 800 - i * 14 })),
      text: words.map(([s]) => s).join(" "),
    })),
  };
}

const HEADER: [string, number][] = [
  ["Nom", 40], ["ouvriers", 70], ["code", 120], ["TOT", 295], ["Jrs", 315],
  ["Heures", 340], ["sup", 360], ["Bonus/", 380], ["Malus", 400],
  ["Montant", 440], ["Avances", 500], ["Reste", 560], ["à", 575], ["payer", 590],
];

describe("pointage-pdf", () => {
  it("période lue sur DATE QUINZAINE, lignes affectées par proximité, équation contrôlée", () => {
    const pg = page([
      [["DATE QUINZAINE:", 20], ["DU:", 120], ["4/10/2026", 150], ["AU:", 210], ["17/10/2026", 240]],
      HEADER,
      [["OUVRIERS D", 40]],
      [["RACHID CHALH", 40], ["H", 120], ["1", 200], ["15,8", 300], ["1 975,00", 440], ["-", 500], ["1 975,00", 560]],
      [["Aziz chlima", 40], ["H", 120], ["21,0", 300], ["2 625,00", 440], ["1 500,00", 500], ["1 125,00", 560]],
      [["3attach", 40], ["H", 120], ["109,0", 300], ["763,00", 440], ["763,00", 560]],
      [["TOTAL GENERAL", 40], ["119 062,50", 440], ["27 270,00", 500], ["91 792,50", 560]],
    ]);
    const r = mapPdfPagesToPointage([pg]);
    expect(r.periodeDetectee).toBe("du 04/10/2026 au 17/10/2026");
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ name: "RACHID CHALH", cat: "H", section: "OUVRIERS D", jours: 15.8, montantDu: 1975, avance: 0, net: 1975 });
    expect(r.rows[1]).toMatchObject({ name: "Aziz chlima", montantDu: 2625, avance: 1500, net: 1125 });
    expect(r.anomalies.some((a) => a.kind === "non_salarial_exclu")).toBe(true);
    expect(r.totauxFiche).toMatchObject({ brut: 119062.5, avances: 27270, net: 91792.5 });
    // Écart lignes (4600/1500/3100) vs TOTAL GENERAL → signalé, jamais bloquant.
    expect(r.anomalies.some((a) => a.kind === "total_fiche_ecart")).toBe(true);
  });

  it("sans en-tête : repli queue numérique + équation, sinon anomalie", () => {
    const pg = page([
      [["Bader fares", 40], ["H", 120], ["12,0", 300], ["1 500,00", 440], ["1 500,00", 560]],
      [["Ligne floue", 40], ["H", 120], ["12,0", 300]],
    ]);
    const r = mapPdfPagesToPointage([pg]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: "Bader fares", montantDu: 1500, avance: 0, net: 1500 });
    expect(r.anomalies.some((a) => a.kind === "nom_vide")).toBe(true);
  });

  it("mergeThousands : regroupe « 1 » + « 975,00 », jamais les journaliers", () => {
    const w = (str: string, x: number): { str: string; x: number; y: number } => ({ str, x, y: 100 });
    const merged = mergeThousands([w("1", 623), w("975,00", 636), w("€-", 650)]);
    expect(merged.map((m) => m.str)).toEqual(["1 975,00", "€-"]);
    const dailies = mergeThousands([w("1", 200), w("1,6", 224), w("2", 495), w("15,8", 523)]);
    expect(dailies.map((m) => m.str)).toEqual(["1", "1,6", "2", "15,8"]);
  });

  it("montant incohérent signalé, jamais corrigé", () => {
    const pg = page([
      HEADER,
      [["X", 40], ["H", 120], ["10", 300], ["1000", 440], ["100", 500], ["800", 560]],
    ]);
    const r = mapPdfPagesToPointage([pg]);
    expect(r.rows[0].net).toBe(800);
    expect(r.anomalies.some((a) => a.kind === "montant_incoherent")).toBe(true);
  });

  it("en-tête fusionné réel (TOT Jrs / Reste à payer) : le TOT est pris, jamais le dernier journalier", () => {
    // Géométrie du PDF 04-17/10 : dernier journalier à 28 du TOT (tolérance 20),
    // « Reste à payer » en un seul item. Avant correction, les ancres tombaient
    // et chaque ligne prenait son dernier journalier (2 au lieu de 15,8).
    const hdr: [string, number][] = [
      ["Nom", 40], ["ouvriers", 70], ["code", 120], ["TOT Jrs", 523],
      ["Heures", 554], ["sup", 554], ["Bonus/", 582],
      ["Montant", 626], ["Avances", 679], ["Reste à payer", 733],
    ];
    const pg = page([
      [["DATE QUINZAINE:", 20], ["DU:", 120], ["4/10/2026", 150], ["AU:", 210], ["17/10/2026", 240]],
      hdr,
      [["OUVRIERS D", 40]],
      [["RACHID CHALH", 40], ["H", 120], ["2", 495], ["15,8", 523], ["1 975,00", 634], ["-", 703], ["1 975,00", 742]],
      [["Karim fayth", 40], ["H", 120], ["2", 495], ["14,5", 523], ["75", 582], ["1 887,50", 634], ["-", 703], ["1 887,50", 742]],
      [["TOTAL GENERAL", 40], ["119 062,50", 634], ["27 270,00", 703], ["91 792,50", 742]],
    ]);
    const r = mapPdfPagesToPointage([pg]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ name: "RACHID CHALH", jours: 15.8, montantDu: 1975, avance: 0, net: 1975 });
    expect(r.rows[1]).toMatchObject({ name: "Karim fayth", jours: 14.5, montantDu: 1887.5, avance: 0, net: 1887.5 });
    expect(r.totauxFiche).toMatchObject({ brut: 119062.5, avances: 27270, net: 91792.5 });
    expect(r.anomalies.some((a) => a.kind === "jours_incertains")).toBe(false);
  });

  it("repli sans en-tête : avance absente → le nombre avant Montant (pas le journalier)", () => {
    const pg = page([
      [["RACHID CHALH", 40], ["H", 120], ["2", 200], ["1", 230], ["15,8", 300], ["1 975,00", 440], ["1 975,00", 560]],
      [["Karim fayth", 40], ["H", 120], ["2", 200], ["14,5", 300], ["75", 380], ["1 887,50", 440], ["1 887,50", 560]],
      [["mohamed hailam", 40], ["H", 120], ["1,2", 200], ["7,9", 300], ["15", 380], ["1 081,50", 440], ["1 081,50", 560]],
    ]);
    const r = mapPdfPagesToPointage([pg]);
    expect(r.rows).toHaveLength(3);
    expect(r.rows[0]).toMatchObject({ name: "RACHID CHALH", jours: 15.8, montantDu: 1975 });
    expect(r.rows[1]).toMatchObject({ name: "Karim fayth", jours: 14.5, montantDu: 1887.5 });
    expect(r.rows[2]).toMatchObject({ name: "mohamed hailam", jours: 7.9, montantDu: 1081.5 });
  });

  it("décalage d'une colonne redressé (Aziz 18-31/10 : Bonus lu comme Montant)", () => {
    // En-tête SANS colonne Bonus (ancre Montant tombée sur les valeurs du Bonus) :
    // « 180,00 » atterrit en Montant, « 1 500,00 » en Avances → avance > brut.
    // Taux tranche : 180/13,4 impossible, 1500/13,4 plausible → Montant repris à
    // 1 500, avance à 0, double anomalie (décalage + équation fiche incohérente).
    const hdr: [string, number][] = [
      ["Nom", 40], ["ouvriers", 70], ["code", 120], ["TOT", 300],
      ["Heures", 340], ["sup", 360],
      ["Montant", 390], ["Avances", 505], ["Reste", 560],
    ];
    const pg = page([
      hdr,
      [["Aziz chlima", 40], ["H", 120], ["13,4", 300], ["5", 355], ["180,00", 385], ["1 500,00", 505], ["180,00", 560]],
    ]);
    const r = mapPdfPagesToPointage([pg]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: "Aziz chlima", jours: 13.4, montantDu: 1500, avance: 0, net: 180 });
    expect(r.anomalies.filter((a) => a.kind === "montant_incoherent").length).toBeGreaterThanOrEqual(2);
  });

  it("TOT illisible : ligne gardée à jours 0 + anomalie, jamais devinée", () => {
    const pg = page([
      HEADER,
      [["Y", 40], ["H", 120], ["1 500,00", 440], ["1 500,00", 560]],
    ]);
    const r = mapPdfPagesToPointage([pg]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: "Y", jours: 0, montantDu: 1500 });
    expect(r.anomalies.some((a) => a.kind === "jours_incertains")).toBe(true);
  });

  it("fiche 18-31/10/2026 : TOTAL GENERAL différé, note « payée par » chiffrée, débris ignorés", () => {
    const pg = page([
      [["DATE QUINZAINE:", 20], ["DU:", 120], ["18/10/2026", 150], ["AU:", 210], ["31/10/2026", 240]],
      HEADER,
      [["traveaux exterieur normal", 40]],
      [["170/150", 40]],
      [["Montant", 440], ["Avances", 500], ["Reste", 560], ["à", 575], ["payer", 590]],
      [["OUVRIERS D", 40]],
      [["RACHID CHALH", 40], ["H", 120], ["12,7", 300], ["1 650,00", 440], ["-", 500], ["1 650,00", 560]],
      [["caisse de karim fitah", 40], ["H", 120], ["200,00", 440], ["200,00", 560]],
      [["bouazza transport", 40], ["H", 120], ["2 175,00", 440], ["1 200,00", 500], ["975,00", 560]],
      [["TOTAL GENERAL", 40]],
      [["79", 200], ["64 830,00", 440], ["45 400,00", 500], ["19 430,00", 560]],
      [["€", 20], ["1500", 60], ["aziz", 100], ["chlima", 160], ["payée", 220], ["par", 270], ["mya", 310], ["par", 350], ["vireme", 390]],
    ]);
    const r = mapPdfPagesToPointage([pg]);
    expect(r.periodeDetectee).toBe("du 18/10/2026 au 31/10/2026");
    // Seul le vrai ouvrier passe ; caisses et transporteur = charges exclues.
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: "RACHID CHALH", jours: 12.7, montantDu: 1650 });
    expect(r.anomalies.filter((a) => a.kind === "non_salarial_exclu")).toHaveLength(2);
    // Totaux lus sur la ligne suivante (ancrés, jamais positionnels), note
    // « payée par » conservée malgré le 1500 de tête.
    expect(r.totauxFiche).toMatchObject({ brut: 64830, avances: 45400, net: 19430 });
    expect(r.notes.some((n) => /payée par mya/i.test(n))).toBe(true);
    // Débris (traveaux, 170/150, second en-tête) : aucune anomalie parasite.
    expect(r.anomalies.some((a) => /traveaux|170/i.test(a.name))).toBe(false);
  });

  it("totaux différés ancrés : l'ordre des mots en x ne peut plus inverser avances/net", () => {
    // Bande « 79 … » dont les montants arrivent dans le désordre en x
    // (mise en page RTL du tableur) : l'ancrage colonnes tranche, pas la position.
    const pg = page([
      HEADER,
      [["OUVRIERS D", 40]],
      [["RACHID CHALH", 40], ["H", 120], ["12,7", 300], ["1 650,00", 440], ["-", 500], ["1 650,00", 560]],
      [["TOTAL GENERAL", 40]],
      [["19 430,00", 560], ["45 400,00", 500], ["64 830,00", 440], ["79", 200]],
    ]);
    const r = mapPdfPagesToPointage([pg]);
    expect(r.totauxFiche).toMatchObject({ brut: 64830, avances: 45400, net: 19430 });
  });
});
