import { describe, expect, it } from "vitest";
import { isNonSalarial, joursTauxSuspect, normalizePointageRows, parseFrNumber, samePersonLoose, tauxJournalierImplicite, TAUX_JOUR_GRILLE, totalsOfRows } from "./pointage-kenitra";

describe("pointage-kenitra", () => {
  it("parse les nombres FR (virgule, espaces, tirets)", () => {
    expect(parseFrNumber("15,8")).toBe(15.8);
    expect(parseFrNumber("1 975,00")).toBe(1975);
    expect(parseFrNumber("—")).toBe(0);
    expect(parseFrNumber("-")).toBe(0);
    expect(parseFrNumber("")).toBe(0);
  });

  it("exclut le non-salarial (charges, pas paie)", () => {
    expect(isNonSalarial("3attach")).toBe(true);
    expect(isNonSalarial("transport zdegh")).toBe(true);
    expect(isNonSalarial("fahim transport")).toBe(true);
    // Fiche 18-31/10/2026 : caisses et transporteur génériques = charges.
    expect(isNonSalarial("caisse de karim fitah")).toBe(true);
    expect(isNonSalarial("caisse de bouchaib ouasmine")).toBe(true);
    expect(isNonSalarial("bouazza transport")).toBe(true);
    expect(isNonSalarial("RACHID CHALH")).toBe(false);
    expect(isNonSalarial("bouchaib ouasmine")).toBe(false);
  });

  it("normalise des lignes objets (montant-avance=reste contrôlé)", () => {
    const { rows, anomalies } = normalizePointageRows([
      { name: "OUVRIERS D", cat: "", section: "", jours: "", montant: "", avance: "", reste: "" },
      { name: "RACHID CHALH", cat: "H", section: "OUVRIERS D", jours: "15,8", montant: "1975,00", avance: "", reste: "1975,00" },
      { name: "Aziz chlima", cat: "H", section: "OUVRIERS D", jours: "21,0", montant: "2625,00", avance: "1500,00", reste: "1125,00" },
      { name: "3attach", cat: "H", section: "x", jours: "109", montant: "763", avance: "", reste: "763" },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ name: "Aziz chlima", jours: 21, montantDu: 2625, avance: 1500, net: 1125 });
    expect(anomalies.some((a) => a.kind === "non_salarial_exclu")).toBe(true);
    expect(totalsOfRows(rows)).toMatchObject({ count: 2, brut: 4600, avances: 1500, net: 3100 });
  });

  it("signale une incohérence montant-avance-reste sans corriger", () => {
    const { rows, anomalies } = normalizePointageRows([
      { name: "X", cat: "H", section: "S", jours: "10", montant: "1000", avance: "100", reste: "800" },
    ]);
    expect(rows[0].net).toBe(800);
    expect(anomalies.some((a) => a.kind === "montant_incoherent")).toBe(true);
  });

  it("samePersonLoose : espaces parasites PDF réconciliés, homonymes protégés", () => {
    // Prouvé sur le PDF 04-17/10 : la couche texte coupe les noms.
    expect(samePersonLoose("soufiane kadiri", "sou fi ane kadiri")).toBe(true);
    expect(samePersonLoose("abdessalam fliou", "abdessalam fl iou")).toBe(true);
    expect(samePersonLoose("lakhlifi laissaoui", "lakhli fi laissaoui")).toBe(true);
    expect(samePersonLoose("RACHID CHALH", "rachid chalh")).toBe(true);
    expect(samePersonLoose("RACHID CHALH", "Brahim gni")).toBe(false);
    expect(samePersonLoose("mohamed el abdi", "mohamed elabdi")).toBe(true);
    expect(samePersonLoose("", "")).toBe(false);
  });

  it("garde-fou mathématique : taux implicite et jours suspects (case journalière vs total)", () => {
    expect(TAUX_JOUR_GRILLE).toEqual([80, 125, 135, 150, 200]);
    expect(tauxJournalierImplicite(1475, 11.8)).toBeCloseTo(125, 8);
    expect(tauxJournalierImplicite(880, 11)).toBe(80);
    expect(tauxJournalierImplicite(100, 0)).toBeNull();
    // Lignes saines : H 125, F 80, chantier 135/150/200.
    expect(joursTauxSuspect(1975, 15.8)).toBe(false);
    expect(joursTauxSuspect(880, 11)).toBe(false);
    expect(joursTauxSuspect(1539, 11.4)).toBe(false);
    expect(joursTauxSuspect(2400, 19.2)).toBe(false);
    // Signatures d'une case journalière prise pour le total (taux ≈ ×10).
    expect(joursTauxSuspect(1975, 2)).toBe(true);
    expect(joursTauxSuspect(1475, 1.2)).toBe(true);
    expect(joursTauxSuspect(880, 1)).toBe(true);
    expect(joursTauxSuspect(2087.5, 0.6)).toBe(true);
    // Bornes : brut nul = rien à dire ; jours 0 / > 31 = suspect.
    expect(joursTauxSuspect(0, 0)).toBe(false);
    expect(joursTauxSuspect(1500, 0)).toBe(true);
    expect(joursTauxSuspect(1500, 32)).toBe(true);
    // Anomalies fidèles aux fiches : signalées, jamais bloquées (voir aperçu).
    expect(joursTauxSuspect(225, 6.8)).toBe(true);
    expect(joursTauxSuspect(150, 12)).toBe(true);
  });
});
