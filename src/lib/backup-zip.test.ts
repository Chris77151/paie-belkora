import { describe, expect, it } from "vitest";
import { backupBaseName, filterStateForBackup, firmsRows, nonDeclaresRows, sanitizeFilePart, workbookBytes, simpleTablePdf } from "./backup-zip";
import { seed } from "@/data/seed";

describe("backup-zip (sauvegarde ZIP organisee)", () => {
  it("nom de base horodaté et sûr", () => {
    const n = backupBaseName(new Date("2026-03-15T09:05:00"));
    expect(n).toBe("Sauvegarde_Belkora_20260315_0905");
  });

  it("sanitizeFilePart ne laisse aucun séparateur", () => {
    expect(sanitizeFilePart("Fiche d'émargement / Sidi-Yahya.pdf")).not.toMatch(/[\/\\.]/);
    expect(sanitizeFilePart("")).toBe("export");
  });

  it("filterStateForBackup restreint au périmètre société", () => {
    const s = seed();
    const fid = s.firms[0]?.id ?? "x";
    const f = filterStateForBackup(s, fid);
    expect(f.firms.every((x) => x.id === fid)).toBe(true);
    expect(f.employees.every((x) => x.firm_id === fid)).toBe(true);
  });

  it("lignes sociétés stables (aucune invention)", () => {
    const s = seed();
    const rows = firmsRows(s);
    expect(rows.length).toBe(s.firms.length);
    expect(rows[0]).toHaveProperty("Societe");
  });

  it("non-déclarés : période fiche exacte, rattachée en 10/2026 Q1", () => {
    const s = seed();
    s.nonDeclarePayments = [
      { id: "p1", firm_id: s.firms[0].id, employee_id: "e1", year: 2026, month: 10, jours: 10, brut_verse: 1000, net_verse: 1000, mode: "especes", quinzaine: "Q1", periode: "du 20/09/2026 au 03/10/2026", section: "OUVRIERS D", note: "Fiche MIYA", created_at: "2026-10-05" } as never,
    ];
    const rows = nonDeclaresRows(s as never);
    expect(rows[0].PeriodeFiche).toBe("du 20/09/2026 au 03/10/2026");
    expect(rows[0].Rattachement).toBe(`${2026}-10 Q1`);
    expect(rows[0].Section).toBe("OUVRIERS D");
    // La période fiche à cheval 20/09-03/10 (Q2 de septembre) n'est ni la Q1
    // d'octobre (04–17/10) ni la Q2 (18–31/10) : le rattachement suit les champs
    // stockés (tag Q1 prioritaire ici), la fiche exacte reste reprise telle quelle.
    expect(rows[0].PeriodeFiche).not.toContain("01/10/2026 au 15/10/2026");
    expect(rows[0].PeriodeFiche).not.toContain("16/10/2026");
  });

  it("workbook + pdf générables sans navigateur (hors IndexedDB)", () => {
    const s = seed();
    const x = workbookBytes(firmsRows(s), "Societes", "Titre");
    expect(x.length).toBeGreaterThan(100);
    const p = simpleTablePdf("Societes", "sous-titre", ["A", "B"], [["x", "y"]]);
    expect(p.length).toBeGreaterThan(100);
    expect(String.fromCharCode(p[0], p[1], p[2], p[3])).toBe("%PDF");
  });
});
