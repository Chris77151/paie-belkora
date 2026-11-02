/**
 * Sauvegarde complète de la base locale dans un ZIP organisé en sous-dossiers
 * (PDF + Excel + JSON + binaires locaux).
 *
 * - 00_Lisez-moi / README.txt + manifest.json (traçabilité : date, périmètre, contenu)
 * - 01_Societes / 02_Salaries / 03_Paie / 04_Conges / 05_Comptabilite /
 *   06_Documents / 07_Pieces / 99_Brut
 * - Chaque dossier porte le même jeu en 3 formats quand il a du sens :
 *   .json (données brutes, réimportables), .xlsx (tableur, contrôle), .pdf (lecture/visa).
 * - Les BINAIRES (pièces, fiches signées) vivent dans IndexedDB, poste par poste :
 *   on embarque ceux PRESENTS localement (best-effort), les absents sont listés
 *   dans le manifest (jamais un fichier vide).
 *
 * Moteurs PURS testables (lignes, manifest, filtrage) + une fonction async
 * `buildBackupZip` qui assemble le ZIP (JSZip) sans jamais inventer de donnée.
 */
import JSZip from "jszip";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import type { AppState } from "@/data/types";
import { asciiSpaces, pdfText } from "./format";
import { tableMargin } from "./pdf-kit";
import { DEFAULT_PALETTE } from "./brand-color";
import { getBinary, localBinaryIds } from "./blob-store";

export interface BackupOptions {
  /** Id société pour un périmètre restreint. null/undefined = toutes les sociétés. */
  scopeFirmId?: string | null;
  /** Inclure les formats (défaut : tout vrai). */
  includePdf?: boolean;
  includeExcel?: boolean;
  includeJson?: boolean;
  /** Embarquer les binaires IndexedDB présents sur CE poste (défaut : vrai). */
  includeBinaries?: boolean;
  /** Inclure les comptes utilisateurs (hashes, jamais de clair). Réservé super_admin. */
  includeUsers?: boolean;
  /** Inclure le dump brut AppState.json (restauration). Défaut : vrai. */
  includeRaw?: boolean;
}

export interface BackupManifest {
  app: string;
  generated_at: string;
  scope: { mode: "toutes" | "societe"; firm_id?: string; firm_name?: string };
  formats: { pdf: boolean; excel: boolean; json: boolean; binaires: boolean; utilisateurs: boolean };
  counts: Record<string, number>;
  files: string[];
  missingBinaries: { id: string; filename: string; reason: string }[];
  notes: string[];
}

/** Nom de base du ZIP : Sauvegarde_Belkora_AAAAMMJJ_HHMM */
export function backupBaseName(at: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `Sauvegarde_Belkora_${at.getFullYear()}${p(at.getMonth() + 1)}${p(at.getDate())}_${p(at.getHours())}${p(at.getMinutes())}`;
}

/** Normalise un fragment de nom de fichier (sans toucher au contenu). */
export function sanitizeFilePart(s: string): string {
  return asciiSpaces(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9-_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 60) || "export";
}

/** Filtre l'état au périmètre demandé (société unique ou tout le groupe). PUR. */
export function filterStateForBackup(state: AppState, scopeFirmId?: string | null): AppState {
  if (!scopeFirmId) return state;
  const empIds = new Set(state.employees.filter((e) => e.firm_id === scopeFirmId).map((e) => e.id));
  const periodIds = new Set(state.periods.filter((p) => p.firm_id === scopeFirmId).map((p) => p.id));
  return {
    ...state,
    firms: state.firms.filter((f) => f.id === scopeFirmId),
    employees: state.employees.filter((e) => e.firm_id === scopeFirmId),
    periods: state.periods.filter((p) => p.firm_id === scopeFirmId),
    payslips: state.payslips.filter((p) => periodIds.has(p.period_id) || empIds.has(p.employee_id)),
    leaves: state.leaves.filter((l) => empIds.has(l.employee_id)),
    salaryAdvances: (state.salaryAdvances ?? []).filter((a) => a.firm_id === scopeFirmId),
    workAccidents: (state.workAccidents ?? []).filter((a) => a.firm_id === scopeFirmId),
    documentRequests: (state.documentRequests ?? []).filter((d) => d.firm_id === scopeFirmId),
    attachments: (state.attachments ?? []).filter((a) => a.firm_id === scopeFirmId),
    accountingClosures: (state.accountingClosures ?? []).filter((c) => c.firm_id === scopeFirmId),
    docGenerations: (state.docGenerations ?? []).filter((d) => d.firm_id === scopeFirmId),
    payslipDistributions: (state.payslipDistributions ?? []).filter((d) => d.firm_id === scopeFirmId),
    bankAudit: (state.bankAudit ?? []).filter((b) => b.firm_id === scopeFirmId),
    bankBaseline: (state.bankBaseline ?? []).filter((b) => b.firm_id === scopeFirmId),
    payrollAttachments: (state.payrollAttachments ?? []).filter((p) => p.firm_id === scopeFirmId),
    nonDeclarePayments: (state.nonDeclarePayments ?? []).filter((p) => {
      const rec = p as unknown as Record<string, unknown>;
      const fid = rec["firm_id"];
      return typeof fid === "string" ? fid === scopeFirmId : true;
    }),
    customRisks: (state.customRisks ?? []).filter((r) => r.firm_id === scopeFirmId),
    riskActions: (state.riskActions ?? []).filter((r) => r.firm_id === scopeFirmId),
    riskSnapshots: (state.riskSnapshots ?? []).filter((r) => r.firm_id === scopeFirmId),
    users: (state.users ?? []).filter((u) => !u.firm_id || u.firm_id === scopeFirmId),
    currentFirmId: scopeFirmId,
  };
}

/* ---------------- Lignes tabulaires (PUR, testables) ---------------- */

/** Masque un RIB pour les formats lisibles (Excel/PDF) : ****1234. Le JSON garde l'intégralité. */
export function maskRib(rib?: string): string {
  if (!rib) return "";
  const digits = rib.replace(/\s/g, "");
  return digits.length <= 4 ? "****" : `****${digits.slice(-4)}`;
}

export function firmsRows(s: AppState): Record<string, string | number>[] {
  return s.firms.map((f) => ({
    Societe: f.name,
    FormeJuridique: f.legal_form ?? "",
    Regime: f.regime,
    ICE: f.ice ?? "",
    IF: f.if_fiscal ?? "",
    RC: f.rc ?? "",
    Patente: f.patente ?? "",
    AffiliationCNSS: f.cnss_affiliation ?? "",
    Adresse: f.address ?? "",
    Ville: f.city ?? "",
    Telephone: f.phone ?? "",
    Email: f.email ?? "",
    Signataire: [f.signatory_name ?? "", f.signatory_role ? `(${f.signatory_role})` : ""].join(" ").trim(),
    ModeReglement: f.payroll_payment_mode ?? "virement",
    SourceConges: f.payslip_leave_source ?? "app",
    Effectif: s.employees.filter((e) => e.firm_id === f.id).length,
    OdooID: f.odoo_company_id ?? "",
  }));
}

export function employeesRows(s: AppState): Record<string, string | number>[] {
  const firmName = (id: string) => s.firms.find((f) => f.id === id)?.name ?? id;
  return s.employees.map((e) => ({
    Societe: firmName(e.firm_id),
    Matricule: e.matricule ?? "",
    Nom: e.last_name,
    Prenom: e.first_name,
    CIN: e.cin ?? "",
    CNSS: e.cnss_number ?? "",
    Naissance: e.birth_date ?? "",
    Contrat: e.contract_type,
    Exoneration: e.cnss_exemption ?? "none",
    Poste: e.position ?? "",
    Site: e.site ?? "",
    Embauche: e.hire_date,
    FinContratPrev: e.contract_end ?? "",
    Sortie: e.exit_date ?? "",
    MotifSortie: e.exit_reason ?? "",
    Actif: e.is_active ? "oui" : "non",
    TauxHoraire: e.base_hourly_rate,
    HeuresMensuelles: e.monthly_hours,
    SituationFamille: e.marital_status ?? "",
    Charges: e.dependents,
    Telephone: e.phone ?? "",
    EmailPro: e.work_email ?? "",
    RIB: maskRib(e.bank_rib),
    ModeReglement: e.payment_mode ?? "",
    PrimeAnciennete: e.seniority_bonus === false ? "non" : "oui",
  }));
}

/** Bulletins avec montants FIGÉS complets + identités lisibles (jamais d'IDs bruts seuls). PUR. */
export function bulletinsRows(s: AppState): Record<string, string | number>[] {
  const empById = new Map(s.employees.map((e) => [e.id, e]));
  const perById = new Map(s.periods.map((p) => [p.id, p]));
  const firmName = (id: string) => s.firms.find((f) => f.id === id)?.name ?? id;
  return s.payslips.map((b) => {
    const e = empById.get(b.employee_id);
    const p = perById.get(b.period_id);
    const r = b.result;
    return {
      Societe: e ? firmName(e.firm_id) : (p ? firmName(p.firm_id) : ""),
      Periode: p ? `${p.year}-${String(p.month).padStart(2, "0")}` : b.period_id,
      StatutPeriode: p?.status ?? "",
      Matricule: e?.matricule ?? "",
      Salarie: e ? `${e.last_name} ${e.first_name}` : b.employee_id,
      CIN: e?.cin ?? "",
      CNSS: e?.cnss_number ?? "",
      Base: r?.salaireBase ?? "",
      HS: r?.overtime ?? "",
      Anciennete: r?.primeAnciennete ?? "",
      Brut: r?.salaireBrut ?? "",
      ExonereIR: r?.indemnitesExonerees ?? "",
      ExonereCNSS: r?.indemnitesExonereesCnss ?? "",
      SBI: r?.sbi ?? "",
      AssietteCNSS: r?.assietteCnss ?? "",
      CNSS_Sal: r?.cnssSalarie ?? "",
      AMO_Sal: r?.amoSalarie ?? "",
      FraisPro: r?.fraisPro ?? "",
      SNI: r?.sni ?? "",
      IR: r?.ir ?? "",
      Net: r?.netAPayer ?? "",
      AvanceDeduite: b.input?.advances ?? 0,
      CNSS_Pat: r?.cnssPatronal ?? "",
      AMO_Pat: r?.amoPatronal ?? "",
      AF: r?.af ?? "",
      TFP: r?.tfp ?? "",
      CoutEmployeur: r?.coutTotalEmployeur ?? "",
    };
  });
}

/** Avances / acomptes : échéancier réel (montant, mensualités, motif). PUR. */
export function advancesRows(s: AppState): Record<string, string | number>[] {
  const empName = (id: string) => {
    const e = s.employees.find((x) => x.id === id);
    return e ? `${e.last_name} ${e.first_name}` : id;
  };
  return (s.salaryAdvances ?? []).map((a) => ({
    Societe: s.firms.find((f) => f.id === a.firm_id)?.name ?? a.firm_id,
    Salarie: empName(a.employee_id),
    Nature: a.kind,
    Montant: a.amount,
    Mensualites: a.months,
    DebutRetenue: a.start_month ?? "",
    Octroi: a.date,
    Motif: a.reason ?? "",
  }));
}

/** Accidents du travail : registre légal complet (aucune donnée inventée). PUR. */
export function accidentsRows(s: AppState): Record<string, string | number>[] {
  const empName = (id: string) => {
    const e = s.employees.find((x) => x.id === id);
    return e ? `${e.last_name} ${e.first_name}` : id;
  };
  return (s.workAccidents ?? []).map((a) => ({
    Societe: s.firms.find((f) => f.id === a.firm_id)?.name ?? a.firm_id,
    Salarie: empName(a.employee_id),
    Date: a.date,
    Lieu: a.location ?? "",
    Circonstances: a.circumstances,
    Lesion: a.injury_nature ?? "",
    Siege: a.injury_site ?? "",
    Gravite: a.severity,
    Arret: a.work_stoppage ? `oui (${a.stoppage_days ?? "?"} j)` : "non",
    Declare: a.declared ? "oui" : "non",
    RefDeclaration: a.declaration_ref ?? "",
    Statut: a.status,
  }));
}

/** Clôtures comptables : totaux débit/crédit + équilibre (lignes détaillées en JSON). PUR. */
export function closuresRows(s: AppState): Record<string, string | number>[] {
  return (s.accountingClosures ?? []).map((c) => {
    const totD = c.entries.reduce((n, e) => n + (e.totalDebit ?? 0), 0);
    const totC = c.entries.reduce((n, e) => n + (e.totalCredit ?? 0), 0);
    const nbLignes = c.entries.reduce((n, e) => n + e.lines.length, 0);
    return {
      Societe: s.firms.find((f) => f.id === c.firm_id)?.name ?? c.firm_id,
      Periode: `${c.year}-${String(c.month).padStart(2, "0")}`,
      Ecritures: c.entries.length,
      Lignes: nbLignes,
      TotalDebit: Math.round(totD * 100) / 100,
      TotalCredit: Math.round(totC * 100) / 100,
      Equilibre: Math.abs(totD - totC) < 0.01 ? "oui" : "NON",
      ValideeLe: c.validated_at,
      Par: c.validated_by,
    };
  });
}

/** Lignes d'écritures à plat (OD + règlements) pour contrôle tableur. PUR. */
export function closureLinesRows(s: AppState): Record<string, string | number>[] {
  const out: Record<string, string | number>[] = [];
  for (const c of s.accountingClosures ?? []) {
    const firm = s.firms.find((f) => f.id === c.firm_id)?.name ?? c.firm_id;
    for (const e of c.entries) {
      for (const l of e.lines) {
        out.push({
          Societe: firm,
          Periode: `${c.year}-${String(c.month).padStart(2, "0")}`,
          Journal: e.journal,
          Date: e.date,
          Piece: e.reference,
          Compte: l.account,
          Libelle: l.label,
          Debit: l.debit,
          Credit: l.credit,
        });
      }
    }
  }
  return out;
}

/** Demandes de documents salariés (self-service 48 h). PUR. */
export function docRequestsRows(s: AppState): Record<string, string | number>[] {
  return (s.documentRequests ?? []).map((d) => ({
    Societe: s.firms.find((f) => f.id === d.firm_id)?.name ?? d.firm_id,
    Salarie: d.employee_name,
    Type: d.type,
    DemandeLe: d.requested_at,
    Echeance: d.deadline,
    Statut: d.status,
    TraiteLe: d.processed_at ?? "",
    Par: d.processed_by ?? "",
  }));
}

/**
 * Versements non-déclarés (suivi interne, jamais BDS). PUR.
 * CORRIGÉ : la fiche d'émargement porte la PÉRIODE EXACTE de la quinzaine concernée
 * (ex. « du 20/09/2026 au 03/10/2026 », à cheval septembre→octobre, payée le 05/10,
 * enregistrée en 10/2026) — ce N'EST PAS « Q1 = 01-15/10 » ni « Q2 = 16-31/10 ».
 * On exporte donc les DEUX : rattachement comptable (AAAA-MM + Q1/Q2) ET période fiche exacte.
 */
export function nonDeclaresRows(s: AppState): Record<string, string | number>[] {
  const empName = (id: string) => {
    const e = s.employees.find((x) => x.id === id);
    return e ? `${e.last_name} ${e.first_name}` : id;
  };
  return (s.nonDeclarePayments ?? []).map((p) => ({
    Societe: s.firms.find((f) => f.id === p.firm_id)?.name ?? p.firm_id,
    Salarie: empName(p.employee_id),
    Rattachement: `${p.year}-${String(p.month).padStart(2, "0")}${p.quinzaine ? ` ${p.quinzaine}` : ""}`,
    PeriodeFiche: p.periode ?? "",
    Section: p.section ?? "",
    Jours: p.jours,
    BrutVerse: p.brut_verse,
    AvanceDeduite: p.avance_deduite ?? 0,
    NetVerse: p.net_verse,
    Mode: p.mode,
    Note: (p.note ?? "").slice(0, 120),
  }));
}

/** Journal des mouvements de caisse (montant vide = [À COMPLÉTER], jamais 0). PUR. */
export function cashMovementsRows(s: AppState): Record<string, string | number>[] {
  return (s.cashMovements ?? []).map((m) => ({
    Societe: s.firms.find((f) => f.id === m.firm_id)?.name ?? m.firm_id,
    Periode: `${m.year}-${String(m.month).padStart(2, "0")}`,
    Date: m.date,
    Sens: m.sens === "in" ? "Entrée" : "Sortie",
    Nature: m.kind,
    Montant: m.montant ?? "[À COMPLÉTER]",
    Acteur: m.acteur ?? "",
    Mode: m.mode ?? "",
    Site: m.site ?? "",
    Note: (m.note ?? "").slice(0, 160),
  }));
}

/** Pièces de paie (fiches signées, mises à disposition). PUR. */
export function payrollPiecesRows(s: AppState): Record<string, string | number>[] {
  return (s.payrollAttachments ?? []).map((p) => ({
    Societe: s.firms.find((f) => f.id === p.firm_id)?.name ?? p.firm_id,
    Periode: `${p.year}-${String(p.month).padStart(2, "0")}`,
    Nature: p.kind,
    Fichier: p.filename,
    Montant: p.montant ?? "",
    DeposeLe: p.uploaded_at,
    Par: p.uploaded_by ?? "",
    Empreinte: p.sha256.slice(0, 12) + "…",
  }));
}

export function periodsRows(s: AppState): Record<string, string | number>[] {
  const firmName = (id: string) => s.firms.find((f) => f.id === id)?.name ?? id;
  return s.periods.map((p) => ({
    Societe: firmName(p.firm_id),
    Periode: `${p.year}-${String(p.month).padStart(2, "0")}`,
    Statut: p.status,
    Bulletins: s.payslips.filter((b) => b.period_id === p.id).length,
  }));
}

export function leavesRows(s: AppState): Record<string, string | number>[] {
  const empName = (id: string) => {
    const e = s.employees.find((x) => x.id === id);
    return e ? `${e.last_name} ${e.first_name}` : id;
  };
  return (s.leaves ?? []).map((l) => ({
    Salarie: empName(l.employee_id),
    Type: l.type,
    Debut: l.start_date,
    Fin: l.end_date,
    Jours: l.days,
  }));
}

export function docEventsRows(s: AppState): Record<string, string | number>[] {
  return (s.docGenerations ?? []).map((d) => ({
    Date: d.at,
    Type: d.doc_type,
    Format: d.format,
    Sujet: d.subject ?? "",
    Periode: d.period_year ? `${d.period_year}-${String(d.period_month ?? "").padStart(2, "0")}` : "",
    Par: d.by ?? "",
    Archive: d.archive ? "oui" : "non",
  }));
}

export function attachmentsRows(s: AppState): Record<string, string | number>[] {
  const empName = (id: string) => {
    const e = s.employees.find((x) => x.id === id);
    return e ? `${e.last_name} ${e.first_name}` : id;
  };
  return (s.attachments ?? []).map((a) => ({
    Salarie: empName(a.employee_id),
    Nature: a.kind,
    Fichier: a.filename,
    Taille: a.size,
    Depose_le: a.uploaded_at,
    Par: a.uploaded_by ?? "",
    Empreinte: a.sha256.slice(0, 12) + "…",
  }));
}

/* ---------------- Générateurs de formats ---------------- */

/** Construit un classeur .xlsx à partir de lignes-objets (en-têtes = clés). */
export function workbookBytes(rows: Record<string, string | number>[], sheet: string, title: string): Uint8Array {
  const wb = XLSX.utils.book_new();
  const aoa: (string | number)[][] = [[title], []];
  if (rows.length === 0) {
    aoa.push(["(aucune ligne)"]);
  } else {
    aoa.push(Object.keys(rows[0]));
    for (const r of rows) aoa.push(Object.values(r));
  }
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = Object.keys(rows[0] ?? { a: 1 }).map(() => ({ wch: 22 }));
  XLSX.utils.book_append_sheet(wb, ws, sheet.slice(0, 31));
  // xlsx renvoie un ArrayBuffer avec type:'array' (pas un Uint8Array) : on enveloppe.
  const raw = XLSX.write(wb, { bookType: "xlsx", type: "array" }) as unknown as ArrayBuffer | Uint8Array;
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer);
}

/** Construit un PDF tabulaire simple (titre + tableau + pied). */
export function simpleTablePdf(title: string, subtitle: string, head: string[], body: (string | number)[][]): Uint8Array {
  const pal = DEFAULT_PALETTE;
  const landscape = head.length > 5;
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: landscape ? "landscape" : "portrait" });
  doc.setProperties({ title: pdfText(title) });
  doc.setFont("times", "bold").setFontSize(15).setTextColor(pal.deep[0], pal.deep[1], pal.deep[2]);
  doc.text(pdfText(title.toUpperCase()), 22, 22);
  doc.setDrawColor(pal.olive[0], pal.olive[1], pal.olive[2]).setLineWidth(0.8);
  doc.line(22, 25, 60, 25);
  doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(pal.muted[0], pal.muted[1], pal.muted[2]);
  doc.text(pdfText(subtitle), 22, 31);
  autoTable(doc, {
    startY: 35,
    head: [head.map((h) => pdfText(h))],
    body: body.map((r) => r.map((c) => pdfText(String(c ?? "")))),
    theme: "grid",
    styles: { font: "helvetica", fontSize: 7.5, cellPadding: 1.4, textColor: [...pal.ink], lineColor: [210, 214, 204], lineWidth: 0.12, overflow: "linebreak" },
    headStyles: { fillColor: [...pal.deep], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 7.5 },
    margin: tableMargin(14, 35),
    didDrawPage: (d) => {
      const total = doc.getNumberOfPages();
      doc.setFontSize(7).setTextColor(130, 130, 130);
      doc.text(pdfText(`Belkora Paie & RH — sauvegarde — p. ${d.pageNumber} / ${total}`), 14, doc.internal.pageSize.getHeight() - 8);
      doc.text(pdfText(new Date().toLocaleString("fr-FR")), doc.internal.pageSize.getWidth() - 14, doc.internal.pageSize.getHeight() - 8, { align: "right" });
    },
  });
  return new Uint8Array(doc.output("arraybuffer") as ArrayBuffer);
}

function readmeText(m: BackupManifest): string {
  return [
    "BELKORA PAIE & RH — SAUVEGARDE DE LA BASE LOCALE",
    "=================================================",
    "",
    `Generee le : ${m.generated_at}`,
    `Perimetre  : ${m.scope.mode === "toutes" ? "toutes les societes" : `societe ${m.scope.firm_name ?? m.scope.firm_id}`}`,
    "",
    "CONTENU (sous-dossiers) — DONNEES PERTINENTES REELLES",
    "  01_Societes      : signaletique complete (ICE/IF/RC/patente/CNSS/adresse/tel/effectif)",
    "  02_Salaries      : dossier reel (contrat, exoneration ANAPEC, taux, heures, sortie+motif, RIB masque)",
    "  03_Paie          : periodes + BULLETINS VALORISES (Brut, SBI, Assiette CNSS, CNSS/AMO, IR, Net, cout employeur)",
    "  04_Conges        : conges + avances detaillees (mensualites) + accidents (registre legal)",
    "  05_Comptabilite  : clotures (totaux D/C, equilibre) + LignesEcritures (journal/compte/debit/credit)",
    "  06_Documents     : journal des documents + demandes salaries 48h (+ Utilisateurs si option)",
    "  07_Pieces        : pieces justificatives + pieces de paie + Fichiers/ si presents sur ce poste",
    "  08_NonDeclares   : versements internes (INTERNE — SANS VALEUR CNSS/DAMANCOM, jamais en paie normale)",
    "  09_Risques       : risques locaux + plans d'action + instantanes",
    "  99_Brut          : AppState.json (dump complet pour restauration)",
    "",
    "RYTHME",
    "  Trimestrielle automatique (T1:jan-mar, T2:avr-juin, T3:juil-sep, T4:oct-dec) + A VOLONTE",
    "  avant toute cloture, migration ou depot sensible. Voir Paramètres > Sauvegarde.",
    "",
    "FORMATS",
    "  .pdf  : extrait de lecture/visa (colonnes essentielles).",
    "  .xlsx : INTEGRALITE pertinente (toutes colonnes ci-dessus, controle tableur).",
    "  .json : donnees brutes reimportables (source de restauration, RIB intacts).",
    "",
    "RESTAURATION",
    "  Le fichier 99_Brut/AppState.json contient l'etat applicatif (sans les binaires).",
    "  Pour restaurer : copier son contenu dans le stockage local (cle gca-paie-rh-state-v1)",
    "  depuis un poste autorise, puis recharger. Les binaires du dossier Fichiers/",
    "  sont a redeposer via le volet Pieces (ils ne se restaurent pas seuls).",
    "",
    "CONFIDENTIALITE",
    "  Archive sensible (RIB, CIN, salaires, hashes de mots de passe si inclus).",
    "  Ne pas diffuser par e-mail non chiffre. Conserver en lieu sur.",
    ...(m.missingBinaries.length
      ? ["", `BINAIRES ABSENTS (${m.missingBinaries.length}) : deposes depuis un autre poste, non telechargeables ici.`, ...m.missingBinaries.slice(0, 50).map((b) => `  - ${b.filename} (${b.reason})`)]
      : ["", "BINAIRES : tous les fichiers connus etaient presents sur ce poste, ou aucun binaire demande."]),
    "",
    ...m.notes.map((n) => `NOTE : ${n}`),
    "",
  ].join("\n");
}

/* ---------------- Assemblage du ZIP ---------------- */

export async function buildBackupZip(
  state: AppState,
  opts: BackupOptions = {},
): Promise<{ blob: Blob; filename: string; manifest: BackupManifest }> {
  const o: Required<BackupOptions> = {
    scopeFirmId: opts.scopeFirmId ?? null,
    includePdf: opts.includePdf ?? true,
    includeExcel: opts.includeExcel ?? true,
    includeJson: opts.includeJson ?? true,
    includeBinaries: opts.includeBinaries ?? true,
    includeUsers: opts.includeUsers ?? false,
    includeRaw: opts.includeRaw ?? true,
  };
  const s = filterStateForBackup(state, o.scopeFirmId);
  const at = new Date();
  const base = backupBaseName(at);
  const scopeFirm = o.scopeFirmId ? state.firms.find((f) => f.id === o.scopeFirmId) : undefined;

  const manifest: BackupManifest = {
    app: "Belkora Paie & RH — sauvegarde locale",
    generated_at: at.toISOString(),
    scope: o.scopeFirmId
      ? { mode: "societe", firm_id: o.scopeFirmId, firm_name: scopeFirm?.name }
      : { mode: "toutes" },
    formats: { pdf: o.includePdf, excel: o.includeExcel, json: o.includeJson, binaires: o.includeBinaries, utilisateurs: o.includeUsers },
    counts: {
      societes: s.firms.length,
      salaries: s.employees.length,
      periodes: s.periods.length,
      bulletins: s.payslips.length,
      bulletins_valorises: s.payslips.filter((b) => b.result).length,
      conges: (s.leaves ?? []).length,
      avances: (s.salaryAdvances ?? []).length,
      accidents: (s.workAccidents ?? []).length,
      clotures: (s.accountingClosures ?? []).length,
      lignes_ecritures: (s.accountingClosures ?? []).reduce((n, c) => n + c.entries.reduce((m, e) => m + e.lines.length, 0), 0),
      documents: (s.docGenerations ?? []).length,
      demandes: (s.documentRequests ?? []).length,
      pieces: (s.attachments ?? []).length,
      pieces_paie: (s.payrollAttachments ?? []).length,
      non_declares_versements: (s.nonDeclarePayments ?? []).length,
      risques_locaux: (s.customRisks ?? []).length,
      plans_action_risque: (s.riskActions ?? []).length,
    },
    files: [],
    missingBinaries: [],
    notes: [
      "Excel/JSON = INTEGRALITE des donnees pertinentes (identites lisibles + montants figes + lignes comptables). PDF = extrait de lecture/visa.",
      "Bulletins : montants FIGES issus de la paie validee (Brut, SBI, Assiette CNSS, CNSS/AMO, IR, Net, charges patronales, cout employeur) — aucun recalcul.",
      "RIB masques (****1234) en Excel/PDF ; RIB intacts uniquement dans le JSON brut 99_Brut (archive sensible).",
      "Les taux et baremes vivent dans params.ts (referentiel), pas dans ce ZIP.",
      "Trimestriel : conserver 4 sauvegardes / an minimum (T1-T4) + 1 a volonte avant toute cloture ou migration.",
      o.includeUsers
        ? "Comptes inclus avec empreintes SHA-256 (jamais de mot de passe en clair)."
        : "Comptes utilisateurs EXCLUS (option).",
    ],
  };

  const zip = new JSZip();
  const root = zip.folder(base);
  if (!root) throw new Error("Creation du ZIP impossible.");
  const put = (path: string, data: Uint8Array | string) => {
    root.file(path, data);
    manifest.files.push(`${base}/${path}`);
  };
  const stamp = `Genere le ${at.toLocaleString("fr-FR")} — ${manifest.scope.mode === "toutes" ? "toutes societes" : scopeFirm?.name ?? ""}`;

  // 01 Societes — fiche signalétique complète (identifiants légaux + pilotage)
  const fRows = firmsRows(s);
  if (o.includeJson) put("01_Societes/Societes.json", JSON.stringify(s.firms, null, 2));
  if (o.includeExcel) put("01_Societes/Societes.xlsx", workbookBytes(fRows, "Societes", `Societes — ${stamp}`));
  if (o.includePdf)
    put(
      "01_Societes/Societes.pdf",
      simpleTablePdf("Societes", stamp, ["Societe", "Regime", "ICE", "IF", "RC", "AffiliationCNSS", "Ville", "Effectif"], fRows.map((r) => [r.Societe, r.Regime, r.ICE, r.IF, r.RC, r.AffiliationCNSS, r.Ville, r.Effectif])),
    );

  // 02 Salaries — dossier réel (contrat, salaire, exonération, sortie, RIB masqué)
  const eRows = employeesRows(s);
  if (o.includeJson) put("02_Salaries/Salaries.json", JSON.stringify(s.employees, null, 2));
  if (o.includeExcel) put("02_Salaries/Salaries.xlsx", workbookBytes(eRows, "Salaries", `Salaries — ${stamp}`));
  if (o.includePdf)
    put(
      "02_Salaries/Salaries.pdf",
      simpleTablePdf("Salaries", stamp, ["Societe", "Matricule", "Nom", "CIN", "CNSS", "Contrat", "Exoneration", "TauxHoraire", "Embauche", "Sortie", "Actif"], eRows.map((r) => [r.Societe, r.Matricule, `${r.Nom} ${r.Prenom}`, r.CIN, r.CNSS, r.Contrat, r.Exoneration, r.TauxHoraire, r.Embauche, r.Sortie, r.Actif])),
    );

  // 03 Paie — périodes + BULLETINS VALORISÉS (montants figés complets, identités lisibles)
  const pRows = periodsRows(s);
  const bRows = bulletinsRows(s);
  if (o.includeJson) {
    put("03_Paie/Periodes.json", JSON.stringify(s.periods, null, 2));
    put("03_Paie/Bulletins.json", JSON.stringify(s.payslips, null, 2));
  }
  if (o.includeExcel) {
    put("03_Paie/Periodes.xlsx", workbookBytes(pRows, "Periodes", `Periodes de paie — ${stamp}`));
    put("03_Paie/Bulletins.xlsx", workbookBytes(bRows, "Bulletins", `Bulletins (montants figes) — ${stamp}`));
  }
  if (o.includePdf) {
    put("03_Paie/Periodes.pdf", simpleTablePdf("Periodes de paie", stamp, ["Societe", "Periode", "Statut", "Bulletins"], pRows.map((r) => [r.Societe, r.Periode, r.Statut, r.Bulletins])));
    if (bRows.length)
      put("03_Paie/Bulletins.pdf", simpleTablePdf("Bulletins (montants figes)", stamp, ["Periode", "Matricule", "Salarie", "Brut", "SBI", "CNSS_Sal", "AMO_Sal", "IR", "Net", "CoutEmployeur"], bRows.map((r) => [r.Periode, r.Matricule, r.Salarie, r.Brut, r.SBI, r.CNSS_Sal, r.AMO_Sal, r.IR, r.Net, r.CoutEmployeur])));
  }

  // 04 Conges (+ avances détaillées, accidents avec registre légal)
  const cRows = leavesRows(s);
  const avRows = advancesRows(s);
  const acRows = accidentsRows(s);
  if (o.includeJson) {
    put("04_Conges/Conges.json", JSON.stringify(s.leaves ?? [], null, 2));
    put("04_Conges/Avances.json", JSON.stringify(s.salaryAdvances ?? [], null, 2));
    put("04_Conges/Accidents.json", JSON.stringify(s.workAccidents ?? [], null, 2));
  }
  if (o.includeExcel) {
    put("04_Conges/Conges.xlsx", workbookBytes(cRows, "Conges", `Conges — ${stamp}`));
    put("04_Conges/Avances.xlsx", workbookBytes(avRows, "Avances", `Avances et acomptes — ${stamp}`));
    put("04_Conges/Accidents.xlsx", workbookBytes(acRows, "Accidents", `Accidents du travail — ${stamp}`));
  }
  if (o.includePdf) {
    if (cRows.length)
      put("04_Conges/Conges.pdf", simpleTablePdf("Conges", stamp, ["Salarie", "Type", "Debut", "Fin", "Jours"], cRows.map((r) => [r.Salarie, r.Type, r.Debut, r.Fin, r.Jours])));
    if (avRows.length)
      put("04_Conges/Avances.pdf", simpleTablePdf("Avances et acomptes", stamp, ["Salarie", "Nature", "Montant", "Mensualites", "Octroi"], avRows.map((r) => [r.Salarie, r.Nature, r.Montant, r.Mensualites, r.Octroi])));
    if (acRows.length)
      put("04_Conges/Accidents.pdf", simpleTablePdf("Accidents du travail", stamp, ["Salarie", "Date", "Lieu", "Gravite", "Arret", "Declare"], acRows.map((r) => [r.Salarie, r.Date, r.Lieu, r.Gravite, r.Arret, r.Declare])));
  }

  // 05 Comptabilite — clôtures + LIGNES d'écritures à plat (contrôle débit=crédit)
  const clRows = closuresRows(s);
  const clLines = closureLinesRows(s);
  if (o.includeJson) put("05_Comptabilite/Clotures.json", JSON.stringify(s.accountingClosures ?? [], null, 2));
  if (o.includeExcel) {
    put("05_Comptabilite/Clotures.xlsx", workbookBytes(clRows, "Clotures", `Clotures comptables — ${stamp}`));
    put("05_Comptabilite/LignesEcritures.xlsx", workbookBytes(clLines, "Lignes", `Lignes d'ecritures (OD + reglements) — ${stamp}`));
  }
  if (o.includePdf && clRows.length)
    put("05_Comptabilite/Clotures.pdf", simpleTablePdf("Clotures comptables", stamp, ["Societe", "Periode", "Ecritures", "TotalDebit", "TotalCredit", "Equilibre"], clRows.map((r) => [r.Societe, r.Periode, r.Ecritures, r.TotalDebit, r.TotalCredit, r.Equilibre])));

  // 06 Documents — journal + demandes salariés (48 h) + utilisateurs (option)
  const dRows = docEventsRows(s);
  const drRows = docRequestsRows(s);
  if (o.includeJson) {
    put("06_Documents/Journal.json", JSON.stringify(s.docGenerations ?? [], null, 2));
    put("06_Documents/Demandes.json", JSON.stringify(s.documentRequests ?? [], null, 2));
  }
  if (o.includeExcel) {
    put("06_Documents/Journal.xlsx", workbookBytes(dRows, "Journal", `Journal des documents — ${stamp}`));
    put("06_Documents/Demandes.xlsx", workbookBytes(drRows, "Demandes", `Demandes de documents salaries — ${stamp}`));
  }
  if (o.includePdf && dRows.length)
    put("06_Documents/Journal.pdf", simpleTablePdf("Journal des documents", stamp, ["Date", "Type", "Format", "Sujet", "Periode"], dRows.map((r) => [r.Date, r.Type, r.Format, r.Sujet, r.Periode])));

  // 07 Pieces (metadonnees + pieces de paie valorisées + binaires locaux best-effort)
  const aRows = attachmentsRows(s);
  const ppRows = payrollPiecesRows(s);
  if (o.includeJson) {
    put("07_Pieces/Attachments.json", JSON.stringify(s.attachments ?? [], null, 2));
    put("07_Pieces/PayrollAttachments.json", JSON.stringify(s.payrollAttachments ?? [], null, 2));
  }
  if (o.includeExcel) {
    put("07_Pieces/Attachments.xlsx", workbookBytes(aRows, "Pieces", `Pieces justificatives (metadonnees) — ${stamp}`));
    put("07_Pieces/PiecesPaie.xlsx", workbookBytes(ppRows, "PiecesPaie", `Pieces de paie (emargements, mises a disposition) — ${stamp}`));
  }
  if (o.includePdf && aRows.length)
    put("07_Pieces/Attachments.pdf", simpleTablePdf("Pieces justificatives", stamp, ["Salarie", "Nature", "Fichier", "Taille", "Depose le"], aRows.map((r) => [r.Salarie, r.Nature, r.Fichier, r.Taille, r.Depose_le])));

  // 07bis Caisse (journal des mouvements — montants vides = [À COMPLÉTER])
  const cmRows = cashMovementsRows(s);
  if (o.includeJson) put("07_Pieces/CaisseMouvements.json", JSON.stringify(s.cashMovements ?? [], null, 2));
  if (o.includeExcel) put("07_Pieces/CaisseMouvements.xlsx", workbookBytes(cmRows, "Caisse", `Journal des mouvements de caisse (montant vide = [À COMPLÉTER]) — ${stamp}`));

  // 08 Non-déclarés (suivi interne — étanche BDS/livre/écritures, rappelé dans le README)
  // La fiche porte la période EXACTE (ex. du 20/09/2026 au 03/10/2026) : on l'exporte telle quelle,
  // jamais comme « les deux quinzaines de 10/2026 ». Le rattachement 10/2026-Q1 reste affiché à part.
  const ndRows = nonDeclaresRows(s);
  if (o.includeJson) put("08_NonDeclares/Versements.json", JSON.stringify(s.nonDeclarePayments ?? [], null, 2));
  if (o.includeExcel) put("08_NonDeclares/Versements.xlsx", workbookBytes(ndRows, "Versements", `Versements internes non-declares — periode fiche exacte + rattachement (INTERNE — SANS VALEUR CNSS) — ${stamp}`));
  if (o.includePdf && ndRows.length)
    put("08_NonDeclares/Versements.pdf", simpleTablePdf("Versements non-declares (interne)", stamp, ["Salarie", "Rattachement", "PeriodeFiche", "Jours", "BrutVerse", "NetVerse", "Mode"], ndRows.map((r) => [r.Salarie, r.Rattachement, r.PeriodeFiche, r.Jours, r.BrutVerse, r.NetVerse, r.Mode])));

  // 09 Risques (référentiel local + plans d'action + instantanés)
  if (o.includeJson) {
    put("09_Risques/RisquesLocaux.json", JSON.stringify(s.customRisks ?? [], null, 2));
    put("09_Risques/PlansAction.json", JSON.stringify(s.riskActions ?? [], null, 2));
    put("09_Risques/Instantanes.json", JSON.stringify(s.riskSnapshots ?? [], null, 2));
  }
  if (o.includeExcel) {
    put("09_Risques/PlansAction.xlsx", workbookBytes((s.riskActions ?? []).map((r) => ({ Societe: s.firms.find((f) => f.id === r.firm_id)?.name ?? r.firm_id, Risque: r.risk_ref, Action: r.action, Responsable: r.owner, Echeance: r.due, Statut: r.status, Avancement: r.progress })), "PlansAction", `Plans de traitement des risques — ${stamp}`));
  }

  if (o.includeBinaries) {
    const wanted: { id: string; filename: string }[] = [
      ...(s.attachments ?? []).map((a) => ({ id: a.id, filename: a.filename })),
      ...(s.payrollAttachments ?? []).map((p) => ({ id: p.id, filename: p.filename })),
      ...(s.docGenerations ?? []).filter((d) => d.archive).map((d) => ({ id: d.id, filename: d.archive!.filename })),
    ];
    let present: Set<string> = new Set();
    try {
      present = await localBinaryIds();
    } catch {
      present = new Set();
    }
    for (const w of wanted) {
      if (!present.has(w.id)) {
        manifest.missingBinaries.push({ id: w.id, filename: w.filename, reason: "absent de ce poste (depose ailleurs ou purge)" });
        continue;
      }
      try {
        const found = await getBinary(w.id);
        if (!found) {
          manifest.missingBinaries.push({ id: w.id, filename: w.filename, reason: "illisible sur ce poste" });
          continue;
        }
        const buf = new Uint8Array(await found.blob.arrayBuffer());
        const safe = sanitizeFilePart(w.filename.replace(/\.[a-zA-Z0-9]+$/, "")) + "_" + w.id.slice(-6);
        const ext = (w.filename.split(".").pop() ?? "bin").slice(0, 5).replace(/[^a-zA-Z0-9]/g, "");
        put(`07_Pieces/Fichiers/${safe}.${ext}`, buf);
      } catch (e) {
        manifest.missingBinaries.push({ id: w.id, filename: w.filename, reason: `erreur lecture : ${(e as Error).message}` });
      }
    }
    if (!wanted.length) manifest.notes.push("Aucun binaire a embarquer (aucune piece, ni archive sur le perimetre).");
  }

  // Utilisateurs (optionnel, hashes uniquement — jamais de clair dans l'app)
  if (o.includeUsers) {
    put("06_Documents/Utilisateurs.json", JSON.stringify(s.users ?? [], null, 2));
    if (o.includeExcel)
      put(
        "06_Documents/Utilisateurs.xlsx",
        workbookBytes((s.users ?? []).map((u) => ({ Identifiant: u.username, Nom: u.full_name ?? "", Role: u.role, Societe: u.firm_id ?? "toutes", Actif: u.is_active ? "oui" : "non" })), "Utilisateurs", `Comptes (sans mot de passe) — ${stamp}`),
      );
  }

  // 99 Brut (restauration)
  if (o.includeRaw) {
    const raw: AppState = o.includeUsers ? s : { ...s, users: [] };
    put("99_Brut/AppState.json", JSON.stringify(raw, null, 2));
  }

  put("00_Lisez-moi/manifest.json", JSON.stringify(manifest, null, 2));
  put("00_Lisez-moi/README.txt", readmeText(manifest));

  const out = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
  return { blob: out, filename: `${base}.zip`, manifest };
}
