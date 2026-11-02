/**
 * FORMULAIRE MANUEL SALARIÉ — moteur pur FR/AR (source unique).
 *
 * Couvre le recueil manuel des informations salarié : identité, situation familiale
 * et personnes à charge (détail du compteur `dependents`), coordonnées dont les
 * DEUX e-mails (personnel / professionnel), emploi/contrat, paie/banque.
 *
 * Trois rendus VIERGES partagent ce module :
 *  - Excel (.xlsx) : ENTIÈREMENT bilingue FR + AR (script arabe natif, 3 feuilles
 *    NOTICE / SALARIES / PERSONNES_A_CHARGE) — support de saisie de référence ;
 *  - HTML imprimable : ENTIÈREMENT bilingue FR + AR, RTL (police système arabe),
 *    à imprimer → PDF via le navigateur (l'arabe y est fidèle) ;
 *  - PDF jsPDF : français uniquement (les polices standard jsPDF WinAnsi ne
 *    portent pas l'écriture arabe ; aucune translittération latine affichée).
 *    Cartouche systématique vers l'Excel et le HTML pour l'arabe script.
 *
 * Fiche de COLLECTE uniquement : aucune mention CNDP ni autorisation de
 * traitement n'y figure — le consentement CNDP vit sur sa fiche spéciale
 * (familles CNDP-PTG / CNDP-VID, page CNDP).
 *
 * Import : `parseManualFormWorkbook()` lit un classeur REMPLI (même structure),
 * valide chaque cellule (CIN, CNSS 9 chiffres, RIB 24 chiffres, e-mails, dates,
 * énumérés, salaire vs SMIG/SMAG, cohérence dependents ↔ détail) et produit un
 * RAPPORT D'ANALYSE (erreurs bloquantes / alertes / stats) + des `Employee`
 * prêts pour `mergeEmployees`. RIEN n'est inventé : vide = absent, jamais deviné.
 *
 * Données de collecte RH/paie uniquement (bulletins, contact, urgence).
 */

import * as XLSX from "xlsx";
import type { Employee, EmployeeDependent, Firm } from "@/data/types";
import { isValidEmail, normalizeEmail } from "./email-utils";
import { isValidEmployeeCnss, normalizeCnss } from "./cnss-utils";
import {
  FAMILY_V_CODE,
  FORM_CSS,
  coverHtml,
  footerHtml,
  signaturesHtml,
} from "./form-print-kit";

export { FAMILY_V_CODE };

export const MANUAL_FORM_VERSION = "FICHE-v2026.03-FR-AR";
export const MANUAL_SHEET_SALARIES = "SALARIES";
export const MANUAL_SHEET_DEPENDENTS = "PERSONNES_A_CHARGE";
export const MANUAL_SHEET_NOTICE = "NOTICE";

/* ------------------------------------------------------------------ colonnes ------------------------------------------------------------------ */

/** Définition d'une colonne du formulaire (source unique FR/AR). */
export interface ManualColumn {
  /** Clé technique (mappée vers `Employee`). */
  key: string;
  /** En-tête français (ligne 1 Excel). */
  fr: string;
  /** En-tête arabe MSA (ligne 2 Excel, script arabe natif). */
  ar: string;
  /** Translitération historique (conservée pour compatibilité, NON affichée). */
  arLat?: string;
  /** Rubrique A–G. */
  section: string;
  /** Obligatoire pour créer la fiche ? */
  required: boolean;
  /** Exemple affiché en NOTICE. */
  example: string;
  /** Liste fermée (menu déroulant). */
  list?: string[];
}

export const MANUAL_COLUMNS: ManualColumn[] = [
  { key: "matricule", fr: "Matricule (réservé paie)", ar: "رقم التسجيل (خاص بالمصلحة)", arLat: "raqm at-tasjil", section: "A", required: false, example: "—" },
  { key: "last_name", fr: "Nom *", ar: "الاسم العائلي *", arLat: "al-ism al-3aili", section: "A", required: true, example: "EL FASSI" },
  { key: "first_name", fr: "Prénom *", ar: "الاسم الشخصي *", arLat: "al-ism ash-shakhsi", section: "A", required: true, example: "Yasmine" },
  { key: "birth_date", fr: "Naissance (AAAA-MM-JJ) *", ar: "تاريخ الازدياد (سنة-شهر-يوم) *", arLat: "tarikh al-izdiyad", section: "A", required: true, example: "1995-03-14" },
  { key: "birth_place", fr: "Lieu de naissance", ar: "مكان الازدياد", arLat: "makan al-izdiyad", section: "A", required: false, example: "Kénitra" },
  { key: "nationality", fr: "Nationalité", ar: "الجنسية", arLat: "al-jinsiyya", section: "A", required: false, example: "Marocaine" },
  { key: "gender", fr: "Sexe (M/F)", ar: "الجنس (ذكر/أنثى)", arLat: "al-jins M/F", section: "A", required: false, example: "F", list: ["M", "F"] },
  { key: "cin", fr: "CIN", ar: "بطاقة التعريف الوطنية", arLat: "bitaqat at-ta3rif", section: "A", required: false, example: "K123456" },
  { key: "cnss_number", fr: "N° CNSS (9 chiffres)", ar: "رقم الضمان الاجتماعي (9 أرقام)", arLat: "raqm ad-daman al-ijtima3i", section: "A", required: false, example: "123456789" },
  { key: "marital_status", fr: "Situation (célibataire/marié/divorcé/veuf)", ar: "الحالة العائلية (أعزب/متزوج/مطلق/أرمل)", arLat: "al-hala al-3ailiyya", section: "B", required: false, example: "marié", list: ["célibataire", "marié", "divorcé", "veuf"] },
  { key: "spouse_name", fr: "Conjoint (nom)", ar: "اسم الزوج(ة)", arLat: "ism az-zawj(a)", section: "B", required: false, example: "" },
  { key: "dependents", fr: "Déductions IR (nombre) *", ar: "عدد الخصومات الضريبية *", arLat: "3adad al-khusumat", section: "B", required: true, example: "2" },
  { key: "hire_date", fr: "Embauche (AAAA-MM-JJ) *", ar: "تاريخ التشغيل *", arLat: "tarikh at-tashghil", section: "D", required: true, example: "2024-05-02" },
  { key: "contract_type", fr: "Contrat (CDI/CDD/ANAPEC/Interim/Stagiaire) *", ar: "نوع العقد *", arLat: "naw3 al-3aqd", section: "D", required: true, example: "CDI", list: ["CDI", "CDD", "ANAPEC", "Interim", "Stagiaire"] },
  { key: "contract_end", fr: "Fin CDD (AAAA-MM-JJ)", ar: "نهاية العقد المحدد المدة", arLat: "nihayat al-3aqd", section: "D", required: false, example: "" },
  { key: "position", fr: "Poste / Emploi", ar: "المنصب / المهنة", arLat: "al-mansib", section: "D", required: false, example: "Ouvrier" },
  { key: "site", fr: "Site / Chantier", ar: "الموقع / الورش", arLat: "al-mawqi3", section: "D", required: false, example: "Sidi Yahya" },
  { key: "monthly_salary", fr: "Salaire mensuel brut (DH) *", ar: "الأجر الشهري الإجمالي (درهم) *", arLat: "al-ajr ash-shahri", section: "D", required: true, example: "3500" },
  { key: "monthly_hours", fr: "Heures mensuelles", ar: "الساعات الشهرية", arLat: "as-sa3at ash-shahriyya", section: "D", required: false, example: "191" },
  { key: "seniority_bonus", fr: "Prime ancienneté (oui/non)", ar: "علاوة الأقدمية (نعم/لا)", arLat: "3alawat al-aqdamiyya", section: "D", required: false, example: "oui", list: ["oui", "non"] },
  { key: "cnss_exemption", fr: "Exonération (droit commun/stage/patronale)", ar: "الإعفاء (عام/تدريب/مشغل)", arLat: "al-i3fa", section: "D", required: false, example: "droit commun", list: ["droit commun", "stage", "patronale"] },
  { key: "payment_mode", fr: "Règlement (virement/cheque/especes)", ar: "طريقة الأداء (تحويل/شيك/نقدا)", arLat: "tariqat al-ada", section: "E", required: false, example: "virement", list: ["virement", "cheque", "especes"] },
  { key: "bank_rib", fr: "RIB (24 chiffres)", ar: "الحساب البنكي (24 رقما)", arLat: "al-hisab al-banki", section: "E", required: false, example: "" },
  { key: "phone", fr: "Tél personnel (GSM)", ar: "هاتف الأجير", arLat: "hatif al-ajir", section: "C", required: false, example: "06XXXXXXXX" },
  { key: "personal_email", fr: "E-mail PERSONNEL (souvent Gmail)", ar: "البريد الإلكتروني الشخصي", arLat: "al-barid ash-shakhsi", section: "C", required: false, example: "prenom.nom@gmail.com" },
  { key: "work_email", fr: "E-mail PROFESSIONNEL (bulletins)", ar: "البريد الإلكتروني المهني", arLat: "al-barid al-mihani", section: "C", required: false, example: "prenom.nom@pepinierebelkora.com" },
  { key: "address", fr: "Adresse", ar: "العنوان", arLat: "al-3unwan", section: "C", required: false, example: "" },
  { key: "city", fr: "Ville", ar: "المدينة", arLat: "al-madina", section: "C", required: false, example: "Kénitra" },
  { key: "emergency_contact", fr: "Contact urgence (nom + lien)", ar: "جهة الاتصال في حالة الطوارئ", arLat: "jihat al-ittisal", section: "C", required: false, example: "Fatima — épouse" },
  { key: "emergency_phone", fr: "Tél urgence", ar: "هاتف الطوارئ", arLat: "hatif at-tawari", section: "C", required: false, example: "06XXXXXXXX" },
  { key: "hazardous_site", fr: "Site dangereux (oui/non)", ar: "موقع خطير (نعم/لا)", arLat: "mawqi3 khatir", section: "D", required: false, example: "non", list: ["oui", "non"] },
];

export const MANUAL_DEPENDENT_COLUMNS: ManualColumn[] = [
  { key: "ref", fr: "Salarié (NOM Prénom ou Matricule) *", ar: "الأجير (الاسم أو الرقم) *", arLat: "al-ajir", section: "B", required: true, example: "EL FASSI Yasmine" },
  { key: "full_name", fr: "Ayant droit (nom et prénom) *", ar: "اسم المستحق *", arLat: "ism al-mustahiqq", section: "B", required: true, example: "EL FASSI Adam" },
  { key: "link", fr: "Lien (conjoint/enfant/parent/autre) *", ar: "صلة القرابة *", arLat: "silat al-qaraba", section: "B", required: true, example: "enfant", list: ["conjoint", "enfant", "parent", "autre"] },
  { key: "birth_date", fr: "Naissance (AAAA-MM-JJ)", ar: "تاريخ الازدياد", arLat: "tarikh al-izdiyad", section: "B", required: false, example: "2020-06-01" },
  { key: "fiscally_dependent", fr: "À charge fiscale (oui/non) *", ar: "على عاتق الأجير ضريبيا (نعم/لا) *", arLat: "3ala 3atiq al-ajir", section: "B", required: true, example: "oui", list: ["oui", "non"] },
];

/* ------------------------------------------------------------------ validation ------------------------------------------------------------------ */

export type IssueSeverity = "error" | "warning";
export interface ManualIssue {
  sheet: string;
  row: number; // n° de ligne Excel (1-based, en-têtes inclus)
  column: string; // clé technique
  value: string;
  severity: IssueSeverity;
  messageFr: string;
  messageAr: string;
}

export interface ParsedDependentRow {
  ref: string;
  dependent: EmployeeDependent;
  row: number;
}

export interface ParsedEmployeeRow {
  row: number;
  data: Record<string, string>;
  employee: Omit<Employee, "id" | "firm_id"> & { id?: string; firm_id?: string };
  dependents: EmployeeDependent[];
}

/** JJ/MM/AAAA ou AAAA-MM-JJ → ISO, sinon null. Tolère espaces et « / », « . ». */
export function normalizeDateFr(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    const y = +m[1]; const mo = +m[2]; const d = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1900 || y > 2100) return null;
    return `${m[1].padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/.exec(s);
  if (m) {
    const d = +m[1]; const mo = +m[2]; const y = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1900 || y > 2100) return null;
    return `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  return null;
}

/** CIN marocain : 1-2 lettres + 5-7 chiffres (espaces/tirets tolérés). Vide = absent (jugé ailleurs). */
export function isPlausibleCin(raw: unknown): boolean {
  const s = String(raw ?? "").trim().toUpperCase().replace(/[\s\-.]+/g, "");
  if (!s) return true;
  return /^[A-Z]{1,2}[0-9]{5,7}$/.test(s);
}

export function normalizeCin(raw: unknown): string {
  return String(raw ?? "").trim().toUpperCase().replace(/[\s\-.]+/g, "");
}

/** RIB Maroc : 24 chiffres (espaces tolérées). Vide = absent. */
export function isPlausibleRib(raw: unknown): boolean {
  const s = String(raw ?? "").trim().replace(/[\s.\-]+/g, "");
  if (!s) return true;
  return /^[0-9]{24}$/.test(s);
}

export function normalizeRib(raw: unknown): string {
  return String(raw ?? "").trim().replace(/[\s.\-]+/g, "");
}

/** GSM marocain : 06/07 + 8 chiffres, ou +212. Vide = absent. */
export function isPlausiblePhone(raw: unknown): boolean {
  const s = String(raw ?? "").trim().replace(/[\s.\-]+/g, "");
  if (!s) return true;
  return /^(0[67][0-9]{8}|\+212[67][0-9]{8})$/.test(s);
}

function ouiNon(raw: unknown, def: boolean): boolean {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return def;
  return ["oui", "نعم", "na3am", "o", "y", "yes", "1", "vrai", "true"].includes(s);
}

function parseEnum(raw: unknown, allowed: string[]): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const low = s.toLowerCase();
  // Translitérations arabes acceptées sans bloquer
  const arMap: Record<string, string> = {
    "متزوج": "marié", "أعزب": "célibataire", "مطلق": "divorcé", "أرمل": "veuf",
    "نعم": "oui", "لا": "non",
  };
  const mapped = arMap[s] ?? s;
  const found = allowed.find((a) => a.toLowerCase() === String(mapped).toLowerCase());
  return found ?? null;
}

export interface ManualParseResult {
  employees: ParsedEmployeeRow[];
  issues: ManualIssue[];
  stats: {
    rowsRead: number;
    rowsOk: number;
    rowsError: number;
    warnings: number;
    dependentsRead: number;
    dependentsLinked: number;
    dependentsOrphan: number;
  };
}

/**
 * Analyse un classeur REMPLI (même structure que le vierge) SANS écrire.
 * `legalMonthlyHours` sert le calcul taux horaire ← salaire mensuel (défaut 191).
 */
export function parseManualFormRows(
  salaryRows: Record<string, unknown>[],
  dependentRows: Record<string, unknown>[],
  opts?: { legalMonthlyHours?: number; smigMonthlyMin?: number; smagMonthlyMin?: number },
): ManualParseResult {
  const hours = opts?.legalMonthlyHours && opts.legalMonthlyHours > 0 ? opts.legalMonthlyHours : 191;
  const issues: ManualIssue[] = [];
  const employees: ParsedEmployeeRow[] = [];
  const seenMatricule = new Map<string, number>();
  const seenCin = new Map<string, number>();
  const seenName = new Map<string, number>();

  const err = (row: number, column: string, value: unknown, messageFr: string, messageAr: string) => {
    issues.push({ sheet: MANUAL_SHEET_SALARIES, row, column, value: String(value ?? ""), severity: "error", messageFr, messageAr });
  };
  const warn = (row: number, column: string, value: unknown, messageFr: string, messageAr: string) => {
    issues.push({ sheet: MANUAL_SHEET_SALARIES, row, column, value: String(value ?? ""), severity: "warning", messageFr, messageAr });
  };

  const sortKey = (s: string): string =>
    s.toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim().split(" ").filter(Boolean).sort().join(" ");

  salaryRows.forEach((r, idx) => {
    const excelRow = idx + 4; // 2 lignes d'en-tête + ligne 3 = vide/conseil
    const get = (k: string): string => String((r[k] ?? "") as string).trim();
    const lastName = get("last_name");
    const firstName = get("first_name");
    // Ligne vierge = TOUTES les cellules vides (pas seulement nom/matricule/CIN/tél) :
    // sinon une ligne remplie mais sans nom serait silencieusement ignorée au lieu d'être signalée.
    const anyValue = MANUAL_COLUMNS.some((c) => get(c.key) !== "");
    if (!anyValue) return; // ligne vierge ignorée silencieusement

    const data: Record<string, string> = {};
    for (const c of MANUAL_COLUMNS) data[c.key] = get(c.key);

    // — Champs obligatoires —
    if (!lastName) err(excelRow, "last_name", "", "Nom manquant (fiche rejetée).", "الاسم العائلي ناقص.");
    if (!firstName) err(excelRow, "first_name", "", "Prénom manquant (fiche rejetée).", "الاسم الشخصي ناقص.");
    const birthIso = normalizeDateFr(get("birth_date"));
    if (!get("birth_date")) err(excelRow, "birth_date", "", "Date de naissance manquante.", "تاريخ الازدياد ناقص.");
    else if (!birthIso) err(excelRow, "birth_date", get("birth_date"), "Naissance illisible (attendu AAAA-MM-JJ ou JJ/MM/AAAA).", "تاريخ الازدياد غير مقروء.");
    const hireIso = normalizeDateFr(get("hire_date"));
    if (!get("hire_date")) err(excelRow, "hire_date", "", "Date d'embauche manquante.", "تاريخ التشغيل ناقص.");
    else if (!hireIso) err(excelRow, "hire_date", get("hire_date"), "Embauche illisible (attendu AAAA-MM-JJ ou JJ/MM/AAAA).", "تاريخ التشغيل غير مقروء.");

    const contract = parseEnum(get("contract_type"), ["CDI", "CDD", "ANAPEC", "Interim", "Stagiaire"]);
    if (!get("contract_type")) err(excelRow, "contract_type", "", "Type de contrat manquant.", "نوع العقد ناقص.");
    else if (!contract) err(excelRow, "contract_type", get("contract_type"), "Contrat inconnu (CDI/CDD/ANAPEC/Interim/Stagiaire).", "نوع العقد غير معروف.");

    const salary = Number(String(get("monthly_salary")).replace(/\s/g, "").replace(",", "."));
    if (!get("monthly_salary")) err(excelRow, "monthly_salary", "", "Salaire mensuel manquant.", "الأجر الشهري ناقص.");
    else if (!Number.isFinite(salary) || salary <= 0) err(excelRow, "monthly_salary", get("monthly_salary"), "Salaire illisible ou ≤ 0.", "الأجر غير مقروء.");
    else {
      const mins = [opts?.smigMonthlyMin, opts?.smagMonthlyMin].filter((x): x is number => !!x && x > 0);
      if (mins.length && salary < Math.min(...mins) - 0.005) {
        warn(excelRow, "monthly_salary", get("monthly_salary"), `Salaire sous le minimum légal (${Math.min(...mins).toFixed(2)} DH) — à confirmer.`, "الأجر دون الحد الأدنى القانوني — يجب التأكد.");
      }
    }

    const depRaw = get("dependents");
    const depNum = depRaw === "" ? 0 : Number(depRaw);
    if (depRaw !== "" && (!Number.isInteger(depNum) || depNum < 0 || depNum > 6)) {
      err(excelRow, "dependents", depRaw, "Déductions IR : entier 0–6.", "الخصومات: عدد صحيح من 0 إلى 6.");
    }

    // — Formats (avertissements, jamais inventés) —
    if (get("cin") && !isPlausibleCin(get("cin"))) warn(excelRow, "cin", get("cin"), "CIN atypique (1-2 lettres + chiffres) — à vérifier.", "بطاقة التعريف غير معتادة — يجب التحقق.");
    if (get("cnss_number") && !isValidEmployeeCnss(get("cnss_number"))) {
      err(excelRow, "cnss_number", get("cnss_number"), "N° CNSS invalide : exactement 9 chiffres (ou vide).", "رقم الضمان غير صحيح: 9 أرقام بالضبط.");
    }
    if (get("bank_rib") && !isPlausibleRib(get("bank_rib"))) {
      err(excelRow, "bank_rib", get("bank_rib"), "RIB invalide : 24 chiffres (ou vide).", "الحساب البنكي غير صحيح: 24 رقما.");
    }
    if (get("phone") && !isPlausiblePhone(get("phone"))) warn(excelRow, "phone", get("phone"), "Téléphone atypique (attendu 06/07XXXXXXXX).", "الهاتف غير معتاد.");
    if (get("emergency_phone") && !isPlausiblePhone(get("emergency_phone"))) warn(excelRow, "emergency_phone", get("emergency_phone"), "Tél urgence atypique.", "هاتف الطوارئ غير معتاد.");
    for (const k of ["personal_email", "work_email"] as const) {
      const v = get(k);
      if (v && !isValidEmail(v)) err(excelRow, k, v, `E-mail ${k === "personal_email" ? "personnel" : "professionnel"} invalide.`, "البريد الإلكتروني غير صحيح.");
    }
    if (get("personal_email") && get("work_email") && normalizeEmail(get("personal_email")) === normalizeEmail(get("work_email"))) {
      warn(excelRow, "work_email", get("work_email"), "E-mail pro identique au personnel — à confirmer.", "البريد المهني مطابق للشخصي.");
    }
    const marital = get("marital_status") ? parseEnum(get("marital_status"), ["célibataire", "marié", "divorcé", "veuf"]) : null;
    if (get("marital_status") && !marital) warn(excelRow, "marital_status", get("marital_status"), "Situation inconnue (célibataire/marié/divorcé/veuf).", "الحالة العائلية غير معروفة.");
    if (contract === "CDD") {
      if (!get("contract_end")) warn(excelRow, "contract_end", "", "CDD sans fin prévue — à compléter.", "عقد محدد المدة دون نهاية.");
      else if (!normalizeDateFr(get("contract_end"))) err(excelRow, "contract_end", get("contract_end"), "Fin CDD illisible.", "نهاية العقد غير مقروءة.");
    }
    const gender = get("gender") ? parseEnum(get("gender"), ["M", "F"]) : null;
    if (get("gender") && !gender) warn(excelRow, "gender", get("gender"), "Sexe inconnu (M/F).", "الجنس غير معروف.");

    // — Doublons dans le fichier —
    const matKey = get("matricule").toLowerCase();
    if (matKey) {
      if (seenMatricule.has(matKey)) warn(excelRow, "matricule", get("matricule"), `Matricule déjà vu ligne ${seenMatricule.get(matKey)}.`, "رقم التسجيل مكرر.");
      else seenMatricule.set(matKey, excelRow);
    }
    const cinKey = normalizeCin(get("cin"));
    if (cinKey) {
      if (seenCin.has(cinKey)) warn(excelRow, "cin", get("cin"), `CIN déjà vu ligne ${seenCin.get(cinKey)} — homonyme possible.`, "بطاقة التعريف مكررة.");
      else seenCin.set(cinKey, excelRow);
    }
    const nameKey = `${lastName.toLowerCase()}::${firstName.toLowerCase()}`;
    if (lastName && firstName) {
      if (seenName.has(nameKey)) warn(excelRow, "last_name", `${lastName} ${firstName}`, `Nom déjà vu ligne ${seenName.get(nameKey)} — doublon possible.`, "الاسم مكرر.");
      else seenName.set(nameKey, excelRow);
    }

    const monthlyHours = Number(get("monthly_hours")) || hours;
    const hourly = Number.isFinite(salary) && salary > 0 && monthlyHours > 0 ? Math.round((salary / monthlyHours) * 1e6) / 1e6 : 0;
    const exemptionRaw = parseEnum(get("cnss_exemption"), ["droit commun", "stage", "patronale"]);
    const paymentRaw = parseEnum(get("payment_mode"), ["virement", "cheque", "especes"]);

    const employee: ParsedEmployeeRow["employee"] = {
      matricule: get("matricule") || undefined,
      last_name: lastName,
      first_name: firstName,
      birth_date: birthIso ?? undefined,
      birth_place: get("birth_place") || undefined,
      nationality: get("nationality") || undefined,
      gender: (gender as "M" | "F" | null) ?? undefined,
      cin: get("cin") ? normalizeCin(get("cin")) : undefined,
      cnss_number: get("cnss_number") ? normalizeCnss(get("cnss_number")) : undefined,
      marital_status: marital ?? (get("marital_status") || undefined),
      spouse_name: get("spouse_name") || undefined,
      dependents: Number.isInteger(depNum) && depNum >= 0 && depNum <= 6 ? depNum : 0,
      hire_date: hireIso ?? "",
      contract_type: (contract as Employee["contract_type"]) ?? "CDI",
      contract_end: normalizeDateFr(get("contract_end")) ?? undefined,
      position: get("position") || undefined,
      site: get("site") || undefined,
      base_hourly_rate: hourly,
      monthly_hours: Number.isFinite(monthlyHours) && monthlyHours > 0 ? monthlyHours : hours,
      seniority_bonus: get("seniority_bonus") ? ouiNon(get("seniority_bonus"), true) : undefined,
      cnss_exemption: exemptionRaw === "stage" ? "totale" : exemptionRaw === "patronale" ? "patronale" : undefined,
      payment_mode: (paymentRaw as Employee["payment_mode"] | null) ?? undefined,
      bank_rib: get("bank_rib") ? normalizeRib(get("bank_rib")) : undefined,
      phone: get("phone") || undefined,
      personal_email: get("personal_email") ? normalizeEmail(get("personal_email")) : undefined,
      work_email: get("work_email") ? normalizeEmail(get("work_email")) : undefined,
      address: get("address") || undefined,
      city: get("city") || undefined,
      emergency_contact: get("emergency_contact") || undefined,
      emergency_phone: get("emergency_phone") || undefined,
      hazardous_site: get("hazardous_site") ? ouiNon(get("hazardous_site"), false) : undefined,
      is_active: true,
      dependents_detail: [],
    };
    employees.push({ row: excelRow, data, employee, dependents: [] });
  });

  // — Personnes à charge : rattachement par matricule OU nom (insensible ordre/accents) —
  const byMat = new Map<string, ParsedEmployeeRow>();
  const byName = new Map<string, ParsedEmployeeRow>();
  for (const e of employees) {
    const m = (e.data["matricule"] ?? "").toLowerCase();
    if (m) byMat.set(m, e);
    const nk = sortKey(`${e.data["first_name"] ?? ""} ${e.data["last_name"] ?? ""}`);
    if (nk && !byName.has(nk)) byName.set(nk, e);
  }
  let dependentsRead = 0;
  let dependentsLinked = 0;
  let dependentsOrphan = 0;
  dependentRows.forEach((r, idx) => {
    const excelRow = idx + 4;
    const g = (k: string): string => String((r[k] ?? "") as string).trim();
    if (!g("full_name") && !g("ref")) return;
    dependentsRead += 1;
    const fisc = ouiNon(g("fiscally_dependent"), true);
    const dep: EmployeeDependent = {
      full_name: g("full_name"),
      link: parseEnum(g("link"), ["conjoint", "enfant", "parent", "autre"]) ?? g("link"),
      birth_date: normalizeDateFr(g("birth_date")) ?? undefined,
      fiscally_dependent: fisc,
    };
    if (!g("full_name") || !g("ref")) {
      issues.push({ sheet: MANUAL_SHEET_DEPENDENTS, row: excelRow, column: !g("ref") ? "ref" : "full_name", value: g("full_name") || g("ref"), severity: "error", messageFr: "Ayant droit sans salarié ni nom — ligne ignorée.", messageAr: "مستحق دون أجير — تم تجاهل السطر." });
      dependentsOrphan += 1;
      return;
    }
    const refRaw = g("ref").toLowerCase().trim();
    let target = byMat.get(refRaw);
    // Rapprochement insensible à l'ordre et aux accents (« EL FASSI Yasmine » ↔ « Yasmine EL FASSI »)
    if (!target) target = byName.get(sortKey(g("ref")));
    if (!target) {
      issues.push({ sheet: MANUAL_SHEET_DEPENDENTS, row: excelRow, column: "ref", value: g("ref"), severity: "warning", messageFr: `Ayant droit « ${g("full_name")} » : salarié « ${g("ref")} » introuvable — non rattaché.`, messageAr: "تعذر ربط المستحق بالأجير." });
      dependentsOrphan += 1;
      return;
    }
    target.dependents.push(dep);
    dependentsLinked += 1;
  });

  // — Cohérence compteur ↔ détail —
  for (const e of employees) {
    e.employee.dependents_detail = e.dependents;
    const counted = e.dependents.filter((d) => d.fiscally_dependent).length;
    const declared = e.employee.dependents;
    if (e.dependents.length > 0 && counted !== declared) {
      issues.push({
        sheet: MANUAL_SHEET_SALARIES, row: e.row, column: "dependents",
        value: String(declared), severity: "warning",
        messageFr: `Déductions déclarées (${declared}) ≠ lignes « à charge » (${counted}) — le compteur paie est conservé, détail joint.`,
        messageAr: "عدد الخصومات لا يطابق سطور المستحقين — تم الاحتفاظ بالعدد.",
      });
    }
  }

  const rowsError = new Set(issues.filter((i) => i.severity === "error").map((i) => `${i.sheet}:${i.row}`)).size;
  return {
    employees,
    issues,
    stats: {
      rowsRead: employees.length,
      rowsOk: employees.length - rowsError,
      rowsError,
      warnings: issues.filter((i) => i.severity === "warning").length,
      dependentsRead,
      dependentsLinked,
      dependentsOrphan,
    },
  };
}

/** Lit un ArrayBuffer .xlsx (SALARIES + PERSONNES_A_CHARGE, 2 lignes d'en-tête FR/AR). */
export function parseManualFormWorkbook(buf: ArrayBuffer, opts?: { legalMonthlyHours?: number; smigMonthlyMin?: number; smagMonthlyMin?: number }): ManualParseResult {
  const wb = XLSX.read(buf, { type: "array" });
  const wsS = wb.Sheets[MANUAL_SHEET_SALARIES] ?? wb.Sheets[wb.SheetNames[0]];
  const wsD = wb.Sheets[MANUAL_SHEET_DEPENDENTS];
  const salaryAoa = XLSX.utils.sheet_to_json<unknown[]>(wsS, { header: 1, defval: "" }) as unknown[][];
  const depAoa = wsD ? (XLSX.utils.sheet_to_json<unknown[]>(wsD, { header: 1, defval: "" }) as unknown[][]) : [];
  // Ligne 0 = FR, ligne 1 = AR, ligne 2 = formats/listes, ligne 3 = EXEMPLE (ignorée), données dès ligne 4 (index 4)
  const salaryRows = salaryAoa.slice(4)
    .filter((row) => !String(row[0] ?? "").startsWith("EXEMPLE"))
    .map((row) => {
      const o: Record<string, unknown> = {};
      MANUAL_COLUMNS.forEach((c, i) => { o[c.key] = row[i] ?? ""; });
      return o;
    });
  const depRows = depAoa.slice(3).map((row) => {
    const o: Record<string, unknown> = {};
    MANUAL_DEPENDENT_COLUMNS.forEach((c, i) => { o[c.key] = row[i] ?? ""; });
    return o;
  });
  return parseManualFormRows(salaryRows, depRows, opts);
}

/* ------------------------------------------------------------------ export vierge ------------------------------------------------------------------ */

function colWidths(): { wch: number }[] {
  return MANUAL_COLUMNS.map((c) => ({ wch: Math.max(16, Math.min(34, c.fr.length + 4)) }));
}

/** Construit le classeur VIERGE (aucune donnée personnelle). Testable hors navigateur. */
export function buildManualFormWorkbook(firm: Firm, emptyRows = 30): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  const notice: string[][] = [
    [`FICHE D’INFORMATION SALARIÉ — RECUEIL MANUEL FR/AR — ${firm.name} — ${MANUAL_FORM_VERSION}`],
    [`استمارة معلومات الأجير (فارغة — للتعبئة) — ${firm.name}`],
    [],
    ["Ce classeur est le formulaire vierge de collecte. Il ne contient aucune donnée personnelle."],
    [],
    ["Mode d'emploi / طريقة الاستعمال"],
    ["1. Une ligne = un salarié dans SALARIES. Champs * obligatoires.", "سطر واحد = أجير واحد. الخانات * إجبارية."],
    ["2. Dates au format AAAA-MM-JJ (ou JJ/MM/AAAA). CNSS = 9 chiffres, RIB = 24 chiffres.", "التواريخ بصيغة سنة-شهر-يوم. الضمان 9 أرقام، الحساب 24 رقما."],
    ["3. E-mail PERSONNEL (souvent Gmail) ≠ E-mail PROFESSIONNEL (bulletins PDF).", "البريد الشخصي يختلف عن المهني (الكشوفات)."],
    ["4. Personnes à charge : détail dans PERSONNES_A_CHARGE, nombre dans SALARIES.", "المستحقون بالتفصيل في ورقة خاصة، والعدد في ورقة الأجراء."],
    ["5. Ne rien inventer : case vide = à compléter plus tard (jamais de 0/« — » forcé).", "لا تخترع: الخانة الفارغة تعني لاحقا."],
    ["6. La ligne « EXEMPLE » montre le format attendu : elle est IGNORÉE à l'import (ne pas la supprimer, ne pas la remplir).", "سطر المثال للتوضيح فقط ولا يُستورد."],
    ["7. Renvoyer le fichier tel quel : l'application analyse puis propose l'import.", "أعد الملف كما هو: سيحلله التطبيق قبل الاستيراد."],
    ["8. Données de collecte : usage RH/paie uniquement (bulletins, contact, urgence).", "معطيات الجمع: للموارد البشرية والأجور فقط."],
    [],
    ["Mention d'exactitude à faire signer sur la version papier :", ""],
    ["« Je certifie l'exactitude des informations ci-dessus. »", "« أشهد بصحة المعلومات أعلاه. »"],
    [],
    ["Colonnes SALARIES (clé technique → libellé) :"],
    ...MANUAL_COLUMNS.map((c) => [`${c.key}`, `${c.fr} / ${c.ar} — ex. ${c.example}${c.list ? ` — liste: ${c.list.join("/")}` : ""}`]),
  ];
  const wsN = XLSX.utils.aoa_to_sheet(notice);
  wsN["!cols"] = [{ wch: 42 }, { wch: 90 }];
  XLSX.utils.book_append_sheet(wb, wsN, MANUAL_SHEET_NOTICE);

  const headFr = MANUAL_COLUMNS.map((c) => c.fr);
  const headAr = MANUAL_COLUMNS.map((c) => c.ar);
  const hintRow = MANUAL_COLUMNS.map((c) => [c.example, c.list ? `Liste : ${c.list.join(" / ")}` : "", c.required ? "OBLIGATOIRE" : "facultatif"].filter(Boolean).join(" — "));
  const exampleRow = MANUAL_COLUMNS.map((c) => `EXEMPLE — ${c.example}`);
  const aoa: string[][] = [headFr, headAr, hintRow, exampleRow];
  for (let i = 0; i < emptyRows; i++) aoa.push(MANUAL_COLUMNS.map(() => ""));
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = colWidths();
  ws["!freeze"] = { xSplit: 2, ySplit: 4, topLeftCell: "C5", activePane: "bottomRight", state: "frozen" };
  ws["!autofilter"] = { ref: `A4:${XLSX.utils.encode_cell({ r: 3, c: MANUAL_COLUMNS.length - 1 })}` };
  // Listes fermées (feuille LISTS + validations)
  const lists: string[][] = [["Listes fermées (ne pas modifier)"]];
  const listCols: Record<string, number> = {};
  MANUAL_COLUMNS.forEach((c) => {
    if (c.list) { listCols[c.key] = lists.length; lists.push([c.key, ...c.list]); }
  });
  const wsL = XLSX.utils.aoa_to_sheet(lists);
  XLSX.utils.book_append_sheet(wb, ws, MANUAL_SHEET_SALARIES);
  XLSX.utils.book_append_sheet(wb, wsL, "LISTS");

  const dHeadFr = MANUAL_DEPENDENT_COLUMNS.map((c) => c.fr);
  const dHeadAr = MANUAL_DEPENDENT_COLUMNS.map((c) => c.ar);
  const dAoa: string[][] = [dHeadFr, dHeadAr, MANUAL_DEPENDENT_COLUMNS.map(() => "")];
  for (let i = 0; i < 12; i++) dAoa.push(MANUAL_DEPENDENT_COLUMNS.map(() => ""));
  const wsD = XLSX.utils.aoa_to_sheet(dAoa);
  wsD["!cols"] = [{ wch: 30 }, { wch: 30 }, { wch: 26 }, { wch: 22 }, { wch: 28 }];
  wsD["!freeze"] = { xSplit: 0, ySplit: 3, topLeftCell: "A4", activePane: "bottomRight", state: "frozen" };
  XLSX.utils.book_append_sheet(wb, wsD, MANUAL_SHEET_DEPENDENTS);

  wb.Workbook = { ...(wb.Workbook ?? {}), Views: [{ RTL: false }] } as never;
  return wb;
}

export function manualFormFileName(firmId: string, ext: string): string {
  return `Fiche_Salaries_Manuel_FR-AR_${firmId}_${MANUAL_FORM_VERSION}.${ext}`;
}

/** Exporte le classeur vierge (téléchargement navigateur). */
export function exportManualFormXlsx(firm: Firm): void {
  const wb = buildManualFormWorkbook(firm);
  XLSX.writeFile(wb, manualFormFileName(firm.id, "xlsx"));
}

/* ------------------------------------------------------------------ HTML imprimable FR/AR ------------------------------------------------------------------ */

/** Échappe pour HTML. */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function vFieldHtml(c: ManualColumn): string {
  const meta = [
    c.example ? `Ex. : ${escH(c.example)}` : "",
    c.list ? `Valeurs : ${escH(c.list.join(" / "))}` : "",
  ].filter(Boolean).join(" — ");
  const badge = c.required
    ? `<span class="badge req">Obligatoire</span>`
    : `<span class="badge fac">Facultatif</span>`;
  return `<div class="fld"><div class="lbl"><span class="fr">${escH(c.fr)}${badge}</span>`
    + `<span class="ar" dir="rtl" lang="ar">${escH(c.ar)}</span>`
    + (meta ? `<span class="meta">${meta}</span>` : "")
    + `</div><div class="box"></div></div>`;
}

function escH(s: string): string {
  return esc(s);
}

/**
 * FICHE-V — fiche d’information VIERGE (famille V, collecte).
 * Papier bilingue FR + AR script, sections numérotées, chaque champ avec zone
 * de réponse, format, exemple et criticité. Impression via le navigateur
 * (le PDF du navigateur conserve l’arabe, contrairement à jsPDF).
 */
export function buildManualFormHtml(firm: Firm): string {
  const sections: { n: string; title: string; titleAr: string; cols: ManualColumn[] }[] = [
    { n: "A", title: "Identité", titleAr: "الهوية", cols: MANUAL_COLUMNS.filter((c) => c.section === "A") },
    { n: "B", title: "Famille / Personnes à charge", titleAr: "الأسرة / المستحقون", cols: MANUAL_COLUMNS.filter((c) => c.section === "B") },
    { n: "C", title: "Coordonnées", titleAr: "الاتصال", cols: MANUAL_COLUMNS.filter((c) => c.section === "C") },
    { n: "D", title: "Emploi / Contrat", titleAr: "العمل / العقد", cols: MANUAL_COLUMNS.filter((c) => c.section === "D") },
    { n: "E", title: "Paie / Banque", titleAr: "الأجر / البنك", cols: MANUAL_COLUMNS.filter((c) => c.section === "E") },
  ];
  const entityLine = `${firm.name}${firm.city ? ` — ${firm.city}` : ""}`;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Fiche d’information salarié — ${esc(firm.name)}</title>
<style>${FORM_CSS}</style></head><body>`
    + coverHtml({
      titleFr: "Fiche d’information salarié (vierge — à remplir)",
      titleAr: "استمارة معلومات الأجير (فارغة — للتعبئة)",
      entityLine,
      siteLine: "Création / Mise à jour (entourer) · EN MAJUSCULES",
      version: MANUAL_FORM_VERSION,
      warnFr: "Document de <b>collecte</b> : cases vides, aucune donnée personnelle.",
    })
    + sections.map((s) => `<div class="sec"><h2><span>${s.n} — ${escH(s.title)}</span><span dir="rtl" lang="ar">${escH(s.titleAr)}</span></h2>${s.cols.map(vFieldHtml).join("")}</div>`).join("")
    + `<div class="sec"><h2><span>F — Personnes à charge (détail)</span><span dir="rtl" lang="ar">المستحقون (التفصيل)</span></h2>
<table class="grid"><thead><tr><th>N°</th><th>Nom et prénom<br><span dir="rtl" lang="ar">الاسم</span></th><th>Lien<br><span dir="rtl" lang="ar">الصلة</span></th><th>Naissance (AAAA-MM-JJ)<br><span dir="rtl" lang="ar">الازدياد</span></th><th>À charge ?<br><span dir="rtl" lang="ar">على العاتق؟</span></th></tr></thead>
<tbody>${[1, 2, 3, 4, 5, 6].map((n) => `<tr><td>${n}</td><td></td><td></td><td></td><td>☐ oui / نعم &nbsp; ☐ non / لا</td></tr>`).join("")}</tbody></table>
<p class="small">Le nombre de lignes « oui » justifie le compteur « Déductions IR » (rubrique B). Joindre : livret de famille / actes de naissance.</p></div>`
    + `<div class="sec signzone"><h2><span>G — Déclarations et signatures</span><span dir="rtl" lang="ar">التصريح والتوقيعات</span></h2>
<div class="check">« Je certifie l’exactitude des informations ci-dessus. »<br><span dir="rtl" lang="ar">«أشهد بصحة المعلومات أعلاه.»</span></div>`
    + signaturesHtml() + `</div>`
    + footerHtml("", MANUAL_FORM_VERSION)
    + `</body></html>`;
}

/** Ouvre l'aperçu HTML bilingue (impression → PDF navigateur, arabe fidèle). */
export function previewManualFormHtml(firm: Firm): void {
  const html = buildManualFormHtml(firm);
  const w = window.open("", "_blank");
  if (!w) return;
  w.document.write(html);
  w.document.close();
}
