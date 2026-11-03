/**
 * Rapport mensuel complet de la paie NON DÉCLARÉE — moteur PUR + exports.
 *
 * Un seul point de vérité : `buildMonthlyReport()` assemble TOUT depuis l'état
 * (versements saisis, journal de caisse, pièces scannées, sorties) et les deux
 * rendus (Excel multi-onglets + PDF signable) ne font que le mettre en forme.
 * Rien n'est recalculé ailleurs, rien n'est inventé :
 *  - chaque montant est tracé à sa source (fiche d'émargement, import, saisie) ;
 *  - chaque inconnu reste `[À COMPLÉTER]` et exclut le solde qu'il fausserait ;
 *  - les versements agrégés (détail en attente) ne sont JAMAIS re-saisis par salarié.
 * Mention légale portée sur chaque support : suivi interne, SANS valeur
 * CNSS / DAMANCOM / fiscale (un rapport sans elle deviendrait opposable).
 */
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import type { AppState, Employee, Firm } from "@/data/types";
import { pdfText } from "./format";
import {
  FONT,
  HEAD_RUN,
  afterTable,
  drawFullHeader,
  drawTitleBox,
  ensure,
  firmLogoPath,
  lineHeight,
  loadLogo,
  paintFooters,
  reportTableStyles,
  tableMargin,
  type Cursor,
} from "./pdf-kit";
import { DEFAULT_PALETTE } from "./brand-color";
import { isNonDeclare, paymentsOfFirmPeriod, paymentsOfNonDeclares, totalsOf } from "./non-declares";
import { NON_DECLARE_MENTION } from "./non-declares-export";
import { bilanCaisse, ecartsOctobre2026, groupEcarts, ECART_CATEGORIES, type Ecart } from "./caisse-bilan";
import { ecartsDecharge0417 } from "./import-decharge-04-17-oct";
import { misesADispositionTotal, payrollAttachmentsOf } from "./payroll-attachments";
import { preuvesAnnexe, type PreuveAnnexe } from "./report-preuves";

export const REPORT_VERSION = "ND-RAPPORT-v2026.01";

/** Origine lisible d'un versement (traçabilité anti-hallucination). */
export function versementSource(createdBy: string | undefined): string {
  const v = (createdBy ?? "").trim();
  if (!v) return "saisie manuelle";
  if (v.startsWith("import-caisse-")) return "dossier de caisse octobre 2026";
  if (v.startsWith("import-fiche-")) return `fiche ${v.slice("import-fiche-".length)}`;
  if (v.startsWith("import-pointage")) return "import pointage";
  return v;
}

export interface ReportVersement {
  salarie: string;
  matricule: string;
  cin: string;
  jours: number;
  brut: number;
  avance: number;
  net: number;
  mode: string;
  quinzaine: string;
  periodeFiche: string;
  source: string;
  note: string;
  /** Salarié introuvable (versement orphelin) : affiché tel quel, jamais rattaché au hasard. */
  orphelin: boolean;
  /** Solde intégral versé pour licenciement (mention explicite, pas un STC). */
  soldeLicenciement: boolean;
}

export interface ReportMouvement {
  date: string;
  sens: string;
  nature: string;
  montant: number | null;
  acteur: string;
  mode: string;
  site: string;
  note: string;
}

export interface ReportSortie {
  salarie: string;
  matricule: string;
  dateSortie: string;
  motif: string;
  declare: boolean;
  cnss: string;
  /** Net déjà versé (non-déclarés) sur la période — 0 si aucun versement rattaché. */
  percu: number;
}

export interface MonthlyReport {
  firmId: string;
  firmName: string;
  year: number;
  month: number;
  generatedAt: string;
  synthese: {
    effectifND: number;
    versementsCount: number;
    brut: number;
    avances: number;
    netDetaille: number;
    misesScannees: number;
    misesConstatees: number;
    misesTotal: number;
    verseAgreges: number;
    verseAgregesCount: number;
    verseTotal: number;
    reliquat: number;
    equilibre: boolean;
    aMatiere: boolean;
  };
  versements: ReportVersement[];
  mouvements: ReportMouvement[];
  ecarts: Ecart[];
  sorties: ReportSortie[];
  alertes: string[];
  /** Annexe preuves : fiches TELLES QUELLES (registre + scans archivés). */
  preuves: PreuveAnnexe[];
}

/** Salariés sortis d'une entité sur un mois (exit_date du mois) — PUR, testable.
 * Source unique des sorties du rapport mensuel ET du consolidé groupe : une
 * sortie n'existe que par `exit_date` + `exit_reason` posés (jamais devinés).
 * Chaque sorti porte son identité, sa date, son motif, son statut (déclaré :
 * STC à calculer ; non déclaré : solde intégral) et son perçu du mois. */
export function buildSorties(s: AppState, firmId: string, year: number, month: number): ReportSortie[] {
  const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
  const prefix = `${year}-${String(month).padStart(2, "0")}`;
  const pays = paymentsOfNonDeclares(s, firmId, year, month);
  return (s.employees ?? [])
    .filter((e) => e.firm_id === firmId && (e.exit_date ?? "").startsWith(prefix))
    .map((e) => ({
      salarie: `${e.first_name} ${e.last_name}`.trim(),
      matricule: e.matricule ?? "",
      dateSortie: e.exit_date as string,
      motif: e.exit_reason ?? "—",
      declare: !isNonDeclare(e),
      cnss: e.cnss_number ?? "",
      percu: r2(pays.filter((p) => p.employee_id === e.id).reduce((t, p) => t + p.net_verse, 0)),
    }));
}

/** Construit le rapport mensuel complet d'une entité — PUR, testable. */
export function buildMonthlyReport(s: AppState, firmId: string, year: number, month: number): MonthlyReport {
  const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
  const firm = (s.firms ?? []).find((f) => f.id === firmId);
  const byId = new Map((s.employees ?? []).filter((e) => e.firm_id === firmId).map((e) => [e.id, e]));
  const pays = paymentsOfNonDeclares(s, firmId, year, month);
  const tot = totalsOf(pays);

  const ndEmps = (s.employees ?? []).filter((e) => e.firm_id === firmId && isNonDeclare(e));
  // Versements du mois hors périmètre (salarié supprimé ou immatriculé depuis) :
  // exclus du processus comme dans le volet, MAIS signalés ici avec leur total —
  // rien n'est masqué, rien n'est réaffecté.
  const tous = paymentsOfFirmPeriod(s, firmId, year, month);
  const dedans = new Set(pays.map((p) => p.id));
  const horsPerimetre = tous.filter((p) => !dedans.has(p.id));
  const horsPerimetreNet = horsPerimetre.reduce((t, p) => t + p.net_verse, 0);

  const versements: ReportVersement[] = pays.map((p) => {
    const emp = byId.get(p.employee_id);
    return {
      salarie: emp ? `${emp.first_name} ${emp.last_name}`.trim() : `SALARIÉ INTROUVABLE (${p.employee_id})`,
      matricule: emp?.matricule ?? "",
      cin: emp?.cin ?? "",
      jours: p.jours,
      brut: p.brut_verse,
      avance: p.avance_deduite ?? 0,
      net: p.net_verse,
      mode: p.mode,
      quinzaine: p.quinzaine ?? "",
      periodeFiche: p.periode ?? "",
      source: versementSource(p.created_by),
      note: p.note ?? "",
      orphelin: !emp,
      soldeLicenciement: /solde intégral/i.test(p.note ?? ""),
    };
  });

  const pieces = payrollAttachmentsOf(s.payrollAttachments, firmId, year, month)
    .filter((a) => a.kind === "mise_a_disposition");
  const misesScannees = misesADispositionTotal(
    (s.payrollAttachments ?? []).filter((a) => a.kind === "mise_a_disposition"),
    firmId, year, month,
  );
  const bilan = bilanCaisse({
    firmId, year, month, misesScannees,
    mouvements: (s.cashMovements ?? []).filter((m) => m.firm_id === firmId && m.year === year && m.month === month),
    versements: pays,
  });

  const mouvements: ReportMouvement[] = (s.cashMovements ?? [])
    .filter((m) => m.firm_id === firmId && m.year === year && m.month === month)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .map((m) => ({
      date: m.date,
      sens: m.sens === "in" ? "Entrée" : "Sortie",
      nature: m.kind,
      montant: m.montant ?? null,
      acteur: m.acteur ?? "[À COMPLÉTER]",
      mode: m.mode ?? "",
      site: m.site ?? "",
      note: m.note ?? "",
    }));

  const sorties = buildSorties(s, firmId, year, month);

  const alertes: string[] = [];
  if (versements.some((v) => v.orphelin)) {
    alertes.push("Des versements n'ont plus de salarié rattaché (fiche supprimée ?) : ils sont listés tels quels, montants inclus, jamais réaffectés.");
  }
  if (horsPerimetre.length) {
    alertes.push(`${horsPerimetre.length} versement(s) du mois hors périmètre (salarié supprimé ou immatriculé CNSS depuis), total ${horsPerimetreNet.toFixed(2).replace(".", ",")} DH : exclus du processus comme dans le volet, historique conservé — à vérifier manuellement.`);
  }
  const sansSource = versements.filter((v) => !v.periodeFiche && !v.quinzaine);
  if (sansSource.length) {
    alertes.push(`${sansSource.length} versement(s) sans quinzaine ni période de fiche : visibles uniquement sous « Mois entier » (aucune période inventée).`);
  }
  const inconnus = mouvements.filter((m) => m.montant == null);
  if (inconnus.length) {
    alertes.push(`${inconnus.length} mouvement(s) de caisse sans montant ([À COMPLÉTER]) : exclus des totaux, solde global non arrêté.`);
  }
  const sansPreuve = (s.cashMovements ?? []).filter(
    (m) => m.firm_id === firmId && m.year === year && m.month === month && m.kind === "versement_agrege",
  );
  if (sansPreuve.length) {
    alertes.push(`${sansPreuve.length} versement(s) agrégé(s) déclaré(s) par le payeur : détail par salarié en attente (fiche d'émargement à importer).`);
  }
  const licencies = sorties.filter((x) => x.motif === "licenciement");
  if (licencies.length) {
    alertes.push(`${licencies.length} licenciement(s) sur la période : solde intégral versé en espèces ; aucun STC social/fiscal pour les non-déclarés (voir Sorties).`);
  }

  // Écarts : rapprochement calculé + dossier documenté (octobre 2026, toutes entités — affiché tel quel).
  const ecarts: Ecart[] = [];
  if (bilan.aMatiere && !bilan.equilibre) {
    ecarts.push({
      label: `Reliquat comptable du mois : ${bilan.reliquat} DH (mises - versé)`,
      montant: bilan.reliquat,
      ton: "warning",
      detail: bilan.reliquat > 0
        ? "Fonds non distribués."
        : "Plus versé que mis à disposition.",
      categorie: "a_traiter",
      action: bilan.reliquat > 0
        ? "Justifier avant clôture : conservés ? restitués ?"
        : "Top-up de caisse à tracer : qui a complété, quand, combien ?",
    });
  }
  if (year === 2026 && month === 10) ecarts.push(...ecartsOctobre2026(), ...ecartsDecharge0417());

  return {
    firmId,
    firmName: firm?.name ?? firmId,
    year,
    month,
    generatedAt: new Date().toISOString(),
    synthese: {
      effectifND: ndEmps.length,
      versementsCount: tot.count,
      brut: tot.brut,
      avances: tot.avances,
      netDetaille: tot.net,
      misesScannees: bilan.misesScannees,
      misesConstatees: bilan.misesConstatees,
      misesTotal: bilan.mises,
      verseAgreges: bilan.verseAgreges,
      verseAgregesCount: bilan.verseAgregesCount,
      verseTotal: bilan.verseTotal,
      reliquat: bilan.reliquat,
      equilibre: bilan.equilibre,
      aMatiere: bilan.aMatiere,
    },
    versements,
    mouvements,
    ecarts,
    sorties,
    alertes,
    preuves: preuvesAnnexe(s.payrollAttachments, firmId, year, month),
  };
}

function reportFileBase(firmName: string, year: number, month: number): string {
  const safe = firmName.replace(/[^A-Za-z0-9]+/g, "_").slice(0, 24) || "Societe";
  return `Rapport_ND_${safe}_${year}-${String(month).padStart(2, "0")}`;
}

const NOTICE_ROWS: string[][] = [
  ["RAPPORT MENSUEL — PAIE NON DÉCLARÉE (suivi interne)"],
  ["Chaque chiffre est tracé à sa source (fiche d'émargement, import, saisie manuelle)."],
  ["Montant inconnu = [À COMPLÉTER] (jamais 0, jamais deviné) ; versements agrégés jamais re-saisis par salarié."],
  ["Feuille Preuves + annexe PDF : fiches sources TELLES QUELLES (référence, période exacte, fichier, SHA-256)."],
  ["DOCUMENT INTERNE DE SUIVI — SANS VALEUR CNSS / DAMANCOM / FISCALE — À RÉGULARISER."],
];

/** Classeur Excel : NOTICE + Synthèse + Versements + Mouvements + Écarts + Sorties + Alertes + Preuves. */
export function buildMonthlyWorkbook(rep: MonthlyReport): XLSX.WorkBook {
  const s = rep.synthese;
  const synthese = [
    { Indicateur: "Entité", Valeur: rep.firmName },
    { Indicateur: "Période", Valeur: `${rep.year}-${String(rep.month).padStart(2, "0")}` },
    { Indicateur: "Édité le", Valeur: rep.generatedAt.slice(0, 10) },
    { Indicateur: "Effectif non déclaré", Valeur: s.effectifND },
    { Indicateur: "Versements détaillés (nombre)", Valeur: s.versementsCount },
    { Indicateur: "Brut versé (détaillé)", Valeur: s.brut },
    { Indicateur: "Avances déduites", Valeur: s.avances },
    { Indicateur: "Net versé (détaillé)", Valeur: s.netDetaille },
    { Indicateur: "Mises à disposition — scannées (pièces)", Valeur: s.misesScannees },
    { Indicateur: "Mises à disposition — constatées (journal)", Valeur: s.misesConstatees },
    { Indicateur: "Mises à disposition — total", Valeur: s.misesTotal },
    { Indicateur: "Versés agrégés (détail en attente)", Valeur: s.verseAgreges },
    { Indicateur: "Versé total", Valeur: s.verseTotal },
    { Indicateur: "Reliquat (mises - versé)", Valeur: s.reliquat },
    { Indicateur: "Rapprochement", Valeur: s.equilibre ? "Équilibré" : "Écart à justifier" },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(NOTICE_ROWS), "NOTICE");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(synthese), "Synthese");
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(rep.versements.map((v) => ({
      Salarie: v.salarie, Matricule: v.matricule, CIN: v.cin, Jours: v.jours,
      Brut: v.brut, Avance: v.avance, Net: v.net, Mode: v.mode,
      Quinzaine: v.quinzaine, PeriodeFiche: v.periodeFiche, Source: v.source,
      SoldeLicenciement: v.soldeLicenciement ? "oui" : "", Orphelin: v.orphelin ? "SALARIÉ INTROUVABLE" : "",
      Note: v.note,
    }))),
    "Versements",
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(rep.mouvements.map((m) => ({
      Date: m.date, Sens: m.sens, Nature: m.nature,
      Montant: m.montant == null ? "[À COMPLÉTER]" : m.montant,
      Acteur: m.acteur, Mode: m.mode, Site: m.site, Note: m.note,
    }))),
    "Caisse",
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(rep.ecarts.map((e) => ({
      Categorie: ECART_CATEGORIES.find((c) => c.key === e.categorie)?.label ?? e.categorie,
      Ecart: e.label, Montant: e.montant == null ? "[À COMPLÉTER]" : e.montant, Niveau: e.ton,
      Detail: e.detail, AFaire: e.action,
    }))),
    "Ecarts",
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(rep.sorties.map((x) => ({
      Salarie: x.salarie, Matricule: x.matricule, DateSortie: x.dateSortie, Motif: x.motif,
      Statut: x.declare ? `Déclaré (CNSS ${x.cnss}) — STC au volet Documents` : "Non déclaré — solde intégral, aucun STC social/fiscal",
      Percu: x.percu,
    }))),
    "Sorties",
  );
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rep.alertes.map((a) => [a])), "Alertes");
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(rep.preuves.map((p) => ({
      Reference: p.ref,
      PeriodeExacte: p.periodeExacte,
      Fichier: p.fichier,
      Detail: p.label,
      EmpreinteSHA256: p.sha256,
      TailleOctets: p.taille,
      Origine: p.origine,
    }))),
    "Preuves",
  );
  return wb;
}

/** Exporte le classeur Excel (téléchargement navigateur). */
export function exportMonthlyReportXlsx(rep: MonthlyReport): void {
  XLSX.writeFile(buildMonthlyWorkbook(rep), `${reportFileBase(rep.firmName, rep.year, rep.month)}.xlsx`);
}

/**
 * PDF du rapport mensuel : synthèse + tableaux essentiels + écarts + sorties.
  * Variante « rapport » : Times 10, marges 1,5 cm (180 mm utiles),
  * palette officielle Miya (spectre mono-teinte unique, zébrage léger),
  * colonnes calibrées anti-débordement, textes assainis WinAnsi (pdfText).
  */
export async function buildMonthlyReportPdf(rep: MonthlyReport, firm: Firm): Promise<jsPDF> {
  const RM = 15; // marge rapport : 1,5 cm (180 mm utiles)
  const BODY = 10; // corps Times 10
  const SEC = 12; // intertitres : Times 12 gras
  const NOTE = 10; // notes : Times 10
  // Palette officielle Miya (DEFAULT_PALETTE : #1B4332 / #52B788 / #D8F3DC),
  // identique pour toutes les entités : un seul spectre mono-teinte harmonieux.
  // (La couleur dérivée du logo donnait un rendu disparate d'une société à l'autre.)
  const pal = DEFAULT_PALETTE;
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  doc.setProperties({ title: `Rapport mensuel paie non déclarée — ${rep.firmName} — ${rep.year}-${String(rep.month).padStart(2, "0")}` });
  const logo = await loadLogo(firmLogoPath(firm));
  const RMW = doc.internal.pageSize.getWidth() - 2 * RM; // largeur utile : 180 mm
  const cur: Cursor = { doc, firm, pal, y: drawFullHeader(doc, firm, logo, pal, RM), page: 1, m: RM };
  cur.y = drawTitleBox(
    doc, pal,
    `RAPPORT MENSUEL — PAIE NON DÉCLARÉE ${String(rep.month).padStart(2, "0")}/${rep.year}`,
    cur.y,
    `${rep.firmName} · INTERNE — SANS VALEUR CNSS / DAMANCOM / FISCALE`,
    RM,
  ) + 4;

  const s = rep.synthese;
  const kpi: [string, string][] = [
    ["Effectif non déclaré", String(s.effectifND)],
    ["Versements détaillés", `${s.versementsCount} · net ${s.netDetaille} DH (brut ${s.brut} - avances ${s.avances})`],
    ["Mises à disposition", `${s.misesTotal} DH (scannées ${s.misesScannees} + constatées ${s.misesConstatees})`],
    ["Versés agrégés (détail en attente)", `${s.verseAgregesCount} lot(s) · ${s.verseAgreges} DH`],
    ["Reliquat (mises - versé)", `${s.reliquat} DH — ${s.equilibre ? "ÉQUILIBRÉ" : "ÉCART À JUSTIFIER"}`],
  ];
  autoTable(doc, {
    startY: cur.y,
    head: [["Indicateur", "Valeur"]],
    body: kpi.map(([a, b]) => [pdfText(a), pdfText(String(b))]),
    ...reportTableStyles(pal, RM),
    columnStyles: { 0: { cellWidth: 68 }, 1: { cellWidth: "auto" } },
    margin: tableMargin(RM),
  });
  afterTable(cur, 4);

  const sec = (t: string): void => {
    ensure(cur, 16);
    doc.setFont(FONT, "bold").setFontSize(SEC).setTextColor(...pal.deep);
    cur.y += lineHeight(SEC, 1.1);
    doc.setDrawColor(...pal.olive).setLineWidth(0.5);
    doc.line(RM, cur.y, RM + RMW, cur.y);
    cur.y += 4;
  };
  const note = (t: string): void => {
    doc.setFont(FONT, "italic").setFontSize(NOTE).setTextColor(...pal.muted);
    for (const line of doc.splitTextToSize(pdfText(t), RMW) as string[]) {
      ensure(cur, 6);
      doc.text(line, RM, cur.y);
      cur.y += lineHeight(NOTE, 1.25);
    }
    cur.y += 2;
  };

  sec(`Versements détaillés — ${rep.versements.length} ligne(s)`);
  autoTable(doc, {
    startY: cur.y,
    head: [["Salarié", "Jours", "Brut", "Avance", "Net", "Période / Source"]],
    body: rep.versements.map((v) => [
      pdfText(v.salarie + (v.soldeLicenciement ? " (solde licencié)" : "") + (v.orphelin ? " [INTROUVABLE]" : "")),
      String(v.jours), String(v.brut), String(v.avance), String(v.net),
      pdfText([v.quinzaine, v.periodeFiche, v.source].filter(Boolean).join(" · ")),
    ]),
    ...reportTableStyles(pal, RM),
    columnStyles: {
      0: { cellWidth: 46 },
      1: { cellWidth: 12, halign: "right" },
      2: { cellWidth: 21, halign: "right" },
      3: { cellWidth: 21, halign: "right" },
      4: { cellWidth: 21, halign: "right" },
      5: { cellWidth: "auto" },
    },
    margin: tableMargin(RM),
  });
  afterTable(cur, 4);

  sec("Journal de caisse");
  if (!rep.mouvements.length) note("Aucun mouvement saisi sur la période.");
  else {
    autoTable(doc, {
      startY: cur.y,
      head: [["Date", "Sens", "Nature", "Montant", "Acteur / Note"]],
      body: rep.mouvements.map((m) => [
        m.date, m.sens,
        pdfText(m.nature),
        m.montant == null ? "[À COMPLÉTER]" : String(m.montant),
        pdfText([m.acteur, m.note].filter(Boolean).join(" — ")),
      ]),
      ...reportTableStyles(pal, RM),
      columnStyles: {
        0: { cellWidth: 24 },
        1: { cellWidth: 18 },
        2: { cellWidth: 36 },
        3: { cellWidth: 26, halign: "right" },
        4: { cellWidth: "auto" },
      },
      margin: tableMargin(RM),
    });
    afterTable(cur, 4);
  }

  sec("Écarts mis en avant");
  if (!rep.ecarts.length) note(s.equilibre ? "Rapprochement équilibré au centime, rien à justifier." : "Voir le reliquat ci-dessus.");
  // Groupés par famille de lecture (l'action d'abord) : un reliquat à justifier
  // ne côtoie plus un constat déjà vérifié dans une liste plate et ambiguë.
  for (const g of groupEcarts(rep.ecarts)) {
    ensure(cur, 10);
    doc.setFont(FONT, "bold").setFontSize(BODY).setTextColor(...pal.deep);
    doc.text(pdfText(`${g.label} (${g.items.length})`), RM, cur.y);
    cur.y += lineHeight(BODY, 1.25);
    for (const e of g.items) {
      ensure(cur, 12);
      doc.setFont(FONT, "bold").setFontSize(BODY).setTextColor(...pal.ink);
      const head = `• ${e.label}${e.montant != null ? "" : " — sans montant"}`;
      for (const line of doc.splitTextToSize(pdfText(head), RMW) as string[]) {
        ensure(cur, 6);
        doc.text(line, RM, cur.y);
        cur.y += lineHeight(BODY, 1.25);
      }
      note(`${e.detail} À faire : ${e.action}`);
    }
  }

  sec("Sorties du mois");
  if (!rep.sorties.length) note("Aucune sortie sur la période.");
  else {
    autoTable(doc, {
      startY: cur.y,
      head: [["Salarié", "Date", "Motif", "Statut", "Perçu / Action"]],
      body: rep.sorties.map((x) => [
        pdfText(x.salarie),
        x.dateSortie,
        pdfText(x.motif),
        x.declare ? pdfText("Déclaré - STC au volet Documents") : "Non déclaré",
        x.declare ? "-" : pdfText(`Solde intégral ${x.percu} DH - aucun STC social/fiscal`),
      ]),
      ...reportTableStyles(pal, RM),
      columnStyles: {
        0: { cellWidth: 38 },
        1: { cellWidth: 24 },
        2: { cellWidth: 28 },
        3: { cellWidth: 36 },
        4: { cellWidth: "auto" },
      },
      margin: tableMargin(RM),
    });
    afterTable(cur, 4);
  }

  if (rep.alertes.length) {
    sec("Points de vigilance");
    for (const a of rep.alertes) note(`• ${a}`);
  }

  sec(`Annexe — index des preuves (originaux joints au dossier ZIP)${rep.preuves.length ? ` — ${rep.preuves.length} pièce(s)` : ""}`);
  if (!rep.preuves.length) {
    note("Aucune fiche preuve référencée sur cette période — déposez les scans dans Preuves de paie.");
  } else {
    autoTable(doc, {
      startY: cur.y,
      head: [["Référence", "Période exacte", "Fichier original (voir ZIP)", "Empreinte SHA-256 complète"]],
      body: rep.preuves.map((p) => [
        pdfText(p.ref),
        pdfText(p.periodeExacte || "—"),
        pdfText(p.fichier),
        pdfText(p.sha256 || "—"),
      ]),
      ...reportTableStyles(pal, RM),
      styles: { ...reportTableStyles(pal, RM).styles, fontSize: 7 },
      columnStyles: {
        0: { cellWidth: 38 },
        1: { cellWidth: 34 },
        2: { cellWidth: 52 },
        3: { cellWidth: 56 },
      },
      margin: tableMargin(RM),
    });
    afterTable(cur, 4);
    note("Index seul : le présent PDF ne vaut pas preuve sans ses annexes. Originaux byte-identiques joints via « Dossier probant (ZIP) » : annexes/*.pdf + ANNEXE-INDEX.xlsx + LISEZ-MOI.txt, vérifiés SHA-256. Fichiers /preuves + scans Preuves de paie — à conserver avec ce rapport, 10 ans (art. 22 Code de commerce).");
  }

  paintFooters(doc, firm, pal, RM);
  return doc;
}

/** Exporte le PDF du rapport mensuel (téléchargement navigateur). */
export async function exportMonthlyReportPdf(rep: MonthlyReport, firm: Firm): Promise<void> {
  const doc = await buildMonthlyReportPdf(rep, firm);
  doc.save(`${reportFileBase(rep.firmName, rep.year, rep.month)}.pdf`);
}
