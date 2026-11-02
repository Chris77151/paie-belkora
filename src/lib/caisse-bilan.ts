/**
 * Bilan de caisse — moteur PUR (journal des mouvements + rapprochement + écarts).
 *
 * Répond à la question « d'où vient l'argent, où est-il allé, que reste-t-il ? »
 * pour une entité et un mois, SANS inventer un seul chiffre :
 *  - les versements par salarié vivent dans `NonDeclarePayment` (détaillés) ;
 *  - les flux de fonds (alimentations, compléments, transferts Wafacash, frais,
 *    reliquats, remboursements) vivent dans `CashMovement` (montant `null` =
 *    [À COMPLÉTER], exclu des totaux) ;
 *  - les preuves scannées vivent dans `PayrollAttachment` (mises à disposition).
 *
 * Règle anti-double-compte : un dirham n'existe qu'à UN seul endroit. Les
 * versements détaillés (par salarié) ne sont jamais re-saisis en agrégat ;
 * les agrégats déclarés par le payeur (`versement_agrege`) portent le détail
 * en attente et sont EXCLUS des totaux par salarié.
 */
import type { AppState, CashMovement, Employee } from "@/data/types";
import { misesADispositionTotal } from "./payroll-attachments";
import { totalsOf, type NonDeclarePayment } from "./non-declares";

export const CAISSE_REF = "CAISSE-2026-10-YOUSSEF-WAFACASH";
export const CAISSE_YEAR = 2026;
export const CAISSE_MONTH = 10;

const norm = (s: string): string =>
  s
    .trim()
    .replace(/\s+/g, " ")
    .split(" ")
    // Placeholders de nom de famille (« - », « — ») ignorés : « victor - » = « victor ».
    .filter((t) => t && !/^[-—–]+$/.test(t))
    .join(" ")
    .toLowerCase();

/* ------------------------------------------------------------------ journal ------------------------------------------------------------------ */

/** Mouvements d'une entité sur un mois (triés par date). */
export function cashMovementsOf(
  list: CashMovement[] | undefined,
  firmId: string,
  year: number,
  month: number,
): CashMovement[] {
  return (list ?? [])
    .filter((m) => m.firm_id === firmId && m.year === year && m.month === month)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export interface CashTotals {
  /** Total des entrées CHIFFRÉES (les [À COMPLÉTER] sont exclus, pas mis à 0). */
  inMontants: number;
  /** Nombre de mouvements d'entrée chiffrés. */
  inCount: number;
  /** Entrées sans montant ([À COMPLÉTER]). */
  inConnus: string[];
  outMontants: number;
  outCount: number;
  /** Solde = entrées chiffrées − sorties (uniquement si aucune entrée inconnue). */
  solde: number | null;
}

/** Totaux du journal (montants `null` ignorés, JAMAIS comptés 0). */
export function cashTotals(movs: CashMovement[]): CashTotals {
  const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
  let inM = 0;
  let outM = 0;
  let inC = 0;
  let outC = 0;
  const inconnus: string[] = [];
  for (const m of movs) {
    if (m.montant == null || !Number.isFinite(m.montant)) {
      if (m.sens === "in") inconnus.push(m.acteur ? `${m.acteur} — ${m.note ?? m.kind}` : (m.note ?? m.kind));
      continue;
    }
    if (m.sens === "in") { inM = r2(inM + m.montant); inC += 1; }
    else { outM = r2(outM + m.montant); outC += 1; }
  }
  return {
    inMontants: inM, inCount: inC, inConnus: inconnus,
    outMontants: outM, outCount: outC,
    solde: inconnus.length ? null : r2(inM - outM),
  };
}

/* ---------------------------------------------------------- correspondances nominatives ---------------------------------------------------------- */

/**
 * Les 14 ouvriers du lot Wafacash du 23/10/2026, rattachés aux fiches EXISTANTES.
 *
 * Vérification effectuée nom par nom contre l'import Kenitra 04-17/10
 * (« par miya gotion », entité Chakir) : 8 montants payés sont IDENTIQUES au
 * montant dû pointé (Hiban, Setiti, Driouech, Fraija, H. Naaija, Ben Damo,
 * Rhiou, Jahli) ; les 6 autres diffèrent (soldes incluant d'autres périodes
 * ou acomptes antérieurs — signalés, jamais « corrigés »).
 * `kenitraDu` = montant dû pointé (contexte, PAS une resaisie).
 */
export interface NihadRow {
  /** Nom tel que transmis (message Nihad). */
  nom: string;
  /** Net remis (DH) — figure du message, jamais recalculé. */
  montant: number;
  /** Nom EXACT dans les fiches existantes (import Kenitra). */
  existant: string;
  /** Montant dû au pointage Kenitra (contexte de rapprochement). */
  kenitraDu?: number;
  /** Solde intégral versé cause licenciement (message Nihad du 26/10). */
  licencie?: boolean;
}

export const NIHAD_ROWS: NihadRow[] = [
  { nom: "Mohamed Sekrati", montant: 3235, existant: "mohamed sekkrati", kenitraDu: 2500, licencie: true },
  { nom: "Mohamed Naaija", montant: 2040, existant: "mohamed neaija", kenitraDu: 1500, licencie: true },
  { nom: "Moka Naaija", montant: 540, existant: "neaija maka", kenitraDu: 600 },
  { nom: "Hanane Lhmar", montant: 2025, existant: "HANANE LAHMAR", kenitraDu: 1350, licencie: true },
  { nom: "Mohamed Hiban", montant: 1081.5, existant: "mohamed hailam", kenitraDu: 1081.5 },
  { nom: "Mohamed Setiti", montant: 1400, existant: "mohamed stiti", kenitraDu: 1400 },
  { nom: "Benaacher Driouech", montant: 1539, existant: "benacher derouich", kenitraDu: 1539 },
  { nom: "Rachid Fraija", montant: 1450, existant: "LAARJA RACHID", kenitraDu: 1450 },
  { nom: "Hossaine Naaija", montant: 1467, existant: "hassan neaija", kenitraDu: 1467 },
  { nom: "Adil Ben Damo", montant: 2000, existant: "ADIL BENDAMO", kenitraDu: 2000 },
  { nom: "Abdeslam Rhiou", montant: 1782, existant: "abdessalam fliou", kenitraDu: 1782 },
  { nom: "Abdesslam Heshas", montant: 1200, existant: "ABDESSALAM HESHAS", kenitraDu: 2200 },
  { nom: "Mohamed Rohouia", montant: 1750, existant: "mohamed rahouia", kenitraDu: 1550 },
  { nom: "Drisia Jahli", montant: 150, existant: "driss jibli", kenitraDu: 150 },
];

export const NIHAD_TOTAL = 21659.5; // somme des 14 montants (vérifiée terme à terme)
export const WAFACASH_ENVOYE = 21700; // transfert à Mostafa le 23/10/2026 à 13:31
export const WAFACASH_TOTAL_KHALIFA = 21870.09; // payé par Khalifa, frais inclus
export const WAFACASH_FRAIS = 170.09; // 21 870,09 − 21 700 : charge, hors paie
export const WAFACASH_RELIQUAT = 40.5; // 21 700 − 21 659,5 : chez Mostafa, à justifier
export const YOUSSEF_2110 = 32100;
export const YOUSSEF_2210 = 44895;
export const YOUSSEF_TOTAL = 76995; // 32 100 + 44 895
export const KHALIFA_ALIMENTATION = 62000; // fonds initial reçu par Khalifa le 21/10/2026
export const KHALIFA_COMPLEMENT = 14995; // appoint de sa propre caisse (62 000 + 14 995 = 44 895 + 32 100 ✓

/** Total du lot Wafacash recomputé depuis la table (garde-fou anti-erreur de saisie). */
export function nihadTotal(rows: NihadRow[] = NIHAD_ROWS): number {
  const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
  return rows.reduce((t, r) => r2(t + r.montant), 0);
}

export interface MatchResult {
  employee: Employee | null;
  /** Firmes où le nom existe aussi (doublon multi-entités à lever à la main). */
  conflits: string[];
  /** Clé ayant permis le rapprochement (traçabilité). */
  cle: string | null;
}

/**
 * Rapproche un nom aux salariés EXISTANTS des entités citées, dans l'ordre
 * [Chakir, Miya, Pépinière] (contexte Gotion/Kénitra d'abord, documenté).
 * Essaie le nom transmis puis le nom existant vérifié. Ne crée jamais.
 */
export function matchExistant(
  employees: Employee[],
  firmOrder: string[],
  nomTransmis: string,
  nomExistant: string,
): MatchResult {
  const hits = new Map<string, Employee>();
  for (const key of [norm(nomTransmis), norm(nomExistant)]) {
    if (!key) continue;
    for (const e of employees) {
      if (!firmOrder.includes(e.firm_id)) continue;
      if (norm(`${e.first_name} ${e.last_name}`) === key && !hits.has(e.firm_id)) {
        hits.set(e.firm_id, e);
      }
    }
    if (hits.size > 0) break; // nom transmis prioritaire sur le nom vérifié
  }
  const found = firmOrder.map((f) => hits.get(f)).find(Boolean) ?? null;
  if (!found) return { employee: null, conflits: [], cle: null };
  const autres = [...hits.keys()].filter((f) => f !== found.firm_id);
  return { employee: found, conflits: autres, cle: norm(`${found.first_name} ${found.last_name}`) };
}

/* ------------------------------------------------------------------ rapprochement ------------------------------------------------------------------ */

export interface Ecart {
  /** Libellé lisible (FR). */
  label: string;
  /** Montant de l'écart quand il est chiffré, sinon null ([À COMPLÉTER] ou point de vigilance). */
  montant: number | null;
  /** Gravité d'affichage. */
  ton: "ok" | "info" | "warning" | "danger";
  /** Explication / calcul (le « pourquoi » et le « combien »). */
  detail: string;
  /**
   * Famille de lecture — c'est elle qui structure l'affichage (groupes « À traiter »,
   * « Constats vérifiés », « Charges hors paie », « En attente ») au lieu d'une liste
   * plate où un reliquat à justifier côtoie un constat déjà vérifié.
   */
  categorie: "a_traiter" | "constat" | "charge_hors_paie" | "en_attente";
  /** Que faire, concrètement (« Classé — rien à faire » quand il n'y a rien à faire). */
  action: string;
}

/** Libellés des groupes d'écarts, dans l'ordre d'affichage (l'action d'abord). */
export const ECART_CATEGORIES = [
  { key: "a_traiter", label: "À traiter" },
  { key: "en_attente", label: "En attente de décision" },
  { key: "charge_hors_paie", label: "Charges hors paie (pour mémoire)" },
  { key: "constat", label: "Constats vérifiés (classés)" },
] as const;

export type EcartCategorie = (typeof ECART_CATEGORIES)[number]["key"];

/**
 * Regroupe des écarts par catégorie, dans l'ordre d'affichage (groupes vides
 * omis — jamais de section vide). PUR, testable.
 */
export function groupEcarts(ecarts: Ecart[]): { key: EcartCategorie; label: string; items: Ecart[] }[] {
  return ECART_CATEGORIES.map(({ key, label }) => ({
    key,
    label,
    items: ecarts.filter((e) => e.categorie === key),
  })).filter((g) => g.items.length > 0);
}

export interface BilanCaisse {
  firmId: string;
  year: number;
  month: number;
  /** Mises à disposition : pièces scannées + constatées au journal (sans double compte). */
  mises: number;
  misesScannees: number;
  misesConstatees: number;
  /** Versé détaillé par salarié (net). */
  verseDetaille: number;
  verseDetailleCount: number;
  /** Versés agrégés déclarés par le payeur (détail en attente). */
  verseAgreges: number;
  verseAgregesCount: number;
  /** Total versé = détaillé + agrégés. */
  verseTotal: number;
  /** Reliquat global = mises − versé total (positif = fonds non distribués). */
  reliquat: number;
  equilibre: boolean;
  aMatiere: boolean;
  ecarts: Ecart[];
}

/**
 * Rapprochement unifié d'une période : mises à disposition (pièces scannées +
 * journal constaté) contre versé (détaillé par salarié + agrégés déclarés).
 * `agreges` = somme des mouvements `versement_agrege` (hors détail, jamais
 * re-saisis en versements par salarié — anti-double-compte structurel).
 */
export function bilanCaisse(args: {
  firmId: string;
  year: number;
  month: number;
  misesScannees: number;
  mouvements: CashMovement[];
  versements: NonDeclarePayment[];
}): BilanCaisse {
  const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
  const inM = args.mouvements
    .filter((m) => m.sens === "in" && m.montant != null && Number.isFinite(m.montant))
    .reduce((t, m) => r2(t + (m.montant as number)), 0);
  const agreges = args.mouvements
    .filter((m) => m.sens === "out" && m.kind === "versement_agrege" && m.montant != null && Number.isFinite(m.montant))
    .reduce((t, m) => r2(t + (m.montant as number)), 0);
  const agregesCount = args.mouvements.filter((m) => m.sens === "out" && m.kind === "versement_agrege").length;
  const t = totalsOf(args.versements);
  const mises = r2(args.misesScannees + inM);
  const verseTotal = r2(t.net + agreges);
  const reliquat = r2(mises - verseTotal);
  const aMatiere = mises !== 0 || verseTotal !== 0 || t.count > 0;
  return {
    firmId: args.firmId, year: args.year, month: args.month,
    mises, misesScannees: args.misesScannees, misesConstatees: inM,
    verseDetaille: t.net, verseDetailleCount: t.count,
    verseAgreges: agreges, verseAgregesCount: agregesCount,
    verseTotal, reliquat,
    equilibre: reliquat === 0,
    aMatiere,
    ecarts: [],
  };
}

/** Vérification arithmétique du complément Khalifa : 62 000 + 14 995 = 32 100 + 44 895. */
export function verifieComplementKhalifa(): { attendu: number; ok: boolean } {
  const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
  return { attendu: r2(KHALIFA_ALIMENTATION + KHALIFA_COMPLEMENT - YOUSSEF_TOTAL), ok: r2(KHALIFA_ALIMENTATION + KHALIFA_COMPLEMENT - YOUSSEF_TOTAL) === 0 };
}

/** Écarts et points de vigilance du dossier d'octobre 2026 (montants figés, sources citées). */
export function ecartsOctobre2026(): Ecart[] {
  return [
    {
      label: "Reliquat Wafacash chez Mostafa : 40,50 DH",
      montant: WAFACASH_RELIQUAT,
      ton: "warning",
      detail: "Envoyé 21 700,00 − versé 21 659,50 le 23/10/2026.",
      categorie: "a_traiter",
      action: "Justifier avant clôture : restitué à qui ? conservé pour quelle paie ? (preuve à l'appui).",
    },
    {
      label: "Frais Wafacash : 170,09 DH",
      montant: WAFACASH_FRAIS,
      ton: "info",
      detail: "21 870,09 payés par Khalifa − 21 700 envoyés.",
      categorie: "charge_hors_paie",
      action: "Charge, hors paie : ne jamais l'imputer aux salaires ; classer en charges.",
    },
    {
      label: "Complément Khalifa : 14 995,00 DH (62 000 + 14 995 = 76 995 ✓)",
      montant: KHALIFA_COMPLEMENT,
      ton: "ok",
      detail: "Appoint versé depuis sa propre caisse pour couvrir les paiements du 22/10 (44 895).",
      categorie: "constat",
      action: "Classé — appoint vérifié, rien à faire.",
    },
    {
      label: "Avances d'Abderrahim aux journaliers : mécanisme enregistré, montants à compléter",
      montant: null,
      ton: "warning",
      detail: "Payés à l'objectif puis remboursé via la caisse de Mariyam.",
      categorie: "a_traiter",
      action: "Saisir chaque avance (bénéficiaire + montant) avant tout rapprochement.",
    },
  ];
}
