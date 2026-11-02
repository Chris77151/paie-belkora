import { describe, expect, it } from "vitest";
import type { AppState } from "@/data/types";
import { seed } from "@/data/seed";
import { ensureFicheKenitra0417, KENITRA0417_ROWS } from "./import-fiche-kenitra-04-17-oct";
import {
  DECHARGE_NON_SALARIAL_TOTAUX,
  DECHARGE_OUVRIERS_TOTAUX,
  DECHARGE_ROWS,
  DECHARGE_TOTAUX,
  dechargeTotaux,
  ecartsDecharge0417,
  ensureDecharge0417,
} from "./import-decharge-04-17-oct";

function fresh(): AppState {
  return { ...seed(), employees: [], nonDeclarePayments: [], cashMovements: [] } as unknown as AppState;
}

describe("décharge 04-17/10 — transcription fidèle (garde-fou anti-erreur de saisie)", () => {
  it("69 lignes ouvrières + 3 non salariales = brut 98 347,50, avances 6 300, remis 92 047,50", () => {
    expect(DECHARGE_ROWS).toHaveLength(69);
    expect(dechargeTotaux()).toEqual(DECHARGE_OUVRIERS_TOTAUX);
    expect(DECHARGE_OUVRIERS_TOTAUX).toEqual({ lignes: 69, brut: 87184.5, avances: 5900, remis: 81284.5 });
    expect(DECHARGE_NON_SALARIAL_TOTAUX).toEqual({ lignes: 3, brut: 11163, avances: 400, remis: 10763 });
    // Recomposition : 87 184,50 + 11 163 = 98 347,50 ; 5 900 + 400 = 6 300 ; 81 284,50 + 10 763 = 92 047,50.
    expect(DECHARGE_TOTAUX).toEqual({ lignes: 72, ouvriers: 69, brut: 98347.5, avances: 6300, remis: 92047.5 });
  });

  it("39 démissionnés pour mémoire côté pointage (rien à importer, reste nul)", () => {
    expect(KENITRA0417_ROWS.filter((r) => r.section === "Paye et demissionne")).toHaveLength(39);
  });

  it("7 notes de contrôle exposées comme écarts (à clarifier avant classement)", () => {
    expect(ecartsDecharge0417()).toHaveLength(7);
  });
});

describe("ensureDecharge0417 — le remis prime sur le dû, sans rien perdre", () => {
  it("corrige les 69 versements Kenitra vers le remis, sans créer de doublon", () => {
    const s = fresh();
    ensureFicheKenitra0417(s);
    const avant = s.nonDeclarePayments!.length;
    const r = ensureDecharge0417(s);
    // Tous les noms de la décharge existent déjà (import Kenitra) : zéro création.
    expect(r.crees).toBe(0);
    expect(r.corriges + r.conformes).toBe(69);
    expect(s.nonDeclarePayments!.length).toBe(avant);
    // Totaux du lot ouvrier = 87 184,50 brut / 81 284,50 remis (le remis fait foi).
    const lot = s.nonDeclarePayments!.filter((p) => (p.note ?? "").includes("Décharge 04-17/10"));
    expect(lot).toHaveLength(69);
    const brut = lot.reduce((t, p) => t + p.brut_verse, 0);
    const net = lot.reduce((t, p) => t + p.net_verse, 0);
    expect(Math.round(brut * 100) / 100).toBe(87184.5);
    expect(Math.round(net * 100) / 100).toBe(81284.5);
    // Exemples : Aziz (brut corrigé 2 625 → 2 820, remis 1 320), victor (225 → 1 010).
    const aziz = s.employees.find((e) => `${e.first_name} ${e.last_name}`.toLowerCase() === "aziz chlima")!;
    const payAziz = s.nonDeclarePayments!.find((p) => p.employee_id === aziz.id && (p.note ?? "").includes("Décharge 04-17/10"))!;
    expect([payAziz.brut_verse, payAziz.avance_deduite, payAziz.net_verse]).toEqual([2820, 1500, 1320]);
    // Non salarial au journal (charges, hors paie), jamais en versements.
    expect(s.cashMovements!.filter((m) => m.created_by === "import-decharge-DECHARGE-04-17-OCT-2026-V2")).toHaveLength(3);
    const transp = s.cashMovements!.find((m) => m.id === "cm-dchg1017-transport-zdegh")!;
    expect(transp.montant).toBe(8400);
  });

  it("idempotent + saisie manuelle postérieure préservée", () => {
    const s = fresh();
    ensureFicheKenitra0417(s);
    ensureDecharge0417(s);
    const r2 = ensureDecharge0417(s);
    expect(r2.corriges).toBe(0);
    expect(r2.conformes).toBe(69);
    // L'utilisateur corrige un brut à la main : le rejeu ne l'écrase pas.
    const pay = s.nonDeclarePayments!.find((p) => (p.note ?? "").includes("Décharge 04-17/10"))!;
    pay.brut_verse = 9999;
    pay.net_verse = 9999;
    ensureDecharge0417(s);
    expect(s.nonDeclarePayments!.find((p) => p.id === pay.id)!.brut_verse).toBe(9999);
  });
});
