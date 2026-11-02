import { describe, expect, it } from "vitest";
import { FAMILY_V_CODE, FORM_CSS, coverHtml, footerHtml, safeFileToken } from "./form-print-kit";

describe("form-print-kit", () => {
  it("code famille vierge stable", () => {
    expect(FAMILY_V_CODE).toBe("FICHE-V");
  });

  it("page de garde porte le code famille et la mise en garde", () => {
    const html = coverHtml({
      code: "CNDP-PTG",
      titleFr: "Consentement — Pointage",
      titleAr: "الموافقة",
      entityLine: "Pépinière Belkora",
      siteLine: "Site : Sidi Yahya",
      version: "CNDP-v2026.02",
      warnFr: "Ne pas confondre avec le dossier entité.",
    });
    expect(html).toContain("CNDP-PTG");
    expect(html).toContain("Ne pas confondre");
    expect(html).toContain('dir="rtl"');
  });

  it("page de garde sans code : aucun badge affiché (fiches grand public)", () => {
    const html = coverHtml({
      titleFr: "Fiche d’information salarié",
      titleAr: "استمارة معلومات الأجير",
      entityLine: "Test",
      siteLine: "Création",
      version: "v1",
    });
    expect(html).not.toContain('class="code"');
    expect(html).toContain("Fiche d’information salarié");
  });

  it("pied sans code : version seule, sans séparateur orphelin", () => {
    const foot = footerHtml("", "v1");
    expect(foot).toContain("v1");
    expect(foot).not.toContain("<span> · ");
  });
  it("titres de section alignés à gauche, filet vert clair (gabarit officiel \\section*)", () => {
    expect(FORM_CSS).toContain(".sec h2");
    expect(FORM_CSS).toContain("justify-content:space-between");
    expect(FORM_CSS).toContain("border-bottom:1px solid #52B788");
  });

  it("charte officielle v1.1 (vert foncé #1B4332, filet #52B788, PAS les variantes #2C5F2D / #97BC62 / #E8F5E9)", () => {
    expect(FORM_CSS).toContain("#1B4332");
    expect(FORM_CSS).toContain("#52B788");
    expect(FORM_CSS).not.toContain("#2C5F2D");
    expect(FORM_CSS).not.toContain("#97BC62");
    expect(FORM_CSS).not.toContain("#E8F5E9");
  });

  it("section signatures ancrée en bas de page", () => {
    expect(FORM_CSS).toContain(".sec.signzone");
    expect(FORM_CSS).toContain("margin-top:auto");
  });

  it("nom de fichier sûr (sans accents ni espaces)", () => {
    expect(safeFileToken("12-Yasmine EL FASSI")).toBe("12-Yasmine-EL-FASSI");
    expect(safeFileToken("")).toBe("sans-nom");
  });
});
