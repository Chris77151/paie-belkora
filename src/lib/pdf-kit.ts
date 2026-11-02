/**
 * Socle typographique commun à TOUS les documents PDF de l'application.
 *
 * Un document exporté engage la société : il part au salarié, à la CNSS, à la banque, à
 * l'expert-comptable. Deux documents de la même société doivent donc partager exactement la
 * même grille, le même en-tête, le même pied et la même pagination — c'est le rôle de ce
 * module, source unique de la mise en page (skill `pdf-mise-en-page-pro`).
 *
 * Ce module ne calcule RIEN du métier : ni montant, ni taux, ni libellé légal. Il ne fait que
 * placer sur la page ce que les moteurs (payslip.ts, rh-legal.ts, accounting-export.ts…) lui
 * donnent. Les couleurs proviennent TOUJOURS de `brand-color.ts` (spectre dérivé de la société) :
 * aucune couleur en dur ici, sinon la mise en page d'une société future serait fausse.
 */
import type { jsPDF } from "jspdf";
import type { UserOptions } from "jspdf-autotable";
import type { Firm } from "@/data/types";
import { asciiSpaces } from "./format";
import { firmDescriptor, firmLegalPairs } from "./firm-legal";
import { paletteForFirm, type PayslipPalette, type RGB } from "./brand-color";

/* ------------------------------------------------------------------ grille A4 ------------------------------------------------------------------ */

/** Largeur A4 (mm). */
export const W = 210;
/** Hauteur A4 (mm). */
export const H = 297;
/** Marge latérale (mm) — sous 15 mm, risque de rognage à l'impression. */
export const M = 22;
/** Largeur de composition (mm). */
export const CW = W - 2 * M;
/** Réserve de l'en-tête complet, page 1 (mm). */
export const HEAD = 50;
/** Réserve de l'en-tête courant, pages suivantes (mm). */
export const HEAD_RUN = 22;
/** Réserve du pied (mm) — aucun contenu ne descend sous `H - FOOT`. */
export const FOOT = 24;

/**
 * Police des documents : **empattements** (Times), et non une linéale.
 *
 * C'est le choix du gabarit de référence des documents officiels Belkora : sur un acte destiné
 * à un tiers (salarié, CNSS, banque, tribunal), l'empattement porte la convention du document
 * juridique. La linéale est réservée aux tableaux denses (bulletin, écritures) où la lisibilité
 * en petit corps prime. Times fait partie des polices standard jsPDF, donc aucun embarquement de
 * fonte : le PDF reste léger et s'ouvre partout.
 */
export const FONT = "times";
/** Police des documents tabulaires denses (bulletin de paie, écritures comptables). */
export const FONT_TABLE = "helvetica";

/** Conversion point → millimètre (jsPDF est en mm, les corps sont en points). */
export const PT2MM = 0.3528;

/**
 * Avance verticale réelle d'une ligne de corps `fs` (points) → mm.
 * Toute autre formule (fs * 0,5, fs / 2…) fait dériver la position par rapport au texte
 * réellement rendu par jsPDF : les blocs suivants se décalent et la signature chevauche le pied.
 */
export function lineHeight(fs: number, factor = 1.32): number {
  return fs * PT2MM * factor;
}

/** Échelle typographique fermée — six corps, pas davantage (au-delà, la hiérarchie se brouille). */
export const FS = {
  /** Raison sociale dans l'en-tête. */
  firm: 19,
  /** Titre du document (dans son cadre). */
  title: 15,
  /** Intertitre de section. */
  section: 11,
  /** Corps de texte. */
  body: 10.5,
  /** Annotation, méta, légende. */
  note: 8.5,
  /** En-tête courant, pied de page. */
  micro: 7.5,
} as const;

/** Gris neutre des filets de tableau (non lié à la marque). */
export const RULE: RGB = [210, 214, 204];

/**
 * Rouge d'alerte — signal, pas élément de charte : il ne suit donc PAS la couleur de la société.
 * Réservé aux anomalies bloquantes (déséquilibre débit/crédit, invariant rompu).
 */
export const ALERT: RGB = [200, 40, 60];

/* ------------------------------------------------------------------ logo ------------------------------------------------------------------ */

export interface LoadedLogo {
  data: string;
  fmt: string;
}

/**
 * Charge le logo de la société en data-URL utilisable par `doc.addImage`.
 * Retourne `null` en cas d'échec : un logo manquant ou illisible ne doit JAMAIS casser un export.
 */
export async function loadLogo(path?: string): Promise<LoadedLogo | null> {
  if (!path) return null;
  try {
    if (path.startsWith("data:")) {
      return { data: path, fmt: path.includes("jpeg") || path.includes("jpg") ? "JPEG" : "PNG" };
    }
    const res = await fetch(path);
    const blob = await res.blob();
    const data = await new Promise<string>((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result as string);
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
    return { data, fmt: blob.type.includes("jpeg") ? "JPEG" : "PNG" };
  } catch {
    return null;
  }
}

/** Logo de la société, avec repli sur le logo Miya par défaut. */
export function firmLogoPath(firm: Firm): string {
  return firm.logo_path || "/logo-miya.png";
}

/* ------------------------------------------------------------------ texte ------------------------------------------------------------------ */

/**
 * Assainissement du texte avant `doc.text()`. Deux niveaux, à ne pas confondre :
 *
 * - `asciiSpaces` (ré-exporté ici, source : `format.ts`) — normalise les seules espaces spéciales.
 *   Les polices standard jsPDF sont en WinAnsi, qui ignore l'espace fine insécable U+202F
 *   produite par `Intl.NumberFormat("fr-*")` → glyphe parasite (« 100 /000 »). C'est le niveau
 *   adapté aux documents en français courant : accents et points de suspension sont WinAnsi.
 * - `pdfText` (dans `format.ts`) — assainissement Latin-1 complet, qui remplace AUSSI Σ, →, ≥,
 *   les tirets cadratins et les points de suspension. Réservé aux textes techniques ; l'appliquer
 *   à un document RH transformerait les placeholders pointillés « …… » en « ...... ».
 */
export { asciiSpaces };

/** Échappement HTML — partagé par les rendus HTML imprimables. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/* ------------------------------------------------------------------ texte enrichi ------------------------------------------------------------------ */

/**
 * Fragment de texte homogène (une graisse, un style). Le corps d'un document officiel met en
 * évidence ses données clés — nom, dates, durée, montant — pour qu'un lecteur pressé les trouve
 * sans relire le paragraphe. C'est ce que fait le gabarit de référence.
 */
export interface TextRun {
  t: string;
  b?: boolean;
  i?: boolean;
}

/**
 * Un mot mesuré, prêt à être posé.
 *
 * Un mot peut mélanger plusieurs styles : dans « **OUTERGA**, titulaire… », la virgule suit
 * immédiatement le fragment gras. Traiter chaque fragment séparément insérerait une espace
 * parasite avant la ponctuation (« OUTERGA , titulaire »), faute lourde en typographie française.
 */
interface Word {
  segs: TextRun[];
  w: number;
}

/**
 * Découpe un texte balisé `**gras**` / `*italique*` en fragments.
 * Un astérisque isolé reste littéral : aucune donnée n'est perdue par le balisage.
 */
export function parseRuns(s: string): TextRun[] {
  const out: TextRun[] = [];
  const re = /\*\*(.+?)\*\*|\*(.+?)\*/gs;
  let last = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > last) out.push({ t: s.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ t: m[1], b: true });
    else out.push({ t: m[2], i: true });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ t: s.slice(last) });
  return out.filter((r) => r.t.length > 0);
}

/** Style jsPDF correspondant à un fragment. */
function runStyle(r: TextRun): string {
  if (r.b && r.i) return "bolditalic";
  if (r.b) return "bold";
  if (r.i) return "italic";
  return "normal";
}

/**
 * Découpe les fragments en lignes tenant dans `width`, chaque mot mesuré avec SA police.
 * `splitTextToSize` de jsPDF ne sait pas le faire : il suppose une graisse unique et couperait
 * trop tôt ou trop tard dès qu'un mot est en gras.
 */
export function layoutRuns(doc: jsPDF, runs: TextRun[], width: number, fs: number, font = FONT): Word[][] {
  doc.setFontSize(fs);

  // 1. Fragments découpés en morceaux, les espaces conservées comme séparateurs explicites :
  //    c'est ce qui permet de recoller « OUTERGA » et « , » en un seul mot.
  const pieces: { r: TextRun; space: boolean }[] = [];
  for (const r of runs) {
    for (const part of r.t.split(/(\s+)/)) {
      if (!part) continue;
      pieces.push({ r: { t: part, b: r.b, i: r.i }, space: /^\s+$/.test(part) });
    }
  }

  // 2. Regroupement en mots : tout ce qui n'est pas séparé par une espace reste soudé.
  const words: Word[] = [];
  let segs: TextRun[] = [];
  const flush = () => {
    if (!segs.length) return;
    let w = 0;
    for (const s of segs) {
      doc.setFont(font, runStyle(s));
      w += doc.getTextWidth(s.t);
    }
    words.push({ segs, w });
    segs = [];
  };
  for (const p of pieces) {
    if (p.space) flush();
    else segs.push(p.r);
  }
  flush();

  doc.setFont(font, "normal");
  const spaceW = doc.getTextWidth(" ");
  const lines: Word[][] = [];
  let line: Word[] = [];
  let used = 0;
  for (const w of words) {
    const need = line.length ? used + spaceW + w.w : w.w;
    if (line.length && need > width) {
      lines.push(line);
      line = [w];
      used = w.w;
    } else {
      line.push(w);
      used = need;
    }
  }
  if (line.length) lines.push(line);
  return lines;
}

/**
 * Pose une ligne de mots. `justify` répartit l'espace excédentaire entre les mots — jamais sur la
 * dernière ligne d'un paragraphe, qui doit rester au fer à gauche (sinon la ligne finale s'étire
 * en travers de la page, défaut classique de justification naïve).
 */
export function drawWordLine(
  doc: jsPDF,
  line: Word[],
  x: number,
  y: number,
  width: number,
  fs: number,
  justify: boolean,
  font = FONT,
): void {
  doc.setFontSize(fs).setFont(font, "normal");
  const spaceW = doc.getTextWidth(" ");
  const sum = line.reduce((a, w) => a + w.w, 0);
  const gaps = line.length - 1;
  const gap = justify && gaps > 0 ? (width - sum) / gaps : spaceW;
  let cx = x;
  for (const w of line) {
    // Les segments d'un même mot se suivent sans espace (ponctuation collée au fragment gras).
    for (const s of w.segs) {
      doc.setFont(font, runStyle(s));
      doc.text(s.t, cx, y);
      cx += doc.getTextWidth(s.t);
    }
    cx += gap;
  }
  doc.setFont(font, "normal");
}

/** Convertit le balisage `**gras**` / `*italique*` en HTML, après échappement. */
export function runsToHtml(s: string): string {
  return parseRuns(s)
    .map((r) => {
      const t = escapeHtml(r.t);
      if (r.b) return `<strong>${t}</strong>`;
      if (r.i) return `<em>${t}</em>`;
      return t;
    })
    .join("");
}

/** Placeholder pointillé visible : un champ absent se montre, ne s'invente pas et ne se vide pas. */
export const PH = "……………………";

/* ------------------------------------------------------------------ en-tête / pied ------------------------------------------------------------------ */

/** Palette de la société émettrice (vert Miya par défaut). */
export function firmPalette(firm: Firm): PayslipPalette {
  return paletteForFirm(firm.brand_color);
}

/* --- composition des lignes d'identité (séparateur « | », libellé sans deux-points) ---------- */

/** Séparateur des mentions d'identité, conforme au gabarit de référence. */
const SEP = "   |   ";

/** Identifiants légaux : `ICE … | IF … | RC … | TP … | CNSS …` (champs renseignés uniquement). */
export function firmIdentifiersLine(firm: Firm): string {
  const short: Record<string, string> = { Patente: "TP" };
  return asciiSpaces(
    firmLegalPairs(firm)
      .filter((p) => p.label !== "Tél" && p.label !== "E-mail")
      .map((p) => `${short[p.label] ?? p.label} ${p.value}`)
      .join(SEP),
  );
}

/** Coordonnées : `siège | Tél. … | e-mail` (champs renseignés uniquement). */
export function firmContactLine(firm: Firm): string {
  const contact = firmLegalPairs(firm).filter((p) => p.label === "Tél" || p.label === "E-mail");
  return asciiSpaces(
    [
      (firm.address ?? "").trim(),
      ...contact.map((p) => (p.label === "Tél" ? `Tél. ${p.value}` : p.value)),
    ]
      .filter(Boolean)
      .join(SEP),
  );
}

/**
 * En-tête complet (page 1) — strictement le gabarit officiel `mbd-style.sty`
 * v1.1 (`\enteteMBD`) : logo à gauche, bloc d'identité ALIGNÉ À DROITE
 * (raison sociale, forme juridique + capital, siège, RC | ICE | IF, CNSS),
 * puis filet vert de 1,5 pt sur toute la largeur.
 *
 * Retourne l'ordonnée à laquelle le corps peut commencer.
 */
export function drawFullHeader(doc: jsPDF, firm: Firm, logo: LoadedLogo | null, pal: PayslipPalette, m: number = M): number {
  const LOGO = 28; // côté du logo (mm) — carré, aligné sur la hauteur du bloc d'identité
  if (logo) {
    try {
      doc.addImage(logo.data, logo.fmt, m, 12, LOGO, LOGO);
    } catch {
      /* un logo illisible ne casse pas l'export */
    }
  }
  // Largeur réelle de la page (portrait 210, paysage 297) : le registre est en paysage, le reste
  // en portrait. Dériver du document évite un en-tête décalé à gauche sur une page paysage.
  const pw = doc.internal.pageSize.getWidth();
  const rx = pw - m; // gabarit officiel : identité alignée à droite (raggedleft)
  const inner = pw - 2 * m - (logo ? LOGO + 6 : 0);

  let y = 21;
  doc.setFont(FONT, "bold").setFontSize(FS.firm).setTextColor(...pal.deep);
  doc.text(asciiSpaces(firm.name.toUpperCase()), rx, y, { align: "right", maxWidth: inner });

  const sub = (s: string, size: number, color: RGB, dy: number) => {
    if (!s) return;
    y += dy;
    doc.setFont(FONT, "normal").setFontSize(size).setTextColor(...color);
    doc.text(s, rx, y, { align: "right", maxWidth: inner });
  };
  sub(asciiSpaces(firmDescriptor(firm)), FS.note, pal.muted, 5.6);
  const siege = (firm.address ?? "").trim();
  sub(siege ? asciiSpaces(`Siège : ${siege}`) : "", FS.note, pal.muted, 4.8);
  sub(firmIdentifiersLine(firm), FS.micro, pal.muted, 4.8);

  // Filet d'en-tête vert clair de 1,5 pt sur toute la largeur (gabarit officiel).
  doc.setDrawColor(...pal.olive).setLineWidth(0.5).line(m, HEAD - 8, pw - m, HEAD - 8);
  return HEAD;
}

/**
 * En-tête courant (pages suivantes) — gabarit officiel `fancyhdr` : à gauche la
 * raison sociale en gras + la forme juridique, à droite l'e-mail, filet fin.
 * Répéter le logo et le bloc légal à chaque page alourdit le document sans rien apporter.
 */
export function drawRunningHeader(doc: jsPDF, firm: Firm, pal: PayslipPalette, m: number = M): number {
  const pw = doc.internal.pageSize.getWidth();
  doc.setFont(FONT, "bold").setFontSize(FS.micro).setTextColor(...pal.deep);
  const form = (firm.legal_form ?? "").trim();
  doc.text(asciiSpaces(firm.name.toUpperCase()), m, 13);
  if (form) {
    const w = doc.getTextWidth(asciiSpaces(firm.name.toUpperCase()));
    doc.setFont(FONT, "normal").setTextColor(...pal.muted);
    doc.text(asciiSpaces(` — ${form}`), m + w + 1, 13);
  }
  const email = (firm.email ?? "").trim();
  if (email) {
    doc.setFont(FONT, "normal").setTextColor(...pal.muted);
    doc.text(asciiSpaces(email), pw - m, 13, { align: "right" });
  }
  doc.setDrawColor(...pal.olive).setLineWidth(0.4).line(m, 15.5, pw - m, 15.5);
  return HEAD_RUN;
}

/**
 * Interlettrage des titres — TOUJOURS 0 : le gabarit officiel (exemple
 * `exemple-mbd.tex`) compose ses titres en capitales SANS espacement
 * (`{\Large\bfseries\color{mbdvertfonce}{TITRE}}`). L'espacement d'hier
 * coupait les titres longs au bord droit ; il est supprimé, pas réduit.
 */
export const TITLE_CHAR_SPACE = 0;

/**
 * Découpe un titre SANS dépasser `maxWidth` (mot à mot, jamais de coupure).
 * Conservé comme garde-fou : `splitTextToSize` seul suffit désormais, mais
 * cette fonction verrouille par test qu'aucune ligne rendue ne déborde.
 */
export function wrapTitle(doc: jsPDF, title: string, size: number, maxWidth: number): string[] {
  doc.setFont(FONT, "bold").setFontSize(size);
  const words = asciiSpaces(title.toUpperCase()).split(/\s+/).filter(Boolean);
  const w = (s: string) => doc.getTextWidth(s) + TITLE_CHAR_SPACE * s.length;
  const lines: string[] = [];
  let cur = "";
  for (const wd of words) {
    const trial = cur ? `${cur} ${wd}` : wd;
    if (cur && w(trial) > maxWidth) {
      lines.push(cur);
      cur = wd;
    } else {
      cur = trial;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

/**
 * Titre du document — gabarit officiel : CENTRÉ, gras, vert profond, SANS
 * espacement ni filet d'accent, suivi d'une ligne de référence (sous-titre
 * small, gris) quand `sub` est fourni. Retourne l'ordonnée sous le titre.
 */
export function drawTitleText(
  doc: jsPDF,
  pal: PayslipPalette,
  title: string,
  y: number,
  size = 17,
  sub?: string,
  m: number = M,
): number {
  const pw = doc.internal.pageSize.getWidth();
  doc.setFont(FONT, "bold").setFontSize(size).setTextColor(...pal.deep);
  const lines = wrapTitle(doc, title, size, pw - 2 * m);
  const lh = lineHeight(size, 1.12);
  let yy = y + lh;
  for (const line of lines) {
    doc.text(line, pw / 2, yy, { align: "center" });
    yy += lh;
  }
  yy = yy - lh + lineHeight(size, 0.32);
  if (sub) {
    doc.setFont(FONT, "normal").setFontSize(FS.note).setTextColor(...pal.muted);
    for (const line of doc.splitTextToSize(asciiSpaces(sub), pw - 2 * m) as string[]) {
      yy += 1;
      doc.text(line, pw / 2, yy, { align: "center" });
      yy += lineHeight(FS.note, 1.25);
    }
  }
  return yy;
}

/**
 * Filet d'accent centré à la couleur de marque (vert médian) — SOULIGNE le titre / sous-titre à la
 * place d'un cadre, exactement comme le gabarit officiel Belkora. Retourne l'ordonnée sous le filet.
 */
export function drawAccentBar(
  doc: jsPDF,
  pal: PayslipPalette,
  y: number,
  width = 46,
  thick = 1.6,
): number {
  const pw = doc.internal.pageSize.getWidth();
  doc.setFillColor(...pal.olive);
  doc.rect((pw - width) / 2, y, width, thick, "F");
  return y + thick;
}

/**
 * Titre du document + ligne de référence (documents tabulaires : écritures,
 * registre, bordereau, livre de paie). Gabarit officiel : titre CENTRÉ, gras,
 * vert profond, SANS filet d'accent (l'exemple LaTeX n'en porte aucun) ; la
 * référence (code, version, période) suit en small gris centré quand `sub`
 * est fourni. Signature historique conservée (`sub` optionnel).
 */
export function drawTitleBox(
  doc: jsPDF,
  pal: PayslipPalette,
  title: string,
  y: number,
  sub?: string,
  m: number = M,
): number {
  return drawTitleText(doc, pal, title, y, 17, sub, m) + 4;
}

/**
 * Pied de page — strictement le gabarit officiel (`fancyfoot`) : filet vert
 * fin, à GAUCHE les identifiants (`RC … | ICE … | IF … | CNSS …`), à DROITE
 * `Page p / total` — sur TOUTES les pages, y compris la première (l'exemple
 * LaTeX pagine dès la page 1 : `Page 1/2`).
 */
export function drawFooter(doc: jsPDF, firm: Firm, pal: PayslipPalette, page: number, total: number, m: number = M): void {
  // Dimensions RÉELLES de la page : en paysage (registre), la hauteur est 210 mm et non 297 —
  // un pied placé à `H - …` (portrait) tombait SOUS la page et n'apparaissait pas.
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  const cw = pw - 2 * m;
  doc.setDrawColor(...pal.olive).setLineWidth(0.4).line(m, ph - 18, pw - m, ph - 18);
  doc.setFont(FONT, "normal").setFontSize(FS.micro).setTextColor(...pal.muted);
  const ids = firmIdentifiersLine(firm);
  if (ids) doc.text(ids, m, ph - 13, { maxWidth: cw - 28 });
  doc.text(`Page ${page} / ${total}`, pw - m, ph - 13, { align: "right" });
}

/**
 * Bloc signature officiel (`\signaturemiya` adapté) : nom en gras à droite,
 * fonction en italique gris en dessous, blanc de 1,2 cm, filet gris de 6 cm,
 * mention « Signature et cachet » en 7,5 pt. Bloc insécable.
 */
export function drawSignatureRight(
  doc: jsPDF,
  pal: PayslipPalette,
  cur: Cursor,
  name: string,
  role: string,
): void {
  ensureBlock(cur, 52);
  const pw = doc.internal.pageSize.getWidth();
  const x = pw - M;
  doc.setFont(FONT, "bold").setFontSize(FS.body).setTextColor(...pal.ink);
  doc.text(asciiSpaces(name), x, cur.y, { align: "right", maxWidth: CW });
  cur.y += lineHeight(FS.body, 1.1);
  if (role.trim()) {
    doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
    doc.text(asciiSpaces(role), x, cur.y, { align: "right", maxWidth: CW });
    cur.y += lineHeight(FS.note, 1.1);
  }
  cur.y += 12; // blanc de signature manuscrit (1,2 cm, gabarit officiel)
  doc.setDrawColor(...pal.muted).setLineWidth(0.5).line(x - 60, cur.y, x, cur.y);
  cur.y += 4;
  doc.setFont(FONT, "normal").setFontSize(FS.micro).setTextColor(...pal.muted);
  doc.text(asciiSpaces("Signature et cachet"), x, cur.y, { align: "right" });
  cur.y += lineHeight(FS.micro, 1.25);
}

/**
 * Modèle de page en 5 zones (jamais confondues) :
 *  1. EN-TÊTE — bandeau société (complet page 1, courant pages suivantes) ;
 *  2. HAUT DE PAGE — titre du document + lignes de contexte (entité, site, période, version) ;
 *  3. CORPS — sections et tableaux, toujours sous `ensure()` (jamais sous le pied) ;
 *  4. BAS DE PAGE — signatures et mentions, posées d'un seul tenant ;
 *  5. PIED DE PAGE — filet + identité + pagination, posés a posteriori sur toutes les pages.
 */

/**
 * Haut de page : titre + lignes de contexte (entité, site, période, version).
 * Centralise ce que chaque moteur recopiait à la main (titre + 3 lignes italiques).
 */
export function drawDocHead(
  doc: jsPDF,
  pal: PayslipPalette,
  cur: Cursor,
  title: string,
  meta: string[],
): void {
  const mm = cur.m ?? M;
  const cw = doc.internal.pageSize.getWidth() - 2 * mm;
  cur.y = drawTitleBox(doc, pal, title, cur.y, undefined, mm) + 4;
  doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
  for (const m of meta) {
    for (const line of doc.splitTextToSize(pdfTextLike(m), cw) as string[]) {
      ensure(cur, 6);
      doc.text(line, mm, cur.y);
      cur.y += lineHeight(FS.note, 1.25);
    }
  }
  cur.y += 2;
}

/** Assainissement WinAnsi minimal pour le haut de page (le plein `pdfText` vit dans `format.ts`). */
function pdfTextLike(s: string): string {
  return asciiSpaces(s);
}

/**
 * Ouvre une nouvelle page : en-tête courant dessiné + curseur repositionné.
 * Ne jamais faire `addPage()` à la main suivi d'un `y = HEAD_RUN` : la page
 * obtenue n'aurait ni en-tête courant ni garde-fou (zone « haut de page » vide).
 */
export function newPage(c: Cursor): void {
  c.doc.addPage();
  c.page += 1;
  c.y = drawRunningHeader(c.doc, c.firm, c.pal, c.m ?? M);
}

/**
 * Réserve un bloc de bas de page (signatures, mentions) d'un seul tenant :
 * une signature coupée par un saut de page décrédibilise le document.
 */
export function ensureBlock(c: Cursor, need: number): void {
  ensure(c, need);
}

/**
 * Ancre un bloc de bas de page EN BAS de la page courante (signatures).
 * Si le bloc tient dans l'espace restant avec une marge significative au-dessus,
 * le curseur est descendu pour que le bloc se termine juste au-dessus du pied.
 * Sinon (page déjà bien remplie), le curseur ne bouge pas — `ensureBlock`
 * prend ensuite le relais si le bloc mord sur le pied.
 */
export function anchorBottom(c: Cursor, est: number, margin = 24): void {
  const ph = c.doc.internal.pageSize.getHeight();
  const target = ph - FOOT - est;
  if (c.y + est < target - margin) c.y = target;
}

/**
 * Pose le pied sur TOUTES les pages, à la fin du rendu.
 * Le total n'est connu qu'à ce moment : un tableau peut avoir ajouté des pages en cours de route.
 */
export function paintFooters(doc: jsPDF, firm: Firm, pal: PayslipPalette, m: number = M): void {
  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    drawFooter(doc, firm, pal, p, total, m);
  }
}

/** Ligne d'identification compacte de la société (descripteur + identifiants), pour les en-têtes denses. */
export function firmHeadLine(firm: Firm): string {
  return asciiSpaces([firmDescriptor(firm), firmIdentifiersLine(firm)].filter(Boolean).join(SEP));
}

/* ------------------------------------------------------------------ pagination ------------------------------------------------------------------ */

/** Curseur de rendu : le document, la page courante et l'ordonnée d'écriture. */
export interface Cursor {
  doc: jsPDF;
  firm: Firm;
  pal: PayslipPalette;
  y: number;
  page: number;
  /**
   * Marge latérale (mm) de CE document — défaut `M` (22). Variante rapport :
   * 15 (1,5 cm). Tous les helpers la propagent ; les documents existants,
   * qui ne la renseignent pas, gardent exactement leur rendu.
   */
  m?: number;
}

/** Marge latérale effective du curseur (variante rapport : 15, sinon 22). */
export function cm(c: Cursor): number {
  return c.m ?? M;
}

/**
 * Garantit `need` mm disponibles avant le pied ; ajoute une page et son en-tête courant sinon.
 * Sans cet appel avant chaque bloc, un document long est SILENCIEUSEMENT tronqué.
 */
export function ensure(c: Cursor, need: number): void {
  // Hauteur réelle de la page (paysage 210 / portrait 297) : en paysage, se fier à H (297)
  // laisserait poser du contenu SOUS le bord de la page, silencieusement tronqué.
  const ph = c.doc.internal.pageSize.getHeight();
  if (c.y + need > ph - FOOT) {
    c.doc.addPage();
    c.page += 1;
    // Propager la marge du document (variante rapport : 15 mm) :
    // sans elle, l'en-tête courant des pages 2+ se dessinait aux marges 22 mm
    // sur un document à 1,5 cm — décalage visible d'une page à l'autre.
    c.y = drawRunningHeader(c.doc, c.firm, c.pal, c.m ?? M);
  }
}

/** Resynchronise le curseur après un `autoTable` (qui a pu ajouter des pages). */
export function afterTable(c: Cursor, gap = 3): void {
  c.y = (c.doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + gap;
  c.page = c.doc.getNumberOfPages();
}

/**
 * Style de tableau commun (jspdf-autotable) aux couleurs de la société.
 * `margin.top` = `HEAD_RUN` : une reprise de tableau en page suivante respecte l'en-tête courant.
 */
export function tableStyles(pal: PayslipPalette, m: number = M): Pick<UserOptions, "styles" | "headStyles" | "margin"> {
  return {
    styles: {
      font: "helvetica",
      fontSize: 8.2,
      cellPadding: 1.5,
      textColor: [...pal.ink],
      lineColor: [...RULE],
      lineWidth: 0.15,
      overflow: "linebreak",
    },
    headStyles: { fillColor: [...pal.deep], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 8.2 },
    margin: tableMargin(m),
  };
}

/**
 * Marges d'un tableau autoTable — SOURCE UNIQUE des réserves verticales.
 *
 * Le `bottom` est NON NÉGOCIABLE (`FOOT`) : sans lui, jspdf-autotable retombe
 * sur son défaut (~14 mm) et les dernières lignes de chaque page s'écrivent
 * DANS la zone du pied (peint a posteriori par `paintFooters`) — lignes à
 * cheval sur le filet et le « Page p / total » (défaut prouvé page 7/9 du
 * rapport mensuel). Aucun site d'appel ne doit poser son propre `margin`
 * littéral : passer par ici pour ne jamais reperdre la réserve.
 */
export function tableMargin(m: number = M, top: number = HEAD_RUN): { left: number; right: number; top: number; bottom: number } {
  return { left: m, right: m, top, bottom: FOOT };
}

/**
 * Style de tableau « rapport » : même spectre mono-teinte que la société, mais
 * en Times (cohérence avec le corps 12 du rapport), corps 10, zébrage léger
 * sur fond teinté, montants à droite. Anti-débordement : retour à la ligne
 * systématique + largeurs de colonnes fixées par l'appelant (`columnStyles`)
 * + réserve de pied via `tableMargin` (voir ci-dessus).
 */
export function reportTableStyles(pal: PayslipPalette, m: number = M): Pick<UserOptions, "styles" | "headStyles" | "alternateRowStyles" | "margin"> {
  return {
    styles: {
      font: "times",
      fontSize: 10,
      cellPadding: 1.8,
      textColor: [...pal.ink],
      lineColor: [...RULE],
      lineWidth: 0.15,
      overflow: "linebreak",
    },
    headStyles: { fillColor: [...pal.deep], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 10 },
    alternateRowStyles: { fillColor: [...pal.tint] },
    margin: tableMargin(m),
  };
}
