/**
 * Exports du RAPPORT CONSOLIDÉ GROUPE (PDF + Excel).
 *
 * Ce module ne CALCULE rien : il met en page le `ConsolidatedReport` arrêté par
 * `buildConsolidatedReport` (montants figés des bulletins + versements tracés).
 * Socle `pdf-kit` (paysage, en-tête « Groupe », palette Miya par défaut) et
 * classeur Excel NOTICE/Synthese/NonDeclares — mêmes conventions que le
 * bordereau CNSS et le rapport mensuel non déclarés.
 */
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import type { Firm } from "@/data/types";
import { asciiSpaces, num, periodLabel, pdfText } from "./format";
import {
  FONT,
  FS,
  M,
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
  ANNEXE_HEADERS, preuveToRow, preuvesPourMois, totauxAnnexeMois,
  type PreuveFiche,
} from "./report-annexes";
import {
  consolidatedFileName,
  type ConsolidatedReport,
} from "./consolidated-report";

/** Entité d'en-tête neutre du rapport groupe (palette et logo Miya par défaut). */
const GROUP_FIRM = { id: "groupe", name: "Groupe Belkora", regime: "SMIG" } as Firm;

const HEAD_DECLARED = [
  "Société", "Période", "Effectif", "Brut", "Exonérations",
  "SBI", "CNSS sal.", "AMO sal.", "IR", "Net à payer", "Coût empl.",
];

const HEAD_ND = ["Société", "Effectif", "Versements", "Brut versé", "Avances", "Net versé"];

/** Construit le classeur Excel (NOTICE + Synthese + NonDeclares). Testable hors navigateur. */
export function buildConsolidatedWorkbook(rep: ConsolidatedReport): XLSX.WorkBook {
  const mm = `${rep.year}-${String(rep.month).padStart(2, "0")}`;
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["RAPPORT CONSOLIDÉ DE PAIE — GROUPE (toutes sociétés)"],
      [`Période : ${mm} — non déclaré : ${rep.fortnightLabel}`],
      ["Bloc 1 (paie déclarée) : bulletins RÉELLEMENT figés uniquement ; société non validée = exclue, jamais extrapolée."],
      ["Bloc 2 (versements non déclarés) : suivi INTERNE — SANS valeur CNSS / DAMANCOM / fiscale."],
      ["Les deux blocs ne sont JAMAIS additionnés entre eux."],
      ["Feuille Annexes : fiches SOURCES du mois (référence, entité, période exacte, lignes, totaux, fichier, photos vérifiées) — septembre : 6 fiches (5 comptées + consolidation Pépinière Q2 ignorée, 50 doublons) ; octobre : pointage DÛ 108 + décharge REMIS 69 (le REMIS fait foi, jamais additionnés)."],
      [`Édité le ${rep.issuedOn} — ${rep.version}`],
    ]),
    "NOTICE",
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      ...rep.declared.rows.map((r) => ({
        Societe: r.firmName,
        Regime: r.regime,
        Statut: r.periodStatus ?? "aucune période",
        Incluse: r.included ? "oui" : `non — ${r.exclusionReason ?? ""}`,
        Effectif: r.effectif,
        Brut: r.brut,
        Exonerations: r.exonerations,
        SBI: r.sbi,
        CNSS_Salariale: r.cnssSalarie,
        AMO_Salariale: r.amoSalarie,
        IR: r.ir,
        NetAPayer: r.netAPayer,
        Avances: r.avances,
        NetFinal: r.netFinal,
        CNSS_Patronale: r.cnssPatronal,
        AMO_Patronale: r.amoPatronal,
        AF: r.af,
        TFP: r.tfp,
        CoutEmployeur: r.coutEmployeur,
      })),
      {
        Societe: `TOTAL GROUPE (${rep.declared.total.firms} société(s) incluse(s))`,
        Regime: "", Statut: "", Incluse: "", Effectif: rep.declared.total.effectif,
        Brut: rep.declared.total.brut, Exonerations: rep.declared.total.exonerations,
        SBI: rep.declared.total.sbi, CNSS_Salariale: rep.declared.total.cnssSalarie,
        AMO_Salariale: rep.declared.total.amoSalarie, IR: rep.declared.total.ir,
        NetAPayer: rep.declared.total.netAPayer, Avances: rep.declared.total.avances,
        NetFinal: rep.declared.total.netFinal, CNSS_Patronale: rep.declared.total.cnssPatronal,
        AMO_Patronale: rep.declared.total.amoPatronal, AF: rep.declared.total.af,
        TFP: rep.declared.total.tfp, CoutEmployeur: rep.declared.total.coutEmployeur,
      },
    ]),
    "Synthese",
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      ...rep.nonDeclares.rows.map((r) => ({
        Societe: r.firmName,
        EffectifPaye: r.effectif,
        Versements: r.versements,
        BrutVerse: r.brut,
        Avances: r.avances,
        NetVerse: r.net,
      })),
      {
        Societe: "TOTAL INTERNE (hors paie déclarée)",
        EffectifPaye: rep.nonDeclares.total.effectif,
        Versements: rep.nonDeclares.total.versements,
        BrutVerse: rep.nonDeclares.total.brut,
        Avances: rep.nonDeclares.total.avances,
        NetVerse: rep.nonDeclares.total.net,
      },
    ]),
    "NonDeclares",
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(rep.sorties.rows.map((x) => ({
      Societe: x.firmName,
      Salarie: x.salarie,
      Matricule: x.matricule,
      DateSortie: x.dateSortie,
      Motif: x.motif,
      Statut: x.declare ? `Déclaré${x.cnss ? ` (CNSS ${x.cnss})` : ""} — STC à calculer` : "Non déclaré — solde intégral",
      Percu: x.percu,
    }))),
    "Sorties",
  );
  // Annexe preuves du MOIS (montants NOMBRES, périodes exactes reprises
  // telles quelles) : septembre = 6 fiches (5 comptées), octobre = pointage
  // DÛ + décharge REMIS (total corrigé 108, jamais 108+69).
  const preuvesMois = preuvesPourMois(rep.year, rep.month);
  const totMois = totauxAnnexeMois(rep.year, rep.month);
  const labelMois = rep.year === 2026 && rep.month === 10
    ? "TOTAL OCTOBRE CORRIGÉ (108 versements : 69 REMIS + 39 soldés)"
    : rep.year === 2026 && rep.month === 9
      ? "TOTAL SEPTEMBRE (5 fiches comptées)"
      : `TOTAL ${mm} (fiches du mois)`;
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ANNEXE_HEADERS,
      ...preuvesMois.map((p: PreuveFiche) => preuveToRow(p)),
      [
        labelMois, "", "", "", "", "", totMois.versements,
        "", "", totMois.brut, totMois.avances, totMois.net, "", "", "",
      ],
    ]),
    "Annexes",
  );
  return wb;
}

/** Exporte le classeur Excel (téléchargement navigateur). */
export function exportConsolidatedXlsx(rep: ConsolidatedReport): void {
  XLSX.writeFile(
    buildConsolidatedWorkbook(rep),
    consolidatedFileName(rep.year, rep.month, rep.fortnight, "xlsx"),
  );
}

/** Construit le PDF consolidé (sans le sauvegarder) — testable hors navigateur. */
export async function buildConsolidatedPdf(rep: ConsolidatedReport): Promise<jsPDF> {
  const pal = firmPalette(GROUP_FIRM);
  // Paysage : onze colonnes de synthèse ne tiennent pas lisiblement en portrait.
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  doc.setProperties({
    title: `${DOC_TITLES.consolide} — ${periodLabel(rep.year, rep.month)}${rep.fortnight === "mois" ? "" : ` — ${rep.fortnight}`}`,
  });
  const logo = await loadLogo(firmLogoPath(GROUP_FIRM));
  const cur: Cursor = { doc, firm: GROUP_FIRM, pal, y: drawFullHeader(doc, GROUP_FIRM, logo, pal), page: 1 };

  cur.y = drawTitleBox(doc, pal, DOC_TITLES.consolide, cur.y) + 4;

  doc.setFont(FONT, "normal").setFontSize(FS.note).setTextColor(...pal.ink);
  for (const line of doc.splitTextToSize(
    pdfText(
      `Période ${periodLabel(rep.year, rep.month)} — non déclaré : ${rep.fortnightLabel} — édité le ${rep.issuedOn}. ` +
        rep.coverageLine,
    ),
    doc.internal.pageSize.getWidth() - 2 * M,
  ) as string[]) {
    ensure(cur, lineHeight(FS.note, 1.3));
    doc.text(line, M, cur.y);
    cur.y += lineHeight(FS.note, 1.3);
  }
  cur.y += 2;

  // Bloc 1 — paie déclarée (mois entier, même en périmètre Q1/Q2 : les bulletins sont mensuels).
  doc.setFont(FONT, "bold").setFontSize(FS.section).setTextColor(...pal.deep);
  doc.text(asciiSpaces("1 — Paie déclarée (bulletins figés, mois entier)"), M, cur.y);
  cur.y += lineHeight(FS.section, 1.2);
  autoTable(doc, {
    startY: cur.y,
    head: [HEAD_DECLARED],
    body: [
      ...rep.declared.rows.map((r) => [
        r.firmName,
        r.included ? (r.periodStatus ?? "") : `exclue — ${r.exclusionReason ?? ""}`,
        String(r.effectif),
        num(r.brut), num(r.exonerations), num(r.sbi),
        num(r.cnssSalarie), num(r.amoSalarie), num(r.ir),
        num(r.netAPayer), num(r.coutEmployeur),
      ]),
      [
        `TOTAL (${rep.declared.total.firms} incluse(s))`, "", String(rep.declared.total.effectif),
        num(rep.declared.total.brut), num(rep.declared.total.exonerations), num(rep.declared.total.sbi),
        num(rep.declared.total.cnssSalarie), num(rep.declared.total.amoSalarie), num(rep.declared.total.ir),
        num(rep.declared.total.netAPayer), num(rep.declared.total.coutEmployeur),
      ],
    ],
    ...tableStyles(pal),
    styles: { ...tableStyles(pal).styles, fontSize: 7.5 },
    margin: tableMargin(M, 24),
  });
  afterTable(cur, 4);

  // Bloc 2 — versements non déclarés (périmètre mois ou quinzaine).
  ensure(cur, 14);
  doc.setFont(FONT, "bold").setFontSize(FS.section).setTextColor(...pal.deep);
  doc.text(asciiSpaces("2 — Versements non déclarés (suivi interne, sans valeur CNSS/DAMANCOM/fiscale)"), M, cur.y);
  cur.y += lineHeight(FS.section, 1.2);
  autoTable(doc, {
    startY: cur.y,
    head: [HEAD_ND],
    body: [
      ...rep.nonDeclares.rows.map((r) => [
        r.firmName, String(r.effectif), String(r.versements),
        num(r.brut), num(r.avances), num(r.net),
      ]),
      [
        "TOTAL INTERNE", String(rep.nonDeclares.total.effectif), String(rep.nonDeclares.total.versements),
        num(rep.nonDeclares.total.brut), num(rep.nonDeclares.total.avances), num(rep.nonDeclares.total.net),
      ],
    ],
    ...tableStyles(pal),
    styles: { ...tableStyles(pal).styles, fontSize: 8 },
    margin: tableMargin(M, 24),
  });
  afterTable(cur, 4);

  // Bloc 3 — sortis du mois, toutes sociétés (automatique : exit_date du mois).
  ensure(cur, 14);
  doc.setFont(FONT, "bold").setFontSize(FS.section).setTextColor(...pal.deep);
  doc.text(asciiSpaces(`3 — Sortis du mois (${rep.sorties.total.effectif} salarié(s))`), M, cur.y);
  cur.y += lineHeight(FS.section, 1.2);
  if (!rep.sorties.rows.length) {
    doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
    doc.text(pdfText("Aucune sortie sur le mois."), M, cur.y);
    cur.y += lineHeight(FS.note, 1.3) + 2;
  } else {
    autoTable(doc, {
      startY: cur.y,
      head: [["Société", "Salarié", "Matricule", "Sortie le", "Motif", "Statut", "Perçu (DH)"]],
      body: [
        ...rep.sorties.rows.map((x) => [
          x.firmName, pdfText(x.salarie), x.matricule, x.dateSortie, pdfText(x.motif),
          x.declare ? pdfText(`Déclaré${x.cnss ? ` (CNSS ${x.cnss})` : ""} — STC à calculer`) : "Non déclaré — solde intégral",
          num(x.percu),
        ]),
        [
          `TOTAL (${rep.sorties.total.effectif} sorti(s))`, "", "", "", "", "",
          num(rep.sorties.total.percu),
        ],
      ],
      ...tableStyles(pal),
      styles: { ...tableStyles(pal).styles, fontSize: 8 },
      margin: tableMargin(M, 24),
    });
    afterTable(cur, 4);
  }

  if (rep.periodesExactes) {
    doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
    for (const line of doc.splitTextToSize(
      pdfText(`Périodes exactes des fiches sources : ${rep.periodesExactes}.`),
      doc.internal.pageSize.getWidth() - 2 * M,
    ) as string[]) {
      ensure(cur, lineHeight(FS.note, 1.3));
      doc.text(line, M, cur.y);
      cur.y += lineHeight(FS.note, 1.3);
    }
  }

  // Bloc 4 — annexe preuves du MOIS, sans ambiguïté : septembre = Pépinière
  // Q2 à 0 (50 doublons ignorés, skill emargement-realite) ; octobre =
  // pointage DÛ + décharge REMIS (le REMIS fait foi, jamais additionnés).
  // Fichiers et photos : feuille Annexes.
  ensure(cur, 14);
  doc.setFont(FONT, "bold").setFontSize(FS.section).setTextColor(...pal.deep);
  const titreAnnexe = rep.year === 2026 && rep.month === 10
    ? "4 — Annexe preuves (fiches sources, octobre 2026)"
    : rep.year === 2026 && rep.month === 9
      ? "4 — Annexe preuves (fiches sources, septembre 2026)"
      : `4 — Annexe preuves (fiches sources, ${String(rep.month).padStart(2, "0")}/${rep.year})`;
  doc.text(asciiSpaces(titreAnnexe), M, cur.y);
  cur.y += lineHeight(FS.section, 1.2);
  const preuvesPdf = preuvesPourMois(rep.year, rep.month);
  const totPdf = totauxAnnexeMois(rep.year, rep.month);
  const labelTotPdf = rep.year === 2026 && rep.month === 10
    ? "TOTAL OCTOBRE CORRIGÉ (108)"
    : rep.year === 2026 && rep.month === 9
      ? "TOTAL SEPTEMBRE (5 comptées)"
      : `TOTAL (${totPdf.versements})`;
  const entiteCourte = (e: PreuveFiche["entite"]): string =>
    e === "MIYA BELKORA DESIGN SARL AU" ? "MIYA" : e === "BELKORA CHAKIR" ? "CHAKIR" : "Pépinière";
  autoTable(doc, {
    startY: cur.y,
    head: [["Fiche", "Entité", "Période exacte", "Lignes payées", "Net (DH)", "Statut"]],
    body: [
      ...preuvesPdf.map((p) => [
        p.ref, entiteCourte(p.entite), p.periodeExacte, String(p.lignesPayees),
        num(p.net), p.statut === "comptee" ? "Comptée" : "Consolidation (0)",
      ]),
      [
        labelTotPdf, "", "", String(totPdf.versements),
        num(totPdf.net), "",
      ],
    ],
    ...tableStyles(pal),
    styles: { ...tableStyles(pal).styles, fontSize: 8 },
    margin: tableMargin(M, 24),
  });
  afterTable(cur, 4);
  doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
  const noteAnnexe = rep.year === 2026 && rep.month === 10
    ? "Pointage DÛ (108) + décharge REMIS (69, fait foi : victor 225→1010, Aziz 2625→2820) — jamais additionnés. Fichiers et photos : voir feuille Annexes."
    : "Fichiers sources et photos de pages signées vérifiées : voir feuille Annexes du classeur Excel.";
  for (const line of doc.splitTextToSize(
    pdfText(noteAnnexe),
    doc.internal.pageSize.getWidth() - 2 * M,
  ) as string[]) {
    ensure(cur, lineHeight(FS.note, 1.3));
    doc.text(line, M, cur.y);
    cur.y += lineHeight(FS.note, 1.3);
  }

  paintFooters(doc, GROUP_FIRM, pal);
  return doc;
}

/** Exporte le PDF consolidé (téléchargement navigateur). */
export async function exportConsolidatedPdf(rep: ConsolidatedReport): Promise<void> {
  const doc = await buildConsolidatedPdf(rep);
  doc.save(consolidatedFileName(rep.year, rep.month, rep.fortnight, "pdf"));
}
