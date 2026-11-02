import { describe, expect, it } from "vitest";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { Firm } from "@/data/types";
import {
  CW,
  FOOT,
  FS,
  H,
  HEAD_RUN,
  M,
  PT2MM,
  TITLE_CHAR_SPACE,
  W,
  anchorBottom,
  drawFooter,
  drawFullHeader,
  drawSignatureRight,
  drawDocHead,
  drawTitleBox,
  ensure,
  ensureBlock,
  escapeHtml,
  firmLogoPath,
  firmPalette,
  layoutRuns,
  lineHeight,
  newPage,
  parseRuns,
  reportTableStyles,
  runsToHtml,
  paintFooters,
  tableMargin,
  tableStyles,
  wrapTitle,
  type Cursor,
} from "./pdf-kit";

const firm = {
  id: "f1",
  name: "Miya Belkora Design",
  regime: "SMIG",
  ice: "002711234000059",
  if_fiscal: "45123789",
  address: "Route de l'Ourika, Marrakech",
} as unknown as Firm;

function cursor(y: number): Cursor {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  return { doc, firm, pal: firmPalette(firm), y, page: 1 };
}

describe("grille A4 — cohérence des constantes", () => {
  it("la largeur de composition dérive de la marge (aucune valeur en double)", () => {
    expect(W).toBe(210);
    expect(H).toBe(297);
    expect(CW).toBe(W - 2 * M);
  });

  it("la marge reste au-dessus du seuil de rognage à l'impression (15 mm)", () => {
    expect(M).toBeGreaterThanOrEqual(15);
  });

  it("l'en-tête courant et le pied laissent une zone de texte utile", () => {
    expect(H - FOOT - HEAD_RUN).toBeGreaterThan(200);
  });
});

describe("lineHeight — conversion point → mm", () => {
  it("applique PT2MM et le facteur d'interligne, pas un facteur inventé", () => {
    expect(lineHeight(10)).toBeCloseTo(10 * PT2MM * 1.32, 6);
  });

  it("une ligne de corps mesure environ 4,7 mm — pas 5 ni 8", () => {
    // Contre-exemple historique : `fs * 0,5 * 1,5` donnait 7,5 mm pour un corps de 10 pt,
    // soit ~60 % de trop, d'où la dérive verticale des blocs suivants.
    expect(lineHeight(FS.body)).toBeGreaterThan(4.5);
    expect(lineHeight(FS.body)).toBeLessThan(5);
  });

  it("est strictement croissante avec le corps", () => {
    expect(lineHeight(FS.note)).toBeLessThan(lineHeight(FS.body));
    expect(lineHeight(FS.body)).toBeLessThan(lineHeight(FS.title));
  });
});

describe("échelle typographique", () => {
  it("reste fermée et hiérarchisée (micro < note < body < section < title)", () => {
    expect(FS.micro).toBeLessThan(FS.note);
    expect(FS.note).toBeLessThan(FS.body);
    expect(FS.body).toBeLessThan(FS.section);
    expect(FS.section).toBeLessThan(FS.title);
  });

  it("ne descend jamais sous 6 pt — illisible à l'impression", () => {
    for (const size of Object.values(FS)) expect(size).toBeGreaterThanOrEqual(6);
  });
});

describe("ensure — pagination", () => {
  it("ne pagine pas quand le bloc tient dans la page", () => {
    const c = cursor(50);
    ensure(c, 20);
    expect(c.page).toBe(1);
    expect(c.y).toBe(50);
    expect(c.doc.getNumberOfPages()).toBe(1);
  });

  it("ajoute une page dès que le bloc mordrait sur le pied", () => {
    const c = cursor(H - FOOT - 5);
    ensure(c, 20);
    expect(c.page).toBe(2);
    expect(c.doc.getNumberOfPages()).toBe(2);
  });

  it("repositionne le curseur sous l'en-tête courant après un saut de page", () => {
    const c = cursor(H - FOOT - 5);
    ensure(c, 20);
    expect(c.y).toBe(HEAD_RUN);
  });

  it("aucun contenu ne peut être posé sous H - FOOT", () => {
    const c = cursor(100);
    for (let i = 0; i < 40; i++) {
      ensure(c, 12);
      expect(c.y + 12).toBeLessThanOrEqual(H - FOOT);
      c.y += 12;
    }
  });
});

describe("newPage — pages suivantes avec haut de page", () => {
  it("ajoute une page ET dessine l'en-tête courant (jamais de page nue)", () => {
    const c = cursor(200);
    newPage(c);
    expect(c.page).toBe(2);
    expect(c.doc.getNumberOfPages()).toBe(2);
    expect(c.y).toBe(HEAD_RUN);
  });
});

describe("ensureBlock — bas de page insécable", () => {
  it("fait sauter la page quand le bloc signature n'y tient pas", () => {
    const c = cursor(H - FOOT - 5);
    ensureBlock(c, 34);
    expect(c.page).toBe(2);
    expect(c.y).toBe(HEAD_RUN);
  });

  it("ne pagine pas quand le bloc tient dans la page", () => {
    const c = cursor(50);
    ensureBlock(c, 34);
    expect(c.page).toBe(1);
    expect(c.y).toBe(50);
  });
});

describe("drawDocHead — haut de page (titre + contexte)", () => {
  it("avance le curseur sous le titre et ses lignes de contexte", () => {
    const c = cursor(HEAD_RUN);
    const before = c.y;
    drawDocHead(c.doc, c.pal, c, "TITRE", ["Société — Site : X", "Version"]);
    expect(c.doc.getNumberOfPages()).toBe(1);
    expect(c.y).toBeGreaterThan(before);
  });
});

describe("anchorBottom — signatures plaquées en bas de page", () => {
  it("descend le curseur quand la page est presque vide (document d'une page)", () => {
    const c = cursor(HEAD_RUN + 10);
    anchorBottom(c, 64);
    expect(c.page).toBe(1);
    expect(c.y).toBeCloseTo(H - FOOT - 64, 2);
  });

  it("ne bouge pas quand la page est déjà bien remplie", () => {
    const c = cursor(H - FOOT - 70);
    anchorBottom(c, 64);
    expect(c.y).toBeCloseTo(H - FOOT - 70, 6);
  });

  it("ne fait jamais passer le bloc sous le pied", () => {
    const c = cursor(HEAD_RUN + 10);
    anchorBottom(c, 64);
    expect(c.y + 64).toBeLessThanOrEqual(H - FOOT + 0.01);
  });
});

describe("wrapTitle — capitales espacées sans dépassement", () => {
  it("aucune ligne rendue ne dépasse la largeur utile, interlettrage inclus", () => {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    doc.setFont("times", "bold").setFontSize(21);
    const title = "[CNDP-PTG] CONSENTEMENT — POINTAGE ET CONTRÔLE DES HORAIRES — FADWA SEMLANI";
    for (const line of wrapTitle(doc, title, 21, CW)) {
      expect(doc.getTextWidth(line) + TITLE_CHAR_SPACE * line.length).toBeLessThanOrEqual(CW + 0.01);
    }
  });

  it("ne perd aucun mot à la découpe", () => {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    const title = "[CNDP-PTG] CONSENTEMENT — POINTAGE ET CONTRÔLE DES HORAIRES — FADWA SEMLANI";
    expect(wrapTitle(doc, title, 21, CW).join(" ")).toBe(title.toUpperCase());
  });

  it("un titre court tient sur une seule ligne", () => {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    expect(wrapTitle(doc, "BULLETIN DE PAIE", 21, CW)).toHaveLength(1);
  });
});

describe("drawSignatureRight — bloc signature officiel (nom à droite, filet 6 cm)", () => {
  it("pose le bloc sans changer de page ni descendre sous le pied", () => {
    const c = cursor(100);
    drawSignatureRight(c.doc, c.pal, c, "Miya BELKORA", "Gérante");
    expect(c.page).toBe(1);
    expect(c.y).toBeGreaterThan(100);
    expect(c.y).toBeLessThanOrEqual(H - FOOT + 1);
  });
});

describe("variante rapport — marges 1,5 cm sans changer les documents existants", () => {
  it("tableStyles garde 22 mm par défaut et accepte 15 mm", () => {
    const pal = firmPalette(firm);
    expect(tableStyles(pal).margin).toMatchObject({ left: 22, right: 22 });
    expect(tableStyles(pal, 15).margin).toMatchObject({ left: 15, right: 15 });
  });

  it("reportTableStyles : Times, zébrage teinté mono-teinte, marges paramétrables", () => {
    const pal = firmPalette(firm);
    const st = reportTableStyles(pal, 15);
    expect(st.styles).toMatchObject({ font: "times", fontSize: 10 });
    expect(st.headStyles).toMatchObject({ fontSize: 10 });
    expect(st.alternateRowStyles).toMatchObject({ fillColor: [...pal.tint] });
    expect(st.margin).toMatchObject({ left: 15, right: 15 });
  });

  it("en-tête, titre et pied acceptent la marge rapport sans erreur", () => {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    const pal = firmPalette(firm);
    const y0 = drawFullHeader(doc, firm, null, pal, 15);
    expect(y0).toBeGreaterThan(0);
    const y1 = drawTitleBox(doc, pal, "TITRE", y0, "sous-titre", 15);
    expect(y1).toBeGreaterThan(y0);
    drawFooter(doc, firm, pal, 1, 1, 15);
    paintFooters(doc, firm, pal, 15);
    expect(doc.getNumberOfPages()).toBe(1);
  });

  it("le curseur propage la marge (newPage + drawDocHead)", () => {
    const c = cursor(200);
    c.m = 15;
    newPage(c);
    expect(c.y).toBe(HEAD_RUN);
    expect(c.page).toBe(2);
  });
});

describe("paintFooters — numérotation a posteriori", () => {
  it("pose un pied sur chaque page, y compris celles ajoutées en cours de rendu", () => {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    doc.addPage();
    doc.addPage();
    paintFooters(doc, firm, firmPalette(firm));
    expect(doc.getNumberOfPages()).toBe(3);
  });
});

describe("tableMargin — réserve de pied anti-débordement", () => {
  it("réserve la zone du pied (FOOT) en bas, tête courante en haut", () => {
    expect(tableMargin()).toMatchObject({ left: M, right: M, top: HEAD_RUN, bottom: FOOT });
    expect(tableMargin(15)).toMatchObject({ left: 15, right: 15, bottom: FOOT });
    expect(tableMargin(M, 24)).toMatchObject({ top: 24, bottom: FOOT });
  });

  it("les deux socles de tableaux portent la réserve (aucun margin sans bottom)", () => {
    const pal = firmPalette(firm);
    expect(tableStyles(pal).margin).toMatchObject({ bottom: FOOT });
    expect(tableStyles(pal, 15).margin).toMatchObject({ bottom: FOOT });
    expect(reportTableStyles(pal, 15).margin).toMatchObject({ bottom: FOOT });
  });

  it("régression page 7/9 : aucune cellule n'entre dans la zone du pied, sur aucune page", () => {
    const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    const pal = firmPalette(firm);
    // Cas réel : colonne « Acteur / Note » à texte long, comme le journal de caisse.
    const longNote =
      "Khalifa / Youssef - 3attach (libellé obscur, à clarifier avec le pointeur - 109,0 / 763 DH) " +
      "- date de remise non renseignée sur la décharge (fin de période par défaut).";
    const maxYByPage = new Map<number, number>();
    autoTable(doc, {
      startY: 30,
      head: [["Date", "Sens", "Nature", "Montant", "Acteur / Note"]],
      body: Array.from({ length: 40 }, (_, i) => [
        "2026-10-17", "Sortie", "autre", "763", `${longNote} (#${i + 1})`,
      ]),
      ...reportTableStyles(pal, 15),
      columnStyles: {
        0: { cellWidth: 24 },
        1: { cellWidth: 18 },
        2: { cellWidth: 36 },
        3: { cellWidth: 26, halign: "right" },
        4: { cellWidth: "auto" },
      },
      margin: tableMargin(15),
      // Sonde : bas de chaque cellule dessinée, page par page.
      didDrawCell: (d) => {
        const page = (d as unknown as { pageNumber: number }).pageNumber;
        const cell = (d as unknown as { cell: { y: number; height: number } }).cell;
        maxYByPage.set(page, Math.max(maxYByPage.get(page) ?? 0, cell.y + cell.height));
      },
    });
    // Pagination engagée, et sur CHAQUE page le contenu reste au-dessus du pied.
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    const limit = doc.internal.pageSize.getHeight() - FOOT;
    expect(maxYByPage.size).toBe(doc.getNumberOfPages());
    for (const [page, maxY] of maxYByPage) {
      expect(maxY, `page ${page}`).toBeLessThanOrEqual(limit);
    }
  });
});

describe("logo", () => {
  it("retombe sur le logo Miya quand la société n'en définit aucun", () => {
    expect(firmLogoPath(firm)).toBe("/logo-miya.png");
  });

  it("respecte le logo propre à la société", () => {
    expect(firmLogoPath({ ...firm, logo_path: "/logo-abc.png" } as Firm)).toBe("/logo-abc.png");
  });
});

describe("parseRuns — balisage des données clés", () => {
  it("isole un fragment gras", () => {
    expect(parseRuns("du **4 mai 2026** au")).toEqual([
      { t: "du " },
      { t: "4 mai 2026", b: true },
      { t: " au" },
    ]);
  });

  it("isole un fragment italique", () => {
    expect(parseRuns("web *full-stack*")).toEqual([{ t: "web " }, { t: "full-stack", i: true }]);
  });

  it("laisse un astérisque isolé littéral — aucune donnée perdue par le balisage", () => {
    expect(parseRuns("3 * 4 = 12")).toEqual([{ t: "3 * 4 = 12" }]);
  });

  it("rend un texte sans balisage à l'identique", () => {
    const plain = "Attestation délivrée à l'intéressé, à sa demande.";
    expect(parseRuns(plain)).toEqual([{ t: plain }]);
  });

  it("préserve intégralement le texte, balises retirées", () => {
    const src = "**Monsieur X**, employé depuis le **01/03/2019**, en *CDD*.";
    expect(parseRuns(src).map((r) => r.t).join("")).toBe(
      "Monsieur X, employé depuis le 01/03/2019, en CDD.",
    );
  });
});

describe("runsToHtml", () => {
  it("traduit le balisage en HTML sémantique", () => {
    expect(runsToHtml("du **4 mai** au *31*")).toBe("du <strong>4 mai</strong> au <em>31</em>");
  });

  it("échappe le HTML AVANT de baliser (pas d'injection par le contenu)", () => {
    expect(runsToHtml("**<script>**")).toBe("<strong>&lt;script&gt;</strong>");
  });
});

describe("layoutRuns — découpe en lignes", () => {
  const doc = () => new jsPDF({ unit: "mm", format: "a4" });

  it("ne dépasse jamais la largeur de composition", () => {
    const d = doc();
    const long = "La présente attestation est délivrée à l'intéressé, à sa demande, pour servir et faire valoir ce que de droit. ".repeat(4);
    for (const line of layoutRuns(d, parseRuns(long), CW, FS.body)) {
      d.setFontSize(FS.body).setFont("times", "normal");
      const w = line.reduce((a, x) => a + x.w, 0) + (line.length - 1) * d.getTextWidth(" ");
      expect(w).toBeLessThanOrEqual(CW + 0.01);
    }
  });

  it("mesure les mots en gras avec la graisse grasse, pas la normale", () => {
    const d = doc();
    const [plain] = layoutRuns(d, parseRuns("ATTESTATION"), CW, FS.body);
    const [bold] = layoutRuns(d, parseRuns("**ATTESTATION**"), CW, FS.body);
    expect(bold[0].w).toBeGreaterThan(plain[0].w);
  });

  it("soude la ponctuation au fragment gras qui la précède", () => {
    const d = doc();
    const [line] = layoutRuns(d, parseRuns("**OUTERGA**, titulaire"), CW, FS.body);
    // Un seul mot « OUTERGA, » — sinon le PDF afficherait « OUTERGA , ».
    expect(line[0].segs.map((s) => s.t).join("")).toBe("OUTERGA,");
    expect(line[0].segs[0].b).toBe(true);
    expect(line[0].segs[1].b).toBeUndefined();
  });

  it("ne perd aucun mot à la découpe", () => {
    const d = doc();
    const src = "Monsieur **Moustafa OUTERGA**, titulaire de la carte nationale d'identité, a effectué un stage.";
    const words = layoutRuns(d, parseRuns(src), 60, FS.body)
      .flat()
      .map((w) => w.segs.map((s) => s.t).join(""))
      .join(" ");
    expect(words).toBe(src.replace(/\*\*/g, ""));
  });
});

describe("escapeHtml", () => {
  it("neutralise les caractères actifs du HTML", () => {
    expect(escapeHtml('<script>a & b</script>')).toBe("&lt;script&gt;a &amp; b&lt;/script&gt;");
  });

  it("échappe l'esperluette avant les chevrons (pas de double échappement)", () => {
    expect(escapeHtml("&lt;")).toBe("&amp;lt;");
  });
});
