/**
 * Pointage PDF (export Google Sheets) — extraction natif + mapping colonnes PUR.
 *
 * Couvre les fiches de pointage Belkora exportées depuis Google Sheets en PDF
 * (ex. Kenitra 04/10–17/10/2026) : lecture de la couche texte NATIVE (pdfjs, jamais
 * d'OCR sur un PDF textuel), regroupement en lignes par coordonnée Y, ancrage des
 * colonnes TOT / Heures sup / Bonus / Montant / Avances / Reste sur la ligne
 * d'en-tête, puis affectation de chaque valeur numérique à la colonne la plus proche.
 *
 * Règles (skills document-extract-autofill + audit-anti-hallucination) :
 *  - Zéro invention : TOT et Montant font foi ; Montant − Avance DOIT égaler Reste
 *    (tolérance 0,02), sinon anomalie — jamais corrigé.
 *  - Lignes non salariales (3attach, transports) exclues de la paie, signalées.
 *  - Période lue sur la mention « DATE QUINZAINE: DU: … AU: … » quand présente ;
 *    absente → "" (l'appelant exige la saisie, jamais de défaut).
 *  - Totaux « TOTAL GENERAL » lus et confrontés aux sommes recomputées (écart
 *    signalé, jamais bloquant : le non-salarial explique un écart légitime).
 */
import { isNonSalarial, parseFrNumber, TAUX_JOUR_GRILLE, type PointageAnomaly, type PointageRow } from "./pointage-kenitra";

/** Un mot de la couche texte, en coordonnées PDF (origine bas-gauche). */
export interface PdfWord {
  str: string;
  x: number; // centre horizontal
  y: number; // ligne de base verticale
}

/** Une ligne reconstituée (mots triés gauche → droite). */
export interface PdfRow {
  words: PdfWord[];
  text: string;
}

export interface PdfPage {
  rows: PdfRow[];
}

export interface PointagePdfResult {
  rows: PointageRow[];
  anomalies: PointageAnomaly[];
  /** « du 04/10/2026 au 17/10/2026 » lue sur la fiche, "" si absente. */
  periodeDetectee: string;
  /** Totaux lus sur la ligne TOTAL GENERAL (si présente). */
  totauxFiche?: { brut: number; avances: number; net: number };
  /** Notes lues (« payée par… ») — informatif, repris dans l'aperçu. */
  notes: string[];
}

const norm = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();
const isNum = (s: string): boolean => /[0-9]/.test(s);
/** Token purement numérique (« 15,8 », « 1 975,00 », « - ») — « 3attach » n'en est pas un. */
const isNumericToken = (s: string): boolean => {
  const t = s.replace(/[€?\-–—\s\u202f\u00a0]/g, "");
  return /^[0-9]+([.,][0-9]+)?$/.test(t);
};

/**
 * Extrait les pages (mots + positions) d'un PDF via pdfjs. Import dynamique :
 * le poids (~1 Mo) n'est chargé QUE lors d'un import PDF, jamais au démarrage.
 */
export async function extractPdfPages(data: ArrayBuffer): Promise<PdfPage[]> {
  const pdfjs = await import("pdfjs-dist");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  }
  const doc = await pdfjs.getDocument({ data }).promise;
  const pages: PdfPage[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const words: PdfWord[] = [];
    for (const it of tc.items) {
      if (!("str" in it) || !("transform" in it)) continue;
      const str = (it.str as string) ?? "";
      if (!str.trim()) continue;
      const tr = it.transform as number[];
      const w = Number((it as { width?: number }).width ?? 0);
      words.push({ str, x: tr[4] + w / 2, y: tr[5] });
    }
    words.sort((a, b) => b.y - a.y || a.x - b.x);
    // Regroupement en lignes : même visuel = même Y à 2,5 unités près.
    const rows: PdfRow[] = [];
    for (const wd of words) {
      const last = rows[rows.length - 1];
      const lastY = last ? last.words[0].y : 0;
      if (last && Math.abs(wd.y - lastY) <= 2.5) last.words.push(wd);
      else rows.push({ words: [wd], text: "" });
    }
    for (const r of rows) {
      r.words.sort((a, b) => a.x - b.x);
      r.text = r.words.map((w) => w.str).join(" ");
    }
    pages.push({ rows });
  }
  // Pas de destroy() : l'API typée v6 ne l'expose plus sur PDFDocumentProxy ;
  // le document est relâché par le ramasse-miettes (usage ponctuel d'import).
  return pages;
}

interface Anchors {
  tot: number; hs: number; bonus: number; montant: number; avances: number; reste: number;
}

/**
 * Demi-largeur d'affectation par colonne : zone dense des journaliers (pas ~24)
 * → 20 pour TOT/HS/Bonus (le dernier journalier ne doit jamais être pris pour le
 * TOT) ; colonnes montants larges → 40.
 */
const ANCHOR_TOL: Record<keyof Anchors, number> = {
  tot: 20, hs: 20, bonus: 20, montant: 40, avances: 40, reste: 40,
};

/**
 * Fusionne les milliers séparés par la couche texte (« 1 » + « 975,00 » → « 1 975,00 »).
 * Sans cela, « 975,00 » seul serait lu comme 975 DH au lieu de 1 975 DH.
 * Motif strict (1–3 chiffres + bloc « NNN,NN » adjacent) : les journaliers
 * (« 1 », « 1,6 ») ne fusionnent jamais entre eux. PUR, testable.
 */
export function mergeThousands(words: PdfWord[]): PdfWord[] {
  const out: PdfWord[] = [];
  for (let i = 0; i < words.length; i++) {
    const a = words[i];
    const b = words[i + 1];
    if (
      b && /^\d{1,3}$/.test(a.str.trim()) && /^\d{3},\d{2}$/.test(b.str.trim()) &&
      Math.abs(b.x - a.x) < 18 && Math.abs(b.y - a.y) <= 2.5
    ) {
      out.push({ str: `${a.str.trim()} ${b.str.trim()}`, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      i++;
    } else {
      out.push(a);
    }
  }
  return out;
}

/**
 * Localise les colonnes TOT / HS / Bonus / Montant / Avances / Reste en balayant
 * PLUSIEURS lignes d'en-tête (l'export Sheets les répartit sur 2 lignes : « TOT Jrs
 * … Bonus/ » puis « travaillés sup Malus », puis la ligne « … Montant Avances
 * Reste à payer »). Chaque mot-clé est cherché dans la ligne qui le porte.
 */
function findAnchors(pages: PdfPage[]): Anchors | null {
  const found: Partial<Record<keyof Anchors, number>> = {};
  // L'export Sheets FUSIONNE certaines cellules d'en-tête en un seul item de
  // texte (« TOT Jrs », « Reste à payer ») : les motifs en \b les raccrochent
  // quand même (prouvé : sans « Reste », les ancres tombent et chaque ligne
  // prend son dernier journalier pour le TOT).
  const hunt: [keyof Anchors, RegExp][] = [
    ["tot", /^TOT\b/i],
    ["tot", /^(TOT|Jrs)$/i],
    ["tot", /travaill/i],
    ["hs", /^sup$/i],
    ["bonus", /^Bonus\/?$/i],
    ["montant", /^Montant$/i],
    ["avances", /^Avances$/i],
    ["reste", /^Reste\b/i],
  ];
  for (const page of pages) {
    for (const row of page.rows) {
      for (const w of row.words) {
        for (const [key, re] of hunt) {
          if (found[key] == null && re.test(w.str.trim())) found[key] = w.x;
        }
      }
    }
    if (found.tot != null && found.montant != null && found.avances != null && found.reste != null) break;
  }
  if (found.tot == null || found.montant == null || found.avances == null || found.reste == null) return null;
  return {
    tot: found.tot,
    hs: found.hs ?? found.tot,
    bonus: found.bonus ?? found.tot,
    montant: found.montant,
    avances: found.avances,
    reste: found.reste,
  };
}

/** Normalise « 4/10/2026 » → « 04/10/2026 ». */
function padDate(d: string, m: string, y: string): string {
  return `${d.padStart(2, "0")}/${m.padStart(2, "0")}/${y}`;
}

/**
 * Mapping PUR pages → résultat (testable sans pdfjs : pages factices en entrée).
 * `pages` : lignes déjà regroupées et triées (voir `extractPdfPages`).
 */
export function mapPdfPagesToPointage(pages: PdfPage[]): PointagePdfResult {
  const rows: PointageRow[] = [];
  const anomalies: PointageAnomaly[] = [];
  const notes: string[] = [];
  let periodeDetectee = "";
  let totauxFiche: PointagePdfResult["totauxFiche"];
  let section = "OUVRIERS";
  const anchors = findAnchors(pages);
  // Totaux sur la ligne SUIVANT « TOTAL GENERAL » (fiches 18-31/10/2026 :
  // « TOTAL GENERAL » puis « 79 64 830,00 45 400,00 19 430,00 »).
  let expectTotaux = false;

  /** Ligne candidate à l'appariement (nom et montants parfois sur 2 bandes). */
  interface CandRow {
    name: string; cat: string; section: string;
    vals: Partial<Record<keyof Anchors, number>>;
    hasHF: boolean; yTop: number; yBottom: number;
  }
  let pendName: CandRow | null = null;
  let pendAmt: CandRow | null = null;
  /** Deux bandes adjacentes (écart ≤ 6, jamais négatif au-delà du chevauchement). */
  const gapOk = (a: CandRow, b: CandRow): boolean => {
    const g = a.yBottom - b.yTop;
    return g >= -0.5 && g <= 6;
  };
  /** Vide les attentes en anomalies honnêtes (une attente non appariée = donnée perdue). */
  const flushPendings = (): void => {
    if (pendName) {
      anomalies.push({ name: pendName.name, kind: "nom_vide", detail: "Ligne sans montant ni jours — ignorée." });
      pendName = null;
    }
    if (pendAmt) {
      anomalies.push({ name: "(montants sans nom)", kind: "nom_vide", detail: "Montants sans nom rattachable à proximité — ignorés, à saisir à la main." });
      pendAmt = null;
    }
  };
  /** Émet une ligne ouvrier (contrôle d'équation + redressement du décalage). */
  const emitVals = (
    name: string, cat: string, sec: string,
    vals: Partial<Record<keyof Anchors, number>>,
    ): void => {
    let montant = vals.montant ?? 0;
    let avance = vals.avances ?? 0;
    const reste = vals.reste ?? 0;
    const jours = vals.tot ?? 0;
    if (avance > montant && montant > 0 && (vals.bonus ?? 0) === 0 && reste === montant) {
      // Décalage d'une colonne PROUVÉ sur la fiche 18-31/10/2026 (Aziz chlima :
      // Bonus 180 lu comme Montant, Montant 1 500 lu comme Avances) : le taux
      // implicite tranche (180/13,4 = 13 DH/j impossible, 1500/13,4 = 112 DH/j
      // plausible) — le vrai Montant est en Avances, avance réelle 0. L'équation
      // reste contrôlée ci-dessous (1500 − 0 ≠ 180 : fiche incohérente, signalée).
      anomalies.push({ name, kind: "montant_incoherent", detail: `Avance ${avance} > Montant ${montant} (Bonus vide, Reste = Montant) : décalage de colonne — Montant repris à ${avance}, avance à 0, à vérifier sur la fiche.` });
      montant = avance;
      avance = 0;
    }
    if (jours === 0 && montant > 0) {
      // TOT illisible (bande coupée…) : on garde la ligne SANS deviner les
      // jours — le silence vaudrait validation d'un 0 faux.
      anomalies.push({ name, kind: "jours_incertains", detail: `TOT illisible pour ${montant} DH : jours à 0, repris sans deviner — vérifier sur la fiche.` });
    }
    if (Math.abs(Math.round((montant - avance) * 100) / 100 - Math.round(reste * 100) / 100) > 0.02 && reste !== 0) {
      anomalies.push({ name, kind: "montant_incoherent", detail: `Montant ${montant} − Avance ${avance} ≠ Reste ${reste} : repris tel quel, à vérifier sur la fiche.` });
    }
    rows.push({
      name, cat: cat === "F" ? "F" : "H", section: sec,
      jours, montantDu: montant, avance, net: reste,
      bonusRaw: vals.bonus ? String(vals.bonus) : undefined,
    });
  };

  const nearest = (x: number, keys: (keyof Anchors)[]): keyof Anchors | null => {
    if (!anchors) return null;
    let best: keyof Anchors | null = null;
    let bestD = Infinity;
    for (const k of keys) {
      const d = Math.abs(x - anchors[k]);
      if (d < bestD) { bestD = d; best = k; }
    }
    // Garde-fou par colonne (voir ANCHOR_TOL) : un journalier (pas ~24, dernier à
    // ~28 du TOT) ne doit jamais être pris pour une colonne de totaux.
    return best != null && bestD <= ANCHOR_TOL[best] ? best : null;
  };

  for (const page of pages) {
    for (const rawRow of page.rows) {
      // Regroupe les milliers éclatés AVANT toute lecture (« 1 » + « 975,00 »).
      const words = mergeThousands(rawRow.words);
      const text = words.map((w) => w.str).join(" ").trim().replace(/\s+/g, " ");
      if (!text) continue;
      const ln = norm(text);
      const row = { words, text };

      // Période imprimée sur la fiche.
      const dm = /DU:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*AU:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(text);
      if (dm && !periodeDetectee) {
        periodeDetectee = `du ${padDate(dm[1], dm[2], dm[3])} au ${padDate(dm[4], dm[5], dm[6])}`;
        flushPendings();
        continue;
      }
      // Sections (préfixe : la ligne porte aussi les n° de jours « OUVRIERS D 4 5 … »).
      if (/^ouvriers?\s+d\b/i.test(text) || /^ouvrier\s+n\.?d\.?\b/i.test(text) || /^par miya/i.test(text) || /^pay[ée]e? et d[ée]missionn/i.test(text)) {
        flushPendings();
        section = text.replace(/\s+\d[\d\s.,]*$/, "").trim() || text;
        continue;
      }
      // Notes (« … payée par … », ex. « 1500 aziz chlima payée par mya par
      // vireme », fiche 18-31/10/2026) : informatif ET pilotage par entité —
      // une ligne ouvrier ne contient jamais « payée par », le chiffre de tête
      // (1500) n'est donc pas une signature de ligne de paie.
      if (/pay[ée]e?\s+par/i.test(text)) {
        notes.push(text);
        flushPendings();
        continue;
      }
      // Totaux différés : la ligne SUIVANT « TOTAL GENERAL » porte les chiffres
      // (fiche 18-31/10/2026 : « TOTAL GENERAL » puis « 79 64 830,00 45 400,00 … »).
      // Affectation ANCRÉE (jamais positionnelle : l'ordre des mots en x peut
      // varier selon la mise en page — un last3 aveugle inversait avances/net).
      if (expectTotaux) {
        const mapped = row.words.filter((w) => isNum(w.str)).map((w) => ({ w, k: nearest(w.x, ["montant", "avances", "reste"]) }));
        const pick = (k: "montant" | "avances" | "reste"): number => {
          const hit = mapped.find((n) => n.k === k);
          return hit ? parseFrNumber(hit.w.str) : 0;
        };
        const b = pick("montant"), a = pick("avances"), n = pick("reste");
        if (b > 0 || a > 0 || n > 0) {
          totauxFiche = { brut: b, avances: a, net: n };
          expectTotaux = false;
          flushPendings();
          continue;
        }
        const nums = row.words.filter((w) => isNumericToken(w.str)).map((w) => parseFrNumber(w.str));
        if (nums.length >= 3) {
          const last3 = nums.slice(-3);
          totauxFiche = { brut: last3[0], avances: last3[1], net: last3[2] };
          expectTotaux = false;
          flushPendings();
          continue;
        }
        // Ligne sans mot (débris « €- », pages vides) : on attend la suivante.
        // Une ligne avec de vrais mots met fin à l'attente (traitement normal).
        if (!/[a-zA-Z\u00C0-\u024F]{2,}/.test(text)) continue;
        expectTotaux = false;
      }
      // En-têtes, totaux généraux, mentions : jamais des ouvriers.
      if (/TOTAL GENERAL/i.test(text)) {
        const nums = row.words.filter((w) => isNum(w.str)).map((w) => ({ w, k: nearest(w.x, ["montant", "avances", "reste"]) }));
        const val = (k: "montant" | "avances" | "reste"): number => {
          const hit = nums.find((n) => n.k === k);
          return hit ? parseFrNumber(hit.w.str) : 0;
        };
        const b = val("montant"), a = val("avances"), n = val("reste");
        if (b > 0 || a > 0 || n > 0) {
          totauxFiche = { brut: b, avances: a, net: n };
        } else {
          expectTotaux = true;
        }
        flushPendings();
        continue;
      }
      if (/nom ouvriers|code paie|nbre h|date quinzaine|conge|traveaux|travaux|plateaux|irrigation|\btache\b|fiche d'émargement|paiement en|pour acquit|salaire <=|document confidentiel|chaque salarié/i.test(text)) {
        flushPendings();
        continue;
      }
      // Mention de taux isolée (« 170/150 ») : jamais un ouvrier.
      if (/^\d[\d\s]*\/\d/.test(text.trim())) continue;
      // Débris d'en-tête multi-lignes (« TOT Jrs Heures Bonus/ », « travaillés sup
      // Malus », « 1ère semaine 2ème semaine », « Montant Avances Reste à payer ») :
      // silence, sans perturber l'appariement.
      if (/semaine/i.test(text) || /^(tot|travaill|heures|sup|bonus|malus|jrs|montant|avances|reste)\b/i.test(text)) continue;

      // Nom = mots de tête non numériques (un nom peut contenir un chiffre :
      // « 3attach »), jusqu'au code H/F ou au premier token purement numérique.
      const nameParts: string[] = [];
      let cat = "";
      let idx = 0;
      let hasHF = false;
      for (; idx < row.words.length; idx++) {
        const s = row.words[idx].str.trim();
        if (/^[HFhf]$/.test(s)) { cat = s.toUpperCase(); hasHF = true; idx++; break; }
        if (isNumericToken(s)) break;
        nameParts.push(s);
      }
      const name = nameParts.join(" ").trim().replace(/\s+/g, " ");
      // Valeurs numériques affectées aux colonnes par proximité (dès ici : les
      // bandes « montants sans nom » en ont besoin pour l'appariement).
      const vals: Partial<Record<keyof Anchors, number>> = {};
      for (let i = idx; i < row.words.length; i++) {
        const w = row.words[i];
        if (!isNum(w.str)) continue;
        const k = anchors ? nearest(w.x, ["tot", "hs", "bonus", "montant", "avances", "reste"]) : null;
        if (k) vals[k] = parseFrNumber(w.str);
      }
      const hasAmounts = (vals.montant ?? 0) > 0 || (vals.avances ?? 0) > 0 || (vals.reste ?? 0) > 0;
      const yTop = Math.max(...row.words.map((w) => w.y));
      const yBottom = Math.min(...row.words.map((w) => w.y));
      if (!name) {
        // Bande sans nom : appariable seulement si elle porte un code H/F (vraie
        // ligne ouvrier dont le nom est décalé sur la bande voisine). Sinon c'est
        // un sous-total (« 17 − 11 645 … ») ou un fragment journalier → silence.
        if (!hasHF || !hasAmounts) continue;
        const cur: CandRow = { name: "", cat: "", section, vals, hasHF, yTop, yBottom };
        if (pendName && gapOk(pendName, cur)) {
          emitVals(pendName.name, pendName.cat, pendName.section, vals);
          pendName = null;
          continue;
        }
        flushPendings();
        pendAmt = cur;
        continue;
      }
      if (isNonSalarial(name)) {
        anomalies.push({ name, kind: "non_salarial_exclu", detail: "Ligne non salariale (charge) exclue de la paie, conservée comme preuve." });
        flushPendings();
        continue;
      }
      if (!anchors) {
        // Repli sans en-tête : queue numérique + équation Montant − Avance = Reste.
        // Cas courant « TOT, Montant, Reste » (avance vide = aucun token) : les 2
        // derniers égaux valent Montant = Reste, avance 0.
        const nums = row.words.filter((w) => isNumericToken(w.str)).map((w) => parseFrNumber(w.str));
        const eq = (a: number, b: number, c: number): boolean =>
          Math.abs(Math.round((a - b) * 100) / 100 - Math.round(c * 100) / 100) <= 0.02;
        let montant = 0, avance = 0, reste = 0, jours = 0;
        if (nums.length >= 3) {
          const [a, b, c] = nums.slice(-3);
          if (eq(a, b, c)) {
            montant = a; avance = b; reste = c;
            jours = nums.length >= 4 ? nums[nums.length - 4] : 0;
          } else if (Math.abs(Math.round(b * 100) / 100 - Math.round(c * 100) / 100) <= 0.02) {
            montant = b; avance = 0; reste = c;
            // Queue [X, Montant, Reste] (avance absente) : X est le TOT, sauf
            // bonus intercalé ([Y, bonus, Montant, Reste]). Prouvé sur le PDF
            // 04-17/10 : le 4e en partant de la fin donne le dernier journalier
            // (2 au lieu de 15,8). Départage par la grille des taux réels
            // (TAUX_JOUR_GRILLE, tolérance 5) : un bonus (75, 135…) ou un
            // journalier n'y figure jamais. Ambigu ou invraisemblable des deux
            // côtés → X (position du TOT) + anomalie.
            const near = (v: number, tol: number): boolean =>
              v > 0 && TAUX_JOUR_GRILLE.some((r) => Math.abs(montant / v - r) <= tol);
            const y = nums.length >= 4 ? nums[nums.length - 4] : null;
            if (a > 31) {
              // Bonus certain (impossible en jours de quinzaine) -> le precedent.
              jours = y ?? a;
              if (y == null || !near(y, 10)) {
                anomalies.push({ name, kind: "jours_incertains", detail: `Bonus probable (${a}) mais jours précédents illisibles pour ${montant} DH : repris tel quel, à vérifier sur la fiche.` });
              }
            } else if (near(a, 5)) {
              jours = a;
            } else if (y != null && y > 2.5 && near(y, 5)) {
              jours = y;
            } else {
              jours = a;
              anomalies.push({ name, kind: "jours_incertains", detail: `Jours incertains (${a} pour ${montant} DH, taux hors grille) : repris tel quel, à vérifier sur la fiche.` });
            }
          }
        } else if (nums.length === 2) {
          const [a, b] = nums;
          if (Math.abs(Math.round(a * 100) / 100 - Math.round(b * 100) / 100) <= 0.02) {
            montant = a; avance = 0; reste = b;
          } else {
            montant = a; avance = 0; reste = b;
            anomalies.push({ name, kind: "montant_incoherent", detail: `Montant ${a} ≠ Reste ${b} : repris tel quel, à vérifier sur la fiche.` });
          }
        }
        if (!(montant > 0 || avance > 0 || reste > 0)) {
          anomalies.push({ name, kind: "nom_vide", detail: "Ligne illisible sans en-tête de colonnes — ignorée, à saisir à la main." });
          continue;
        }
        rows.push({
          name, cat: cat === "F" ? "F" : "H", section,
          jours, montantDu: montant, avance, net: reste, bonusRaw: undefined,
        });
        continue;
      }
      // L'export Sheets DÉCALE parfois le nom et ses montants sur deux bandes voisines
      // (≈ 1,5 unité : « abderahim bouhach » sous ses montants). Sans appariement, le
      // nom serait perdu et les montants orphelins. On apparie donc une bande « nom
      // sans montants » avec la bande « montants sans nom » ADJACENTE (écart ≤ 6) :
      // jamais au-delà (pas de regroupement sauvage), jamais à travers une section
      // (les sections/barrières vident les attentes). Les sous-totaux (« 17 − … »,
      // sans code H/F) restent silencieux : eux ne sont jamais orphelins.
      const cur: CandRow = { name, cat, section, vals, hasHF, yTop, yBottom };
      if (hasAmounts) {
        // Ligne complète : clôt toute attente voisine (vidée en anomalies).
        flushPendings();
        emitVals(name, cat, section, vals);
        continue;
      }
      if (!hasAmounts && name) {
        // Bande « nom sans montants » : s'apparie à des montants adjacents.
        if (pendAmt && gapOk(pendAmt, cur)) {
          emitVals(name, cat, section, pendAmt.vals);
          pendAmt = null;
          continue;
        }
        flushPendings();
        pendName = cur;
        continue;
      }
      // Bande « montants sans nom » : orpheline seulement si elle porte un code H/F
      // (signature d'une vraie ligne ouvrier ; sinon c'est un sous-total → silence).
      if (!hasHF) continue;
      if (pendName && gapOk(pendName, cur)) {
        emitVals(pendName.name, pendName.cat, pendName.section, vals);
        pendName = null;
        continue;
      }
      flushPendings();
      pendAmt = cur;
    }
  }

  // Fin de document : les attentes non appariées deviennent des anomalies honnêtes.
  flushPendings();

  // Confrontation aux totaux lus (écart signalé, jamais bloquant).
  if (totauxFiche && (totauxFiche.brut > 0 || totauxFiche.avances > 0 || totauxFiche.net > 0)) {
    const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
    const sb = rows.reduce((a, r) => r2(a + r.montantDu), 0);
    const sa = rows.reduce((a, r) => r2(a + r.avance), 0);
    const sn = rows.reduce((a, r) => r2(a + r.net), 0);
    if (Math.abs(sb - totauxFiche.brut) > 1 || Math.abs(sa - totauxFiche.avances) > 1 || Math.abs(sn - totauxFiche.net) > 1) {
      anomalies.push({
        name: "TOTAL GENERAL", kind: "total_fiche_ecart",
        detail: `Écart lignes ↔ fiche [brut / avances / net] : lignes ${sb} / ${sa} / ${sn} contre fiche ${totauxFiche.brut} / ${totauxFiche.avances} / ${totauxFiche.net} (non-salarial exclu et lignes soldées expliquent un écart légitime ; si avances/net semblent inversés, la fiche les a placés hors colonnes — la lecture suit la géométrie, jamais l'ordre).`,
      });
    }
  }
  return { rows, anomalies, periodeDetectee, totauxFiche, notes };
}
