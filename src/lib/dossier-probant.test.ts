import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import {
  annexZipName,
  archiveIdForPreuve,
  dossierBaseName,
  preuveIndexRow,
  buildDossierProbantZip,
} from "./dossier-probant";
import type { PreuveAnnexe } from "./report-preuves";

const P = (over: Partial<PreuveAnnexe> = {}): PreuveAnnexe => ({
  ref: "12/EM-2026-10-MIYA",
  periodeExacte: "du 20/09/2026 au 03/10/2026",
  fichier: "preuves/2026-09-Q2-MIYA-SIDI-YAHYA.pdf",
  label: "Fiche MIYA Q2",
  sha256: "5759039590EBC00BB9FD20FBB05C4896D851AEF5D7EE23477FE1F9FB2B24074C",
  taille: 194082,
  origine: "référentiel",
  ...over,
});

describe("dossier probant — nommage et index (jamais de résumé)", () => {
  it("annexZipName : ordre + ref + nom d'origine, extension .pdf garantie", () => {
    expect(annexZipName(0, P())).toBe("01-12_EM-2026-10-MIYA__2026-09-Q2-MIYA-SIDI-YAHYA.pdf");
    expect(annexZipName(11, P({ ref: "A/B", fichier: "scan" }))).toMatch(/^12-A_B__scan\.pdf$/);
  });

  it("preuveIndexRow : SHA-256 complet, jamais tronqué", () => {
    const row = preuveIndexRow(P(), "01-x.pdf");
    expect(row["EmpreinteSHA256"]).toBe(P().sha256);
    expect(String(row["EmpreinteSHA256"])).toHaveLength(64);
    expect(row["FichierDansZip"]).toBe("annexes/01-x.pdf");
  });

  it("dossierBaseName : entité + AAAA-MM", () => {
    expect(dossierBaseName("MIYA BELKORA DESIGN SARL AU", 2026, 9)).toBe(
      "DossierProbant_MIYA_BELKORA_DESIGN_SARL_2026-09",
    );
  });

  it("archiveIdForPreuve : retrouve l'id IndexedDB via le libellé exact", () => {
    const list = [{ id: "abc123", filename: "scan.pdf" }] as never[];
    const preuve = P({ origine: "archive", fichier: "scan.pdf (archive locale — voir Preuves de paie)" });
    expect(archiveIdForPreuve(list as never, preuve)).toBe("abc123");
    expect(archiveIdForPreuve(list as never, P())).toBeNull();
  });

  it("buildDossierProbantZip : rapports + annexe byte-identique + index + lisez-moi", async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer as ArrayBuffer;
    const { blob, filename } = await buildDossierProbantZip({
      zipBase: "DossierProbant_X_2026-09",
      rapports: [{ nom: "RAPPORT.pdf", bytes }],
      fichiers: [{ preuve: P(), nomZip: "01-x.pdf", bytes, shaReel: "aa", tailleReelle: 4 }],
      manquants: [],
      indexRows: [preuveIndexRow(P(), "01-x.pdf")],
      lisezMoi: "LISEZ-MOI",
    });
    expect(filename).toBe("DossierProbant_X_2026-09.zip");
    const zip = await JSZip.loadAsync(blob);
    expect(Object.keys(zip.files).filter((k) => !k.endsWith("/")).sort()).toEqual([
      "ANNEXE-INDEX.xlsx",
      "LISEZ-MOI.txt",
      "RAPPORT.pdf",
      "annexes/01-x.pdf",
    ]);
    const back = await zip.file("annexes/01-x.pdf")!.async("arraybuffer");
    expect(new Uint8Array(back)).toEqual(new Uint8Array([0x25, 0x50, 0x44, 0x46]));
  });
});
