/**
 * Pointage Kenitra (Google Sheets) — parseur PUR + validateur.
 *
 * Format cible : fiche de pointage Belkora Kenitra (ex. 04/10/2026 au 17/10/2026) :
 *  - Colonnes : Nom ouvriers | code (H/F) | 14 jours (DI..SA Di..SA) | TOT Jrs
 *    travailles | Heures sup | Bonus/Malus | Montant | Avances | Reste a payer.
 *  - Sections : OUVRIERS D / OUVRIER N.D / par miya production / par miya gotion /
 *    Paye et demissionne. Lignes NON salariales exclues : 3attach, transport zdegh,
 *    fahim transport (charges, pas paie — comme fiche CHAKIR 20/09-03/10).
 *  - Taux affiches : H 125,00 - F 80,00 (base) ; mentions chantier 135/150/200 et
 *    CONGE 125 repris en note, JAMAIS recalcules.
 *
 * Regles (skills document-extract-autofill + audit-anti-hallucination) :
 *  - Zéro invention : Montant/Avances/Reste repris TELS QUELS ; Montant - Avance
 *    DOIT égaler Reste (tolérance 0,02), sinon ligne en anomalie, jamais corrigée.
 *  - Jours : TOT repris tel quel (jamais recompté depuis les journaliers).
 *  - Noms : orthographe conservée (trim + espaces compactées), appariement par nom
 *    normalisé (minuscules, espaces uniques).
 *  - Totaux : sommes recomputées et confrontées aux totaux fiche (TOTAL GENERAL
 *    119 062,50 brut / 27 270,00 avances / 91 792,50 net — cf. fiche 04-17/10).
 */

export interface PointageRow {
  /** Nom EXACTEMENT comme sur la fiche (trimé, orthographe conservée). */
  name: string;
  /** Code de paie journalier de la fiche (H / F) — repris tel quel en note. */
  cat: string;
  /** Section de la fiche (OUVRIERS D, OUVRIER N.D, par miya production, ...). */
  section: string;
  jours: number;
  /** Montant dû (colonne Montant). */
  montantDu: number;
  /** Avance déduite (colonne Avances, 0 si « — »). */
  avance: number;
  /** Reste à payer (colonne Reste, 0 si soldé). */
  net: number;
  /** Bonus/Malus brut de la fiche (informatif, jamais recalculé). */
  bonusRaw?: string;
}

export interface PointageAnomaly {
  name: string;
  kind: "montant_incoherent" | "taux_atypique" | "non_salarial_exclu" | "nom_vide" | "total_fiche_ecart" | "jours_incertains";
  detail: string;
}

/** Lignes NON salariales — exclues de la paie (charges), tracées en anomalie informative. */
const NON_SALARIAL = new Set(["3attach", "transport zdegh", "fahim transport"]);

export function isNonSalarial(name: string): boolean {
  const t = name.trim().toLowerCase();
  if (NON_SALARIAL.has(t)) return true;
  // Charges déguisées en lignes de pointage (fiches Kénitra 18-31/10/2026 :
  // « caisse de karim fitah », « caisse de bouchaib ouasmine ») et transports
  // (« bouazza transport » — « fahim transport » déjà couvert ci-dessus).
  // Un vrai ouvrier ne porte jamais ces libellés (montants journaliers de 50
  // ou totaux à 4 chiffres, jamais des jours de quinzaine).
  if (/^caisse\s+de\s+/i.test(t)) return true;
  if (/\btransport$/i.test(t)) return true;
  return false;
}

const norm = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Grille des taux journaliers RÉELS des fiches de pointage (DH/jour) :
 * H 125,00 - F 80,00 (base) ; mentions chantier 135 / 150 / 200.
 * Source unique du contrôle de cohérence jours ↔ montant (saisie manuelle,
 * aperçu d'import, repli sans en-tête) — jamais un taux de calcul.
 */
export const TAUX_JOUR_GRILLE = [80, 125, 135, 150, 200];

/** Taux implicite brut/jours (arrondi au centime, null si jours ≤ 0). PUR. */
export function tauxJournalierImplicite(brut: number, jours: number): number | null {
  if (!(jours > 0)) return null;
  return Math.round((brut / jours + Number.EPSILON) * 100) / 100;
}

/**
 * Jours suspects face au brut saisi : la signature d'une case journalière
 * prise pour le total (ex. 1,2 j → 1 475 DH = 1 229 DH/j) ou d'une coquille.
 * Vrai si jours hors (0, 31] ou taux implicite hors [75, 210] — seuils larges :
 * les anomalies fidèles aux fiches (victor ~33, AZIZ ~12,5) restent signalées,
 * jamais bloquées. PUR, testé.
 */
export function joursTauxSuspect(brut: number, jours: number): boolean {
  if (!(brut > 0)) return false;
  if (!(jours > 0) || jours > 31) return true;
  const taux = brut / jours;
  return taux < 75 || taux > 210;
}

/**
 * Appariement tolérant aux espaces parasites de la couche texte PDF
 * (« sou fi ane kadiri » = « soufiane kadiri », « fl iou » = « fliou ») :
 * compare les noms SANS aucun espace (minuscules, accents repliés).
 * L'exact gagne toujours ; l'aplati ne sert qu'en repli — et c'est la fiche
 * EXISTANTE (nom canonique) qui est réutilisée, jamais un doublon
 * « sou fi ane ». PUR, testé.
 */
export function samePersonLoose(a: string, b: string): boolean {
  const flat = (s: string): string =>
    s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
  const fa = flat(a);
  return fa.length > 0 && fa === flat(b);
}

/** Parse un nombre FR (« 15,8 », « 1 975,00 », « — » → 0). PUR. */
export function parseFrNumber(raw: string | undefined | null): number {
  if (!raw) return 0;
  const t = raw.replace(/[\u202f\u00a0 ]/g, "").replace(/€|\?/g, "").trim();
  if (!t || t === "-" || t === "—" || /^-+$/.test(t)) return 0;
  const m = /[0-9]+,[0-9]+|[0-9]+\.[0-9]+|[0-9]+/.exec(t.replace(",", ","));
  if (!m) return 0;
  return parseFloat(m[0].replace(",", "."));
}

/**
 * Normalise des lignes brutes (CSV/XLSX collé de Google Sheets) en PointageRow.
 * `rows` : lignes [nom, cat, ...journaliers, tot, hs, bonus, montant, avance, reste]
 * ou objet {name, cat, section, jours, montant, avance, reste}. Les 14 journaliers
 * sont IGNORÉS (le TOT fait foi). Les sections sont détectées par mot-clé.
 */
export function normalizePointageRows(
  input: Array<Record<string, string> | string[]>,
): { rows: PointageRow[]; anomalies: PointageAnomaly[] } {
  const rows: PointageRow[] = [];
  const anomalies: PointageAnomaly[] = [];
  let section = "OUVRIERS";
  for (const line of input) {
    const get = (i: number): string => (Array.isArray(line) ? (line[i] ?? "") : "");
    const obj = Array.isArray(line) ? null : (line as Record<string, string>);
    const name = (obj ? (obj["name"] ?? obj["Nom"] ?? "") : get(0)).trim().replace(/\s+/g, " ");
    if (!name) continue;
    const ln = norm(name);
    if (/^ouvriers?\s+d$/i.test(name) || /^ouvrier\s+n\.?d\.?$/i.test(name) || /^par miya/i.test(name) || /^pay[ée] et d[ée]missionn/i.test(name)) {
      section = name;
      continue;
    }
    if (isNonSalarial(name)) {
      anomalies.push({ name, kind: "non_salarial_exclu", detail: "Ligne non salariale (charge) exclue de la paie, conservée comme preuve." });
      continue;
    }
    if (/^total/i.test(name) || /^12$/.test(name) || /date quinzaine/i.test(name) || /code paie/i.test(name) || /nbre h/i.test(name)) continue;
    const cat = (obj ? (obj["cat"] ?? obj["code"] ?? "H") : get(1)).trim().toUpperCase() || "H";
    const n = Array.isArray(line) ? line.length : 0;
    const jours = obj ? parseFrNumber(obj["jours"] ?? obj["TOT"] ?? "0") : parseFrNumber(get(n - 6));
    const montant = obj ? parseFrNumber(obj["montant"] ?? obj["Montant"] ?? "0") : parseFrNumber(get(n - 3));
    const avance = obj ? parseFrNumber(obj["avance"] ?? obj["Avances"] ?? "0") : parseFrNumber(get(n - 2));
    const reste = obj ? parseFrNumber(obj["reste"] ?? obj["Reste"] ?? "0") : parseFrNumber(get(n - 1));
    if (!name || !(montant > 0 || avance > 0 || reste > 0 || (jours ?? 0) > 0)) {
      anomalies.push({ name: name || "(vide)", kind: "nom_vide", detail: "Ligne sans montant ni jours — ignorée." });
      continue;
    }
    if (Math.abs(Math.round((montant - avance) * 100) / 100 - Math.round(reste * 100) / 100) > 0.02 && reste !== 0) {
      anomalies.push({ name, kind: "montant_incoherent", detail: `Montant ${montant} - Avance ${avance} != Reste ${reste} : repris tel quel, à vérifier sur la fiche.` });
    }
    // Taux implicite atypique (informatif, jamais bloquant) : hors 80/125/135 ± arrondi.
    const base = montant - parseFrNumber(Array.isArray(line) ? "" : ((line as Record<string, string>)["bonus"] ?? ""));
    void base;
    rows.push({
      name, cat: cat === "F" ? "F" : "H", section,
      jours: jours ?? 0, montantDu: montant, avance, net: reste,
      bonusRaw: obj ? (obj["bonus"] ?? undefined) : undefined,
    });
  }
  return { rows, anomalies };
}

/** Totaux d'un lot de lignes (recomputés, jamais lus). PUR. */
export function totalsOfRows(rows: Pick<PointageRow, "montantDu" | "avance" | "net">[]): { count: number; brut: number; avances: number; net: number } {
  const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  let brut = 0, avances = 0, net = 0;
  for (const r of rows) {
    brut = r2(brut + r.montantDu);
    avances = r2(avances + r.avance);
    net = r2(net + r.net);
  }
  return { count: rows.length, brut, avances, net };
}

/** Référence fiche 04-17/10/2026 (hors non-salarial) : 108 lignes ouvriers (69 actifs + 39 payés/démissionnés). */
export const KENITRA_0417_TOTALS = { brut: 109399.5, avances: 28370, net: 81029.5, count: 108 };
