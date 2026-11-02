/**
 * Export du FORMULAIRE VIERGE FR/AR de recueil des informations salarié.
 *
 * Source unique des colonnes : `employee-manual-form.ts` (MANUAL_COLUMNS,
 * libellés FR + AR en script natif). Ce module ne fait que RENDRE :
 *  - PDF jsPDF : français uniquement (polices WinAnsi sans arabe ; l'arabe
 *    script vit dans l'Excel et le HTML) — aucune translittération affichée ;
 *  - Excel : délégué à `buildManualFormWorkbook` (bilingue intégral) ;
 *  - HTML : délégué à `buildManualFormHtml` (bilingue intégral, RTL).
 *
 * Fiche de COLLECTE uniquement : aucune mention CNDP (le consentement vit
 * sur sa fiche spéciale CNDP-PTG / CNDP-VID, page CNDP).
 * Ne calcule rien, n'exporte aucune donnée personnelle : que des cases vides.
 * Socle pdf-kit (en-tête, pied, palette).
 */
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import type { Firm } from "@/data/types";
import { asciiSpaces, pdfText } from "./format";
import {
  FONT,
  FS,
  M,
  CW,
  HEAD_RUN,
  afterTable,
  drawFullHeader,
  drawTitleBox,
  ensure,
  firmLogoPath,
  firmPalette,
  lineHeight,
  loadLogo,
  paintFooters,
  tableMargin,
  tableStyles,
  type Cursor,
} from "./pdf-kit";
import { DOC_TITLES } from "./doc-titles";
import {
  MANUAL_COLUMNS,
  MANUAL_FORM_VERSION,
  buildManualFormHtml,
  buildManualFormWorkbook,
  manualFormFileName,
  previewManualFormHtml,
} from "./employee-manual-form";
import { anchorBottom, ensureBlock } from "./pdf-kit";
import { pdfArabicCartouche, pdfFieldLine, pdfSectionTitle } from "./form-print-kit";

export { buildManualFormHtml, buildManualFormWorkbook, manualFormFileName, previewManualFormHtml, MANUAL_FORM_VERSION };
export { MANUAL_COLUMNS as MANUAL_FORM_COLUMNS };

export function employeeFormFileName(firmId: string, ext: string): string {
  return manualFormFileName(firmId, ext);
}

function sectionTitle(doc: jsPDF, pal: ReturnType<typeof firmPalette>, cur: Cursor, title: string): void {
  ensure(cur, 14);
  doc.setFont(FONT, "bold").setFontSize(FS.section).setTextColor(...pal.deep);
  doc.text(asciiSpaces(title), M, cur.y);
  cur.y += lineHeight(FS.section, 1.1);
  doc.setDrawColor(...pal.olive).setLineWidth(0.3);
  doc.line(M, cur.y, M + CW, cur.y);
  cur.y += 4;
}

function fieldLine(
  doc: jsPDF,
  pal: ReturnType<typeof firmPalette>,
  cur: Cursor,
  label: string,
  lineLen = 70,
): void {
  ensure(cur, 8);
  doc.setFont(FONT, "normal").setFontSize(FS.body).setTextColor(...pal.ink);
  const lx = M;
  doc.text(asciiSpaces(label), lx, cur.y);
  const labelW = doc.getTextWidth(asciiSpaces(label));
  const x1 = lx + labelW + 2;
  const x2 = Math.min(x1 + lineLen, M + CW);
  doc.setDrawColor(150, 150, 150).setLineWidth(0.2);
  doc.line(x1, cur.y + 0.8, x2, cur.y + 0.8);
  cur.y += lineHeight(FS.body, 1.25);
}

function checkLine(doc: jsPDF, pal: ReturnType<typeof firmPalette>, cur: Cursor, text: string): void {
  ensure(cur, 8);
  doc.setFont(FONT, "normal").setFontSize(FS.body).setTextColor(...pal.ink);
  doc.text(asciiSpaces(`[ ]  ${text}`), M, cur.y);
  cur.y += lineHeight(FS.body, 1.25);
}

/**
 * Construit le PDF FICHE-V — fiche d’information VIERGE (famille V, collecte).
 * Socle commun : code famille, sections numérotées pilotées par MANUAL_COLUMNS
 * (champ = label FR + format + exemple + * obligatoire),
 * tableau des ayants droit, signatures. Testable hors navigateur.
 */
export async function buildEmployeeFormPdf(firm: Firm): Promise<jsPDF> {
  const pal = firmPalette(firm);
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  doc.setProperties({ title: `Fiche d’information vierge — ${firm.name}` });
  const logo = await loadLogo(firmLogoPath(firm));
  const cur: Cursor = { doc, firm, pal, y: drawFullHeader(doc, firm, logo, pal), page: 1 };

  cur.y = drawTitleBox(doc, pal, `${DOC_TITLES.ficheSalarie} — Vierge`, cur.y) + 4;
  pdfArabicCartouche(doc, pal, cur);
  doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
  const intro = doc.splitTextToSize(
    pdfText(`Création / Mise à jour (entourer). Réservé paie : matricule. À remplir en capitales. Document de collecte : cases vides, aucune donnée personnelle. Les champs marqués * sont obligatoires pour créer la fiche.`),
    CW,
  );
  doc.text(intro, M, cur.y);
  cur.y += intro.length * lineHeight(FS.note, 1.25) + 3;

  const SECTIONS: { n: string; title: string; key: string }[] = [
    { n: "A", title: "Identité", key: "A" },
    { n: "B", title: "Famille / Personnes à charge", key: "B" },
    { n: "C", title: "Coordonnées (bulletin PDF envoyé par e-mail PRO)", key: "C" },
    { n: "D", title: "Emploi / Contrat", key: "D" },
    { n: "E", title: "Paie / Banque", key: "E" },
  ];
  for (const s of SECTIONS) {
    pdfSectionTitle(doc, pal, cur, `${s.n} — ${s.title}`);
    for (const c of MANUAL_COLUMNS.filter((x) => x.section === s.key)) {
      pdfFieldLine(doc, pal, cur, {
        fr: c.fr,
        ar: c.ar,
        hint: c.list ? `entourer : ${c.list.join(" / ")}` : c.key === "birth_date" || c.key === "hire_date" || c.key === "contract_end" ? "AAAA-MM-JJ (ou JJ/MM/AAAA)" : c.key === "cnss_number" ? "9 chiffres (ou vide)" : c.key === "bank_rib" ? "24 chiffres (ou vide)" : undefined,
        example: c.example || undefined,
        required: c.required,
      });
    }
  }

  // F — Ayants droit (détail)
  pdfSectionTitle(doc, pal, cur, "F — Personnes à charge (détail, justifie « dependents »)");
  doc.setFont(FONT, "bold").setFontSize(FS.note).setTextColor(...pal.ink);
  doc.text(pdfText("Déductions IR déclarées : ........  (= lignes « oui » ci-dessous)"), M, cur.y);
  cur.y += 6;
  autoTable(doc, {
    startY: cur.y,
    head: [["N°", "Nom et prénom", "Lien", "Naissance (AAAA-MM-JJ)", "À charge ?"]],
    body: ["1", "2", "3", "4", "5", "6"].map((n) => [n, "", "", "", "[ ] oui  [ ] non"]),
    ...tableStyles(pal),
    styles: { ...tableStyles(pal).styles, fontSize: 9 },
    margin: tableMargin(M),
  });
  afterTable(cur, 4);
  doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
  doc.text(pdfText("Joindre : livret de famille / actes de naissance."), M, cur.y);
  cur.y += 6;

  // G — Pièces + signatures
  pdfSectionTitle(doc, pal, cur, "G — Pièces à joindre (cocher)");
  checkLine(doc, pal, cur, "CIN  /  Contrat signé  /  CNSS  /  ANAPEC  /  RIB  /  Visite médicale");
  checkLine(doc, pal, cur, "Diplôme  /  Famille (livret, actes)  /  Séjour  /  Autre : ....................");
  pdfSectionTitle(doc, pal, cur, "H — Déclarations et signatures");
  doc.setFont(FONT, "normal").setFontSize(FS.note).setTextColor(...pal.ink);
  const mention =
    "Je certifie l’exactitude des informations ci-dessus.";
  const lines = doc.splitTextToSize(pdfText(mention), CW);
  doc.text(lines, M, cur.y);
  cur.y += lines.length * lineHeight(FS.note, 1.25) + 4;
  anchorBottom(cur, 72); // signatures plaquées en bas de page (dernière page)
  ensureBlock(cur, 30); // bas de page insécable : signatures jamais orphelines
  fieldLine(doc, pal, cur, "Fait à :                                   Le : ..../..../........");
  fieldLine(doc, pal, cur, "Signature salarié :");
  fieldLine(doc, pal, cur, "Visa RH (nom + code PIN) :");
  cur.y += 2;
  doc.setFont(FONT, "italic").setFontSize(FS.micro).setTextColor(...pal.muted);
  doc.text(asciiSpaces(`${MANUAL_FORM_VERSION} — SMIG 17,92 DH / SMAG 97,44 DH. Arabe script : Excel + HTML. Toute modification (adresse, RIB, charges) = fiche MAJ.`), M, cur.y);

  paintFooters(doc, firm, pal);
  return doc;
}

/** Exporte le PDF vierge (téléchargement navigateur). */
export async function exportEmployeeFormPdf(firm: Firm): Promise<void> {
  const doc = await buildEmployeeFormPdf(firm);
  doc.save(employeeFormFileName(firm.id, "pdf"));
}

/** Exporte le tableur vierge BILINGUE (4 feuilles). Conservé pour compatibilité. */
export function exportEmployeeFormXlsx(firm: Firm): void {
  const wb = buildManualFormWorkbook(firm);
  XLSX.writeFile(wb, manualFormFileName(firm.id, "xlsx"));
}
