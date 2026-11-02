/**
 * Vraie entité d'une fiche de pointage — détection AUTOMATIQUE (moteur PUR).
 *
 * Problème : le dialogue d'import ciblait par défaut la société AFFICHÉE.
 * Importer la fiche « Fiche de paie Belkora kenitra » en regardant MIYA
 * rattachait 108 versements à la mauvaise entité — l'exact contraire de la
 * réalité comptable (skill emargement-realite : un humain = un seul versement
 * par période exacte, dans l'entité qui a vraiment payé).
 *
 * Hiérarchie des signaux (zéro invention : chaque signal cite sa source) :
 *  1. FORTE — cartouche opposable : POUR ACQUIT « reçu en espèces de la
 *     société X », « payée par X ». La page signée fait foi.
 *  2. MOYENNE — mots-clés d'entité dans nom de fichier / titre / sections
 *     (« MBD », « MIYA », « CHAKIR », « Pépinière », « AHMED », « par miya »).
 *  3. FAIBLE — lieu : ville du siège (`Firm.city`) ou convention Belkora
 *     documentée (CHAKIR = Kénitra, MIYA = Sidi Yahya — skill
 *     emargement-realite §2). Un lieu seul ne tranche JAMAIS (la fiche MBD Q1
 *     paie à Kénitra pour MIYA) : il ne départage qu'en l'absence de mieux,
 *     et une égalité reste une ambiguïté (`firmId: null`, choix manuel).
 *
 * Confiance = niveau du signal décisif ; conflit au même niveau (deux entités
 * citées, ex. « payée par MIYA » sur une fiche titrée CHAKIR — cas réel
 * Kenitra 04-17/10) = `nulle`, avec les signaux listés pour arbitrage manuel.
 * Le moteur ne tranche jamais un conflit : il l'expose.
 */

export interface FirmRef {
  id: string;
  name: string;
  city?: string;
}

export type SignalLevel = "forte" | "moyenne" | "faible";
export type DetectionConfidence = SignalLevel | "nulle";

export interface EntitySignal {
  level: SignalLevel;
  firmId: string;
  /** Formulation lisible avec la source (« cartouche : … », « nom de fichier : … »). */
  label: string;
}

export interface EntityDetection {
  firmId: string | null;
  confidence: DetectionConfidence;
  signaux: EntitySignal[];
}

const norm = (s: string): string =>
  (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Mots vides d'une raison sociale (jamais distinctifs). */
const STOPWORDS = new Set([
  "belkora", "sarl", "au", "sa", "sas", "snc", "cpu", "personne", "physique",
  "contribuable", "unique", "design", "societe", "ste", "groupe", "maroc",
  "firm", "em", "qz",
]);

/** Alias documentés des entités Belkora (sigles et prénoms signataires). */
const ALIAS: Record<string, string> = {
  mbd: "miya",
  ahmed: "pepiniere",
  miya: "miya",
  chakir: "chakir",
  pepiniere: "pepiniere",
  pep: "pepiniere",
};

/** Mots-clés distinctifs d'une entité (nom − vides + id), jamais inventés. */
export function firmKeywords(firm: FirmRef): string[] {
  const words = norm(`${firm.name} ${firm.id.replace(/[_-]+/g, " ")}`)
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
  return [...new Set(words)];
}

/** La raison sociale porte-t-elle ce mot-clé (ou son alias) ? */
function firmMatches(firm: FirmRef, token: string): boolean {
  const key = ALIAS[token] ?? token;
  const kws = firmKeywords(firm);
  // Correspondance exacte ou alias ; « pep » attrape « pepiniere » et inversement.
  return kws.some((k) => k === key || k.startsWith(key) || key.startsWith(k));
}

/** Extrait les mentions « société X » / « payée par X » d'un texte (cartouche). */
function cartoucheMentions(text: string): string[] {
  const out: string[] = [];
  const res = [
    /reçu(?:e)?\s+en\s+espèces\s+(?:de\s+la\s+société\s+)([^.,;\n]{2,60})/gi,
    /reçu(?:e)?\s+en\s+espèces\s+de\s+([^.,;\n]{2,60})/gi,
    /payée?\s+(?:et\s+démissionné\s+)?par\s+([^.,;\n]{2,60})/gi,
    /société\s+([A-Z][^.,;\n]{2,60})/g,
  ];
  for (const re of res) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) out.push(m[1].trim());
  }
  return [...new Set(out)];
}

/** Découpe un texte en jetons alphabétiques (accents repliés). */
function tokensOf(text: string): string[] {
  return norm(text).split(/[^a-z]+/).filter((w) => w.length >= 2);
}

function dedupe<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

/**
 * Détecte la vraie entité d'une fiche depuis son nom de fichier et ses lignes
 * d'en-tête (titre, cartouche, sections — JAMAIS les lignes d'ouvriers : un
 * prénom « Ahmed » n'est pas une entité). PUR, testé.
 */
export function detectTrueEntity(args: {
  fileName: string;
  headerLines: string[];
  firms: FirmRef[];
}): EntityDetection {
  const { fileName, headerLines, firms } = args;
  const signaux: EntitySignal[] = [];
  if (!firms.length) return { firmId: null, confidence: "nulle", signaux };

  const push = (level: SignalLevel, firmId: string, label: string): void => {
    if (!signaux.some((s) => s.level === level && s.firmId === firmId && s.label === label)) {
      signaux.push({ level, firmId, label });
    }
  };

  // 1) Cartouche opposable (pages signées / notes) — niveau FORTE.
  // Un seul signal par entité et par ligne : plusieurs motifs sur la MÊME
  // mention (« de la société X » + « société X ») ne valent pas double.
  for (const line of headerLines) {
    const mentions = dedupe(cartoucheMentions(line));
    if (!mentions.length) continue;
    const cited = new Set<string>();
    for (const mention of mentions) {
      for (const tok of tokensOf(mention)) {
        for (const f of firms) {
          if (firmMatches(f, tok)) cited.add(f.id);
        }
      }
    }
    for (const firmId of cited) {
      const f = firms.find((x) => x.id === firmId)!;
      push("forte", firmId, `cartouche : « ${mentions[0].slice(0, 60)} » → ${f.name}`);
    }
  }

  // 2) Nom de fichier + titre/sections — niveau MOYENNE.
  const fileToks = dedupe(tokensOf(fileName.replace(/\.[a-z0-9]+$/i, "")));
  for (const tok of fileToks) {
    for (const f of firms) {
      if (firmMatches(f, tok)) push("moyenne", f.id, `nom de fichier : « ${tok} » → ${f.name}`);
    }
  }
  for (const line of headerLines) {
    const lt = line.trim();
    if (!lt || /^\d[\d\s.,]*$/.test(lt)) continue;
    for (const tok of dedupe(tokensOf(lt))) {
      for (const f of firms) {
        if (firmMatches(f, tok)) push("moyenne", f.id, `en-tête : « ${tok} » (${lt.slice(0, 48)}) → ${f.name}`);
      }
    }
  }

  // 3) Lieu — niveau FAIBLE (ville du siège, ou convention Belkora documentée :
  // CHAKIR = Kénitra, MIYA = Sidi Yahya). Jamais décisif seul.
  const lieuText = norm(`${fileName} ${headerLines.join(" ")}`);
  const miyaFirm = firms.find((f) => firmKeywords(f).some((k) => k === "miya" || k.startsWith("miy")));
  const chakirFirm = firms.find((f) => firmKeywords(f).some((k) => k === "chakir" || k.startsWith("chak")));
  if (/\bsidi\b.*\byahya\b|\byahya\b/.test(lieuText) && miyaFirm) {
    push("faible", miyaFirm.id, "lieu : Sidi Yahya → MIYA (convention Belkora : MIYA = Sidi Yahya)");
  }
  if (/\bkenitra\b/.test(lieuText) && chakirFirm) {
    push("faible", chakirFirm.id, "lieu : Kénitra → CHAKIR (convention Belkora : CHAKIR = Kénitra)");
  }
  for (const f of firms) {
    const city = norm(f.city ?? "").trim();
    if (city.length >= 3 && lieuText.includes(city)) {
      push("faible", f.id, `lieu : siège ${f.city} cité → ${f.name}`);
    }
  }

  // Arbitrage : niveau le plus fort, entité strictement majoritaire — sinon
  // ambiguïté assumée (choix manuel, jamais de devinette).
  const byLevel = (level: SignalLevel): Map<string, number> => {
    const m = new Map<string, number>();
    for (const s of signaux.filter((x) => x.level === level)) m.set(s.firmId, (m.get(s.firmId) ?? 0) + 1);
    return m;
  };
  for (const level of ["forte", "moyenne", "faible"] as SignalLevel[]) {
    const counts = [...byLevel(level).entries()].sort((a, b) => b[1] - a[1]);
    if (!counts.length) continue;
    if (counts.length === 1 || counts[0][1] > (counts[1]?.[1] ?? 0)) {
      return { firmId: counts[0][0], confidence: level, signaux };
    }
    return { firmId: null, confidence: "nulle", signaux };
  }
  return { firmId: null, confidence: "nulle", signaux };
}

/* ---------------- garde-fou réalité inter-entités ---------------- */

const normName = (fullName: string): string =>
  fullName
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(" ")
    .filter(Boolean)
    .join(" ");

/**
 * Clé de réalité : humain (ordre des mots insensible — la couche texte PDF
 * coupe parfois les noms) + période exacte + montants (jamais l'entité).
 */
function realityKey(name: string, periode: string, brut: number, avance: number): string {
  const who = normName(name).split(" ").filter(Boolean).sort().join(" ");
  return `${who}::${periode.trim()}::${brut}::${avance}`;
}

export interface PaidElsewhere {
  firmId: string;
  firmName: string;
}

/**
 * Un même humain a-t-il déjà été payé AILLEURS pour la même période exacte et
 * les mêmes montants ? (Principe Pépinière Q2 : 50 doublons ignorés — un même
 * travail ne se paie pas deux fois.) Retourne l'entité déjà payée, sinon null.
 * PUR, testé.
 */
export function findPaidElsewhere(args: {
  name: string;
  periode: string;
  brut: number;
  avance: number;
  excludeFirmId: string;
  payments: { firm_id: string; employee_id: string; periode?: string; brut_verse: number; avance_deduite?: number }[];
  employees: { id: string; firm_id: string; first_name: string; last_name: string }[];
  firmNameOf: (firmId: string) => string;
}): PaidElsewhere | null {
  const key = realityKey(args.name, args.periode, args.brut, args.avance);
  if (!normName(args.name) || !args.periode.trim()) return null;
  const empById = new Map(args.employees.map((e) => [e.id, e]));
  for (const p of args.payments) {
    if (p.firm_id === args.excludeFirmId) continue;
    if ((p.periode ?? "").trim() !== args.periode.trim()) continue;
    const e = empById.get(p.employee_id);
    if (!e) continue;
    const k = realityKey(`${e.first_name} ${e.last_name}`, p.periode ?? "", p.brut_verse, p.avance_deduite ?? 0);
    if (k === key) {
      return { firmId: p.firm_id, firmName: args.firmNameOf(p.firm_id) };
    }
  }
  return null;
}
