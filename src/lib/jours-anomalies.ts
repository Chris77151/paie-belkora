/**
 * Anti-faux-positifs jours travailles — moteur PUR.
 *
 * Probleme : un controle taux = brut / jours avec seuils uniques produit des
 * faux positifs des qu'on change d'entite / de section / de chantier :
 *  - H 125 / F 80 (base KENITRA, PB, CHAKIR, MIYA) ;
 *  - GOTION H 135 / F 125 (section "par miya gotion", prouve 04-17/10) ;
 *  - MBD Q1 06-19/09 : montants incluant HS / bonus non colonnes (taux 143-193
 *    legitimes, fiche fait foi) ;
 *  - decharge REMIS prime sur pointage DU (victor 225 -> 1010, Aziz 2625 -> 2820).
 *
 * Regles (zero invention, fiche fait foi) :
 *  - ANOMALIE-DOCUMENTEE : les 3 lignes fideles aux fiches, jamais redressees
 *    (victor pointage 6,8j->225 taux ~33 ; AZIZ MBD Q1 12j->150 taux 12,5 ;
 *    ayman shaimat jours illisibles -> null, 200 DH reproduits).
 *    Verdict = "anomalie-documentee" (sous-SMIG a signaler, pas a corriger).
 *  - ANOMALIE : jours null/<=0/>31 ou taux hors [50,300] (garde-fou
 *    jours-coherence : signature confusion case journaliere / total, ex.
 *    1475 / 1,2 = 1229) — a verifier sur la fiche, jamais corrige en auto.
 *  - FAUX-POSITIF : taux dans [50,300] mais hors grille +/-5 (bonus, HS,
 *    arrondi, taux chantier). Ex. MBD Q1 193,18 / 162,5 / 177,08 : dans
 *    [75,210] donc plausibles, mais hors grille — le controle naif les
 *    signalerait, ce moteur les classe "faux-positif" (a verifier sur photo,
 *    pas a bloquer).
 *  - OK : taux a +/-5 d'un taux de la grille applicable a la section.
 *
 * Correspondances par section (differentes correspondances demandees) :
 *  - OUVRIERS D / N.D / PRODUCTION / SIDI YAHYA / Q1-Q2 : H 125, F 80
 *  - GOTION (par miya gotion / GOT) : H 135, F 125 (prouve : HANANE 10,8j->1350,
 *    benacher 11,4j->1539, fliou 13,2j->1782)
 *  - MBD Q1 : meme grille H 125 / F 80, mais tolerance elargie documentee
 *    (bonus/HS fondus dans le montant) — les 7 hors-grille restent
 *    "faux-positif", pas "anomalie".
 */
import { TAUX_JOUR_GRILLE } from "./pointage-kenitra";

export type JoursVerdict = "ok" | "faux-positif" | "anomalie" | "anomalie-documentee";

export interface JoursLigne {
  src: string;
  name: string;
  cat: "H" | "F" | string;
  section: string;
  jours: number | null;
  montant: number;
}

export interface JoursClassement extends JoursLigne {
  taux: number | null;
  distGrille: number | null;
  tauxAttendu: number | null;
  verdict: JoursVerdict;
  explication: string;
}

const norm = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Les 3 anomalies documentees — fideles aux fiches, jamais redressees. */
const EXCEPTIONS = new Set([
  "kenitra0417::victor",
  "decharge::ayman shaimat",
  "mbdq1::aziz chlima",
]);

function keyOf(src: string, name: string): string {
  return `${src.toLowerCase()}::${norm(name)}`;
}

/** Taux attendu selon section + cat (correspondances par entite). PUR. */
export function tauxAttenduPour(cat: string, section: string): number {
  const c = (cat ?? "H").trim().toUpperCase();
  const s = (section ?? "").toLowerCase();
  const isGotion = s.includes("gotion") || s.includes("got ");
  if (isGotion) return c === "F" ? 125 : 135;
  return c === "F" ? 80 : 125;
}

export function classerLigne(l: JoursLigne): JoursClassement {
  const taux =
    l.jours != null && l.jours > 0
      ? Math.round((l.montant / l.jours + Number.EPSILON) * 100) / 100
      : null;
  const attendu = tauxAttenduPour(l.cat, l.section);
  const dist =
    taux != null
      ? Math.min(...TAUX_JOUR_GRILLE.map((g) => Math.abs(taux - g)))
      : null;

  if (EXCEPTIONS.has(keyOf(l.src, l.name))) {
    return {
      ...l, taux, distGrille: dist, tauxAttendu: attendu,
      verdict: "anomalie-documentee",
      explication:
        l.jours == null
          ? "Jours illisibles sur la fiche (200 DH reproduits) — fiche fait foi, jamais devine."
          : `Taux implicite ${taux} DH/j hors bornes mais confirme sur fiche/photo — sous-SMIG a signaler, jamais redresse.`,
    };
  }
  if (l.jours == null || !(l.jours > 0) || l.jours > 31 || taux == null || taux < 50 || taux > 300) {
    return {
      ...l, taux, distGrille: dist, tauxAttendu: attendu,
      verdict: "anomalie",
      explication: `Jours=${l.jours}, montant=${l.montant}, taux=${taux} : signature confusion case/total ou coquille — verifier sur la fiche, jamais corriger en auto.`,
    };
  }
  if (dist != null && dist <= 5) {
    return {
      ...l, taux, distGrille: dist, tauxAttendu: attendu,
      verdict: "ok",
      explication: `Taux ${taux} a ${dist.toFixed(1)} du taux grille (attendu ${attendu} pour ${l.cat}/${l.section || "sans section"}) — coherent.`,
    };
  }
  return {
    ...l, taux, distGrille: dist, tauxAttendu: attendu,
    verdict: "faux-positif",
    explication: `Taux ${taux} dans [50,300] mais a ${dist?.toFixed(1)} de la grille (attendu ${attendu}) : bonus/HS fondus ou taux chantier — faux positif probable, verifier sur photo, ne pas bloquer.`,
  };
}

export interface JoursAudit {
  total: number;
  ok: number;
  fauxPositifs: JoursClassement[];
  anomalies: JoursClassement[];
  documentees: JoursClassement[];
}

/** Audite un corpus (jamais d'ecriture, jamais de correction auto). PUR. */
export function auditerJours(lignes: JoursLigne[]): JoursAudit {
  const classes = lignes.map(classerLigne);
  return {
    total: classes.length,
    ok: classes.filter((c) => c.verdict === "ok").length,
    fauxPositifs: classes.filter((c) => c.verdict === "faux-positif"),
    anomalies: classes.filter((c) => c.verdict === "anomalie"),
    documentees: classes.filter((c) => c.verdict === "anomalie-documentee"),
  };
}

export interface EcartPointage {
  name: string;
  joursPointage: number | null;
  brutPointage: number;
  joursSaisi: number | null;
  brutSaisi: number;
  explication: string;
}

/**
 * Compare jours saisis (versements app, apres decharge) au TOTAL de la fiche
 * de pointage comme preuve (TOT fait foi). Un ecart n'est pas une erreur :
 * la decharge REMIS prime sur le pointage DU (RACHID 15,8->15,0, Aziz
 * 2625->2820, victor 225->1010). Retourne les ecarts ligne a ligne, jamais
 * de correction auto — la fiche fait foi, la decharge tranche. PUR.
 */
export function comparerPointageSaisi(
  pointage: Pick<JoursLigne, "name" | "jours" | "montant">[],
  saisi: Pick<JoursLigne, "name" | "jours" | "montant">[],
): EcartPointage[] {
  const bySaisi = new Map<string, { jours: number | null; montant: number }>();
  for (const s of saisi) bySaisi.set(norm(s.name), { jours: s.jours, montant: s.montant });
  const ecarts: EcartPointage[] = [];
  for (const p of pointage) {
    const s = bySaisi.get(norm(p.name));
    if (!s) continue;
    if (s.jours !== p.jours || s.montant !== p.montant) {
      const remisPrime =
        norm(p.name) === "victor" && s.montant === 1010
          ? " (REMIS prime : 225 -> 1010 corrige par la decharge, taux 148,5)"
          : "";
      ecarts.push({
        name: p.name,
        joursPointage: p.jours,
        brutPointage: p.montant,
        joursSaisi: s.jours,
        brutSaisi: s.montant,
        explication: `Ecart pointage DU vs saisi REMIS${remisPrime} — decharge fait foi, fiche conservee telle quelle.`,
      });
    }
  }
  return ecarts;
}
