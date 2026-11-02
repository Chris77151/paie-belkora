/**
 * Socle d’impression commun aux formulaires RH — familles V et C.
 *
 * Deux familles, jamais confondues :
 *  - Famille V (« FICHE-V ») — fiche d’information salarié VIERGE (collecte).
 *    Vit page Salariés. Cases vides, aucune donnée personnelle.
 *  - Famille C (« CNDP-PTG » / « CNDP-VID ») — consentements CNDP PRÉ-REMPLIS
 *    par salarié (pointage F112, vidéosurveillance F211). Vit page CNDP.
 *  - Hors familles — « DOSSIER-CNDP-ENTITE » : fiches F112/F211/F118 + registre
 *    de l’entité, à recopier sur cndp.ma. Jamais mélangé aux formulaires à signer.
 *
 * Typographie (skills `redaction-francaise`, `typographie-arabe`) :
 *  - HTML/Excel : FR soigné (« … » avec insécables, É, ’, …) + AR MSA
 *    (فصحى), ponctuation arabe (، ؛ ؟), `dir="rtl"`, script arabe natif.
 *  - PDF jsPDF (WinAnsi) : FR uniquement (les polices standard ne portent pas
 *    l'écriture arabe ; y injecter du script produit des glyphes parasites).
 *    Cartouche systématique renvoyant vers l'Excel et le HTML pour l'arabe
 *    script. Transit par `asciiSpaces` / `pdfText`. Aucune translittération
 *    latine affichée (ni « al-ism », ni « tawqi3 », ni « 3an al-… »).
 */

import type { jsPDF } from "jspdf";
import { asciiSpaces, pdfText } from "./format";
import {
  FONT,
  FS,
  M,
  CW,
  ensure,
  lineHeight,
  type Cursor,
} from "./pdf-kit";

export const FAMILY_V_CODE = "FICHE-V";
export const FAMILY_C_POINTAGE_CODE = "CNDP-PTG";
export const FAMILY_C_VIDEO_CODE = "CNDP-VID";
export const DOSSIER_ENTITE_CODE = "DOSSIER-CNDP-ENTITE";

/** Un champ de formulaire : libellé FR + intitulé arabe MSA (script natif) + format + exemple + criticité. */
export interface PrintField {
  /** Libellé français (typographie soignée). */
  fr: string;
  /** Intitulé arabe MSA en script natif (affiché en HTML/Excel, `dir="rtl"`). */
  ar?: string;
  /** Translitération latine historique (conservée pour compatibilité, NON affichée). */
  arLat?: string;
  /** Format attendu (« AAAA-MM-JJ », « 9 chiffres »…). */
  hint?: string;
  /** Exemple de valeur. */
  example?: string;
  /** Champ bloquant pour le traitement (paie/CNDP). */
  required?: boolean;
  /** Valeur pré-remplie (famille C) ou vide (famille V). */
  value?: string;
}

/* ------------------------------------------------------------------ HTML ------------------------------------------------------------------ */

function escH(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Feuille de style commune à tous les formulaires imprimables. */
export const FORM_CSS = `@page{size:A4;margin:14mm}*{box-sizing:border-box}
body{font-family:"Segoe UI",Tahoma,Arial,"Noto Sans Arabic",sans-serif;color:#1a1a1a;margin:0;padding:12mm}
.cover{border:2px solid #1B4332;border-radius:6px;padding:10px 12px;margin-bottom:12px}
.cover .code{display:inline-block;background:#1B4332;color:#fff;font-size:11px;font-weight:700;padding:2px 10px;border-radius:4px;letter-spacing:.04em}
.cover h1{font-size:17px;margin:6px 0 2px}.cover .sub{font-size:11px;color:#444}
.cover .warn{font-size:11px;background:#FFF8E1;border:1px solid #E6C200;border-radius:4px;padding:6px 8px;margin-top:8px}
.sec{margin:12px 0 4px}.sec h2{font-size:14px;color:#1B4332;margin:0 0 6px;display:flex;justify-content:space-between;align-items:baseline;gap:8px;border-bottom:1px solid #52B788;padding-bottom:3px}.sec h2 .ar{font-size:12px;color:#6B7280}
/* Bas de page : la section signatures est poussée en bas de la page (documents d'une page) */
body{display:flex;flex-direction:column;min-height:245mm}.sec.signzone{margin-top:auto;page-break-inside:avoid}
.fld{display:flex;gap:8px;align-items:flex-start;margin:5px 0;page-break-inside:avoid}
.lbl{flex:0 0 46%}.lbl .fr{display:block;font-size:11px;font-weight:600}.lbl .ar{display:block;font-size:11.5px;color:#1B4332;font-family:"Noto Sans Arabic","Cairo",Tahoma,Arial,sans-serif}
.lbl .lat{display:block;font-size:10px;color:#1B4332;font-style:italic}
.lbl .meta{display:block;font-size:9.5px;color:#666}.box{flex:1;border-bottom:1px dotted #888;min-height:20px;font-size:11px}
.badge{display:inline-block;font-size:9px;font-weight:700;border-radius:3px;padding:0 5px;margin-inline-start:5px;vertical-align:middle}
.badge.req{background:#C62828;color:#fff}.badge.fac{background:#eee;color:#555}
table.grid{width:100%;border-collapse:collapse;font-size:11px}table.grid th,table.grid td{border:1px solid #999;padding:5px}table.grid th{background:#1B4332;color:#fff}
.check{font-size:11.5px;margin:8px 0;line-height:1.7}.sign{display:flex;gap:16px;margin-top:14px}.sign div{flex:1;border-top:1px solid #333;padding-top:4px;font-size:11px}
.small{font-size:10px;color:#555}.foot{margin-top:12px;border-top:1px solid #999;padding-top:4px;font-size:9.5px;color:#555;display:flex;justify-content:space-between}
.rtl{direction:rtl;text-align:right}
/* Zones d'impression : l'en-tête de tableau se répète, aucune ligne ni signature ne se coupe */
thead{display:table-header-group}tfoot{display:table-footer-group}
tr{page-break-inside:avoid}.sec h2{page-break-after:avoid}
.fld,.check,.sign,.warn,.cover{page-break-inside:avoid}
/* Pied de page : le numéro de page s'imprime via compteurs CSS */
.foot .pagenum::after{content:counter(page)}
@page{size:A4;margin:14mm;@bottom-right{content:"Page " counter(page) " / " counter(pages);font-size:9px;color:#666}}
@media print{.no-print{display:none}body{padding:0}}`;

/** Page de garde : titre, entité, site, version. Le badge de code famille est optionnel (omis sur les fiches grand public). */
export function coverHtml(opts: {
  code?: string;
  titleFr: string;
  titleAr: string;
  entityLine: string;
  siteLine: string;
  version: string;
  warnFr?: string;
}): string {
  const badge = (opts.code ?? "").trim() ? `<span class="code">${escH((opts.code ?? "").trim())}</span>` : "";
  return `<div class="cover">${badge}`
    + `<h1>${escH(opts.titleFr)} <span dir="rtl" lang="ar">${escH(opts.titleAr)}</span></h1>`
    + `<div class="sub">${escH(opts.entityLine)} · ${escH(opts.siteLine)} · ${escH(opts.version)} · Loi n° 09-08</div>`
    + (opts.warnFr ? `<div class="warn">${opts.warnFr}</div>` : "")
    + `</div>`;
}

/** Une ligne de champ avec zone de réponse, hint, exemple et badge. */
export function fieldHtml(f: PrintField): string {
  const meta = [
    f.hint ? `Format : ${escH(f.hint)}` : "",
    f.example ? `Ex. : ${escH(f.example)}` : "",
  ].filter(Boolean).join(" — ");
  const badge = f.required
    ? `<span class="badge req">Obligatoire</span>`
    : `<span class="badge fac">Facultatif</span>`;
  const value = (f.value ?? "").trim();
  const arLine = (f.ar ?? "").trim()
    ? `<span class="ar" dir="rtl" lang="ar">${escH((f.ar ?? "").trim())}</span>`
    : "";
  return `<div class="fld"><div class="lbl"><span class="fr">${escH(f.fr)}${badge}</span>`
    + arLine
    + (meta ? `<span class="meta">${meta}</span>` : "")
    + `</div><div class="box">${escH(value)}</div></div>`;
}

/** Section numérotée avec ses champs. */
export function sectionHtml(n: string, titleFr: string, titleAr: string, fields: PrintField[]): string {
  return `<div class="sec"><h2><span>${escH(n)} — ${escH(titleFr)}</span>`
    + `<span dir="rtl" lang="ar">${escH(titleAr)}</span></h2>`
    + fields.map(fieldHtml).join("") + `</div>`;
}

/** Bloc de signatures commun (salarié + visa RH). */
export function signaturesHtml(): string {
  return `<div class="sign"><div>Fait à …………………, le ……/……/…………<br>`
    + `Signature du salarié / توقيع الأجير<br>`
    + `<span class="small">Précédée de « Lu et approuvé » / مسبوقة بعبارة «قرئ وصودق عليه»</span></div>`
    + `<div>Visa RH (nom + code PIN) / تأشيرة الموارد البشرية<br><br>Signature et cachet / التوقيع والختم</div></div>`;
}

/** Pied de version sur chaque document. Le code famille est optionnel (omis sur les fiches grand public). */
export function footerHtml(code: string | undefined, version: string): string {
  const head = (code ?? "").trim() ? `${escH((code ?? "").trim())} · ${escH(version)}` : escH(version);
  return `<div class="foot"><span>${head} · Page <span class="pagenum"></span></span>`
    + `<span>Loi n° 09-08 — droits d’accès et de rectification auprès du service RH</span></div>`;
}

/* ------------------------------------------------------------------ PDF ------------------------------------------------------------------ */

/**
 * Titre de section PDF — gabarit officiel `\section*` : gras, vert profond,
 * aligné à GAUCHE, suivi d'un filet vert clair de 1,5 pt sur toute la largeur.
 */
export function pdfSectionTitle(doc: jsPDF, pal: ReturnType<typeof import("./pdf-kit").firmPalette>, cur: Cursor, title: string): void {
  ensure(cur, 16);
  doc.setFont(FONT, "bold").setFontSize(14).setTextColor(...pal.deep);
  doc.text(asciiSpaces(title), M, cur.y, { maxWidth: CW });
  cur.y += lineHeight(14, 1.1);
  doc.setDrawColor(...pal.olive).setLineWidth(0.5);
  doc.line(M, cur.y, M + CW, cur.y);
  cur.y += 4;
}

/** Ligne de champ PDF : libellé FR uniquement (WinAnsi, sans arabe ni translittération) et zone pointillée. */
export function pdfFieldLine(
  doc: jsPDF,
  pal: ReturnType<typeof import("./pdf-kit").firmPalette>,
  cur: Cursor,
  f: PrintField,
): void {
  ensure(cur, f.hint || f.example ? 12 : 8);
  const label = `${f.fr}${f.required ? " *" : ""}`;
  doc.setFont(FONT, "normal").setFontSize(FS.body).setTextColor(...pal.ink);
  doc.text(pdfText(label), M, cur.y);
  const w = doc.getTextWidth(pdfText(label));
  const x2 = Math.min(M + w + 2 + 60, M + CW);
  doc.setDrawColor(150, 150, 150).setLineWidth(0.2);
  doc.line(M + w + 2, cur.y + 0.8, x2, cur.y + 0.8);
  cur.y += lineHeight(FS.body, 1.25);
  if (f.hint || f.example) {
    ensure(cur, 6);
    doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
    const hint = [f.hint ? `Format : ${f.hint}` : "", f.example ? `Ex. : ${f.example}` : ""].filter(Boolean).join(" — ");
    doc.text(pdfText(hint), M + 4, cur.y);
    cur.y += lineHeight(FS.note, 1.25);
  }
  if (f.value && f.value.trim()) {
    ensure(cur, 6);
    doc.setFont(FONT, "bold").setFontSize(FS.body).setTextColor(...pal.ink);
    doc.text(pdfText(f.value.trim()), M + 4, cur.y);
    cur.y += lineHeight(FS.body, 1.25);
  }
}

/** Cartouche PDF rappelant où trouver l’arabe script (Excel + HTML). */
export function pdfArabicCartouche(
  doc: jsPDF,
  pal: ReturnType<typeof import("./pdf-kit").firmPalette>,
  cur: Cursor,
): void {
  ensure(cur, 12);
  doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
  for (const line of doc.splitTextToSize(pdfText(
    "Ce PDF est en français. La version arabe intégrale (script arabe) figure dans le classeur Excel et la fiche HTML imprimable (Imprimer / Enregistrer en PDF du navigateur).",
  ), CW) as string[]) {
    ensure(cur, 6);
    doc.text(line, M, cur.y);
    cur.y += lineHeight(FS.note, 1.25);
  }
  cur.y += 2;
}

/** Nom de fichier sûr (matricule + nom, sans accents ni espaces). */
export function safeFileToken(s: string): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "sans-nom";
}
