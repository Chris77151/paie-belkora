/**
 * Fiche d'évaluation VIERGE des risques — export (XLSX imprimable), import avec
 * analyse automatique et classification automatique.
 *
 * - Export : un classeur à 2 onglets (« Evaluation » à remplir, 12 lignes vierges,
 *   + « Notice » rappelant les échelles 1-5 et les nomenclatures fermées).
 * - Import : lecture du XLSX rempli (manuel ou numérique), validation ligne par
 *   ligne SANS RIEN INVENTER (valeur hors référentiel = erreur bloquante, jamais
 *   corrigée en silence), puis classification automatique (score = P × I,
 *   niveau = levelOf, traitement vs appétence) pour alimenter la cartographie
 *   (CustomRisk + RiskAction éventuelle).
 *
 * Moteurs PURS testables + fines enveloppes DOM (téléchargement / lecture fichier).
 */
import * as XLSX from "xlsx";
import type { CustomRisk, CustomRiskControl, RiskAction, RiskHorizon } from "@/data/types";
import {
  CATEGORY_LABEL,
  CONTROL_TYPE_LABEL,
  AUTOMATION_LABEL,
  STEP_LABEL,
  type RiskCategory,
  type RiskStep,
} from "./risk-engine";
import { DEFAULT_APPETITE, IMPACT_SCALE, LEVEL_LABEL, LIKELIHOOD_SCALE, levelOf } from "./risk-params";

export const EVAL_IO_SHEET = "Evaluation";
export const EVAL_NOTICE_SHEET = "Notice";
export const EVAL_TEMPLATE_ROWS = 12;

export const HORIZON_LABEL: Record<RiskHorizon, string> = {
  CT: "Court terme (≤ 1 mois)",
  MT: "Moyen terme (≤ 6 mois)",
  LT: "Long terme (> 6 mois)",
};

/** Horizon déduit d'une échéance du plan 2.4 (immediat/1mois → CT, 3/6mois → MT). */
export function horizonOfEvalEcheance(e: "immediat" | "1mois" | "3mois" | "6mois"): RiskHorizon {
  return e === "immediat" || e === "1mois" ? "CT" : "MT";
}

/* ---------------- Gabarit vierge ---------------- */

/** Colonnes du gabarit, dans l'ordre. */
export const EVAL_TEMPLATE_COLUMNS = [
  "Ref (vide = auto)",
  "Étape (code ou libellé)",
  "Catégorie (code ou libellé)",
  "Événement ([cause] → [événement] → [conséquence])",
  "Base normative",
  "P brut (1-5)",
  "I brut (1-5)",
  "Contrôle 1 (libellé)",
  "Type 1 (Préventif/Détectif/Correctif)",
  "Mise en œuvre 1 (Automatique/Semi/Manuel)",
  "Force 1 (Fort/Moyen/Faible)",
  "Preuve 1 (texte ; vide = non prouvé)",
  "Contrôle 2 (libellé ; vide = aucun)",
  "Type 2",
  "Mise en œuvre 2",
  "Force 2",
  "Preuve 2",
  "Responsable suivi (vide = sans action créée)",
  "Horizon (CT/MT/LT ; vide = MT)",
  "Échéance (AAAA-MM-JJ ; vide = sans action créée)",
  "Notes",
];

/** Construit le classeur vierge (sans écrire sur disque) — testable hors navigateur. */
export function workbookEvaluationTemplate(): Uint8Array {
  const wb = XLSX.utils.book_new();
  const title = "FICHE D'ÉVALUATION DES RISQUES — PROCESSUS PAIE (vierge)";
  const sub = "Une ligne = un risque, coté à dispositif NUL. Remplir manuellement ou numériquement, puis l'importer dans le volet Cartographie (analyse + classification automatiques).";
  const rows: (string | number)[][] = [[title], [sub], [], EVAL_TEMPLATE_COLUMNS];
  for (let i = 0; i < EVAL_TEMPLATE_ROWS; i += 1) rows.push([]);
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const LAST = EVAL_TEMPLATE_COLUMNS.length - 1;
  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: LAST } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: LAST } },
  ];
  ws["!cols"] = [
    { wch: 12 }, { wch: 24 }, { wch: 22 }, { wch: 70 }, { wch: 28 },
    { wch: 10 }, { wch: 10 }, { wch: 40 }, { wch: 14 }, { wch: 18 },
    { wch: 12 }, { wch: 40 }, { wch: 40 }, { wch: 14 }, { wch: 18 },
    { wch: 12 }, { wch: 40 }, { wch: 24 }, { wch: 14 }, { wch: 14 }, { wch: 30 },
  ];
  ws["!rows"] = [{ hpt: 20 }, { hpt: 30 }];
  for (let i = 0; i < EVAL_TEMPLATE_ROWS; i += 1) ws["!rows"].push({ hpt: 28 });
  ws["!autofilter"] = { ref: `A4:${XLSX.utils.encode_cell({ r: 3 + EVAL_TEMPLATE_ROWS, c: LAST })}` };
  ws["!freeze"] = { xSplit: 0, ySplit: 4, topLeftCell: "A5", activePane: "bottomRight", state: "frozen" };
  XLSX.utils.book_append_sheet(wb, ws, EVAL_IO_SHEET);

  const notice: (string | number)[][] = [
    ["NOTICE — nomenclatures fermées (toute autre valeur sera refusée à l'import)"],
    [],
    ["Probabilité brute (P)"],
    ...LIKELIHOOD_SCALE.map((x) => [x.value, `${x.label} — ${x.anchor}`]),
    [],
    ["Impact brut (I)"],
    ...IMPACT_SCALE.map((x) => [x.value, `${x.label} — ${x.anchor}`]),
    [],
    ["Étapes (code ou libellé acceptés)"],
    ...Object.entries(STEP_LABEL).map(([k, v]) => [k, v]),
    [],
    ["Catégories (code ou libellé acceptés)"],
    ...Object.entries(CATEGORY_LABEL).map(([k, v]) => [k, v]),
    [],
    ["Types de contrôle", "Préventif = abat la PROBABILITÉ ; Détectif / Correctif = abattent l'IMPACT"],
    ["Mise en œuvre", "Automatique (×1,00) · Semi-automatique (×0,75) · Manuel (×0,50)"],
    ["Force", "Fort = bloquant (1,5) · Moyen = systématique (1,0) · Faible = ponctuel (0,5)"],
    ["Horizon", "CT = court terme (≤ 1 mois) · MT = moyen terme (≤ 6 mois) · LT = long terme (> 6 mois)"],
    ["Règle d'or", "Le résiduel se CALCULE (jamais saisi) : un contrôle non prouvé (preuve vide) n'abat rien."],
  ];
  const wsN = XLSX.utils.aoa_to_sheet(notice);
  wsN["!cols"] = [{ wch: 34 }, { wch: 110 }];
  XLSX.utils.book_append_sheet(wb, wsN, EVAL_NOTICE_SHEET);

  const raw = XLSX.write(wb, { bookType: "xlsx", type: "array" }) as unknown as ArrayBuffer | Uint8Array;
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer);
}

export function evaluationTemplateFileName(): string {
  return "Fiche_Evaluation_Risques_VIERGE.xlsx";
}

/** Télécharge le gabarit vierge (navigateur). */
export function downloadEvaluationTemplate(): void {
  const bytes = workbookEvaluationTemplate();
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = evaluationTemplateFileName();
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---------------- Résolution des nomenclatures (code OU libellé FR) ---------------- */

function norm(s: unknown): string {
  return String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function resolveIn<T extends string>(value: unknown, labels: Record<T, string>): T | null {
  const v = norm(value);
  if (!v) return null;
  for (const k of Object.keys(labels) as T[]) {
    if (v === k.toLowerCase() || v === norm(labels[k])) return k;
  }
  return null;
}

/* ---------------- Analyse automatique (PUR) ---------------- */

export interface EvalDraftControl {
  label: string;
  type: "preventif" | "detectif" | "correctif";
  automation: "automatique" | "semi" | "manuel";
  strength: "fort" | "moyen" | "faible";
  /** Texte de preuve ; vide = contrôle NON prouvé (n'abat rien). */
  evidence: string;
}

export interface EvalDraftRow {
  /** Ligne du tableur (1 = première ligne de données) pour le rapport d'erreurs. */
  line: number;
  step: RiskStep;
  category: RiskCategory;
  event: string;
  basis: string;
  grossLikelihood: number;
  grossImpact: number;
  controls: EvalDraftControl[];
  owner: string;
  horizon: RiskHorizon;
  due: string;
  notes: string;
}

export interface EvalAnalysis {
  rows: EvalDraftRow[];
  errors: { line: number; message: string }[];
}

const INT15 = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").trim().replace(",", "."));
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Analyse les lignes du tableur rempli (première ligne = en-tête, ignorée).
 * Chaque ligne est VALIDÉE ; toute anomalie est une erreur avec n° de ligne —
 * jamais une correction silencieuse, jamais une valeur inventée.
 */
export function parseEvaluationAoA(aoa: (string | number | boolean | null | undefined)[][]): EvalAnalysis {
  const rows: EvalDraftRow[] = [];
  const errors: { line: number; message: string }[] = [];
  // Ligne 0 = en-tête.
  for (let i = 1; i < aoa.length; i += 1) {
    const line = i; // 1 = première ligne de données sous l'en-tête
    const c = (k: number): string => String(aoa[i]?.[k] ?? "").trim();
    const isEmpty = aoa[i]?.every((x) => String(x ?? "").trim() === "") ?? true;
    if (isEmpty) continue;

    const event = c(3);
    if (event.length < 6) {
      errors.push({ line, message: "Événement manquant ou trop court (formuler [cause] → [événement] → [conséquence])." });
      continue;
    }
    const step = resolveIn(c(1), STEP_LABEL);
    if (!step) {
      errors.push({ line, message: `Étape inconnue « ${c(1)} » (voir onglet Notice).` });
      continue;
    }
    const category = resolveIn(c(2), CATEGORY_LABEL) as RiskCategory | null;
    if (!category) {
      errors.push({ line, message: `Catégorie inconnue « ${c(2)} » (voir onglet Notice).` });
      continue;
    }
    const p = INT15(aoa[i]?.[5]);
    const ii = INT15(aoa[i]?.[6]);
    if (p == null || ii == null) {
      errors.push({ line, message: "P brut et I brut doivent être des entiers de 1 à 5." });
      continue;
    }
    const controls: EvalDraftControl[] = [];
    let ctlError: string | null = null;
    const ctlCols: [number, number, number, number, number][] = [[7, 8, 9, 10, 11], [12, 13, 14, 15, 16]];
    for (const [lc, tc, ac, sc, pc] of ctlCols) {
      const label = c(lc);
      if (!label) continue;
      const type = resolveIn(c(tc) || "Détectif", CONTROL_TYPE_LABEL);
      const automation = resolveIn(c(ac) || "Manuel", AUTOMATION_LABEL);
      const strengthRaw = norm(c(sc) || "moyen");
      const strength = (["fort", "moyen", "faible"] as const).find((x) => x === strengthRaw || norm({ fort: "Fort", moyen: "Moyen", faible: "Faible" }[x]) === strengthRaw) ?? null;
      if (!type || !automation || !strength) {
        ctlError = `Contrôle « ${label} » : type, mise en œuvre ou force inconnu(e) (voir Notice).`;
        break;
      }
      controls.push({ label, type, automation, strength, evidence: c(pc) });
    }
    if (ctlError) {
      errors.push({ line, message: ctlError });
      continue;
    }
    const horizonRaw = norm(c(18) || "MT").toUpperCase();
    if (!["CT", "MT", "LT"].includes(horizonRaw)) {
      errors.push({ line, message: `Horizon « ${c(18)} » inconnu (CT, MT ou LT).` });
      continue;
    }
    const due = c(19);
    if (due && !ISO_DATE.test(due)) {
      errors.push({ line, message: `Échéance « ${due} » : format AAAA-MM-JJ exigé.` });
      continue;
    }
    rows.push({
      line,
      step,
      category,
      event,
      basis: c(4),
      grossLikelihood: p,
      grossImpact: ii,
      controls,
      owner: c(17),
      horizon: horizonRaw as RiskHorizon,
      due,
      notes: c(20),
    });
  }
  return { rows, errors };
}

/* ---------------- Classification automatique (PUR) ---------------- */

export interface EvalClassified extends EvalDraftRow {
  score: number;
  level: keyof typeof LEVEL_LABEL;
  /** Proposition vs appétence : au-dessus → « Réduire », sinon « Accepter ». */
  treatment: "Réduire" | "Accepter";
}

/** Score + niveau + traitement proposé. Le niveau vient de `levelOf` (SOURCE UNIQUE). */
export function classifyEvalRow(row: EvalDraftRow, appetite: number = DEFAULT_APPETITE): EvalClassified {
  const score = row.grossLikelihood * row.grossImpact;
  return { ...row, score, level: levelOf(score), treatment: score > appetite ? "Réduire" : "Accepter" };
}

/** Lit un classeur XLSX (ArrayBuffer) et l'analyse : 1re feuille, 1re ligne = en-tête. */
export function readEvaluationWorkbook(buf: ArrayBuffer): EvalAnalysis {
  const wb = XLSX.read(buf, { type: "array" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return { rows: [], errors: [{ line: 0, message: "Classeur vide ou illisible." }] };
  const aoa = XLSX.utils.sheet_to_json<(string | number)[]>(ws, { header: 1, defval: "" }) as (string | number)[][];
  return parseEvaluationAoA(aoa);
}

/* ---------------- Matérialisation vers le store ---------------- */

/** Fabrique un CustomRisk depuis une ligne classée (ref fournie par l'appelant). */
export function customRiskFromEval(
  row: EvalClassified,
  args: { id: string; firm_id: string; ref: string; created_by?: string },
): CustomRisk {
  const controls: CustomRiskControl[] = row.controls.map((c, i) => ({
    id: `${args.id}-ctl${i + 1}`,
    label: c.label,
    type: c.type,
    automation: c.automation,
    strength: c.strength,
    proven: c.evidence.trim().length > 0,
    evidence: c.evidence.trim() || undefined,
  }));
  return {
    id: args.id,
    firm_id: args.firm_id,
    ref: args.ref,
    step: row.step,
    category: row.category,
    event: row.event,
    basis: row.basis,
    grossLikelihood: row.grossLikelihood,
    grossImpact: row.grossImpact,
    controls,
    created_at: new Date().toISOString(),
    created_by: args.created_by,
  };
}

/** Fabrique une RiskAction de suivi quand responsable + échéance sont renseignés. */
export function riskActionFromEval(
  row: EvalClassified,
  args: { id: string; firm_id: string; risk_ref: string },
): RiskAction | null {
  if (!row.owner.trim() || !row.due) return null;
  return {
    id: args.id,
    firm_id: args.firm_id,
    risk_ref: args.risk_ref,
    action: `Suivi et traitement — ${row.event.slice(0, 120)}`,
    owner: row.owner.trim(),
    due: row.due,
    horizon: row.horizon,
    status: "a_lancer",
    progress: 0,
    notes: row.notes || undefined,
    created_at: new Date().toISOString(),
  };
}
