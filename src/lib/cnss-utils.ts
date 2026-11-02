/**
 * Numéros CNSS — format RÉEL, refus strict.
 *
 * Source : CNSS Maroc (cnss.ma, DAMANCOM) + pratique BDS constatable dans
 * l'application (affiliations 7 chiffres : 7801234, 1209876, 5776458, 9829609).
 *  - Salarié — numéro d'immatriculation : EXACTEMENT 9 chiffres ASCII
 *    (« identifiant à 9 chiffres », carte CNSS / anciens bulletins).
 *  - Employeur — numéro d'affiliation : EXACTEMENT 7 chiffres ASCII.
 *
 * Règle tenue : tout autre contenu (lettres, espaces intérieures, longueur
 * différente, vide partiel) est REFUSÉ par le champ — jamais tronqué, jamais
 * complété, jamais deviné. Seule la normalisation cosmétique est tolérée
 * (espaces de bordure, points, tirets de lisibilité « 123 456 789 »).
 * Moteur PUR + tests. La présence (vide vs renseigné) reste gérée ailleurs
 * (`isNonDeclare`, alertes conformité) : ici, seul le FORMAT est jugé.
 */
import type { Employee, Firm } from "@/data/types";

/** Normalise sans inventer : rogne les bords, retire espaces/points/tirets intérieurs. */
export function normalizeCnss(raw: string | undefined | null): string {
  if (!raw) return "";
  return raw.trim().replace(/[\s.\-]+/g, "");
}

/** N° d'immatriculation salarié : exactement 9 chiffres ASCII, rien d'autre. */
export function isValidEmployeeCnss(raw: string | undefined | null): boolean {
  return /^[0-9]{9}$/.test(normalizeCnss(raw));
}

/** N° d'affiliation employeur : exactement 7 chiffres ASCII, rien d'autre. */
export function isValidAffiliationCnss(raw: string | undefined | null): boolean {
  return /^[0-9]{7}$/.test(normalizeCnss(raw));
}

export type CnssKind = "salarie" | "affiliation";

/**
 * Juge un champ : `null` = vide (à laisser passer — la présence est jugée
 * ailleurs) ou valide ; sinon clé i18n du refus à afficher.
 */
export function cnssRefusalKey(kind: CnssKind, raw: string | undefined | null): "emp.cnss.invalid" | "set.firm.cnss.invalid" | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (kind === "salarie") return isValidEmployeeCnss(v) ? null : "emp.cnss.invalid";
  return isValidAffiliationCnss(v) ? null : "set.firm.cnss.invalid";
}

export interface CnssPurgeReport {
  /** Fiches salarié nettoyées (N° non conforme supprimé). */
  employees: number;
  /** Fiches société nettoyées (affiliation non conforme supprimée). */
  firms: number;
}

/**
 * REPÈRE et SUPPRIME les N° CNSS déjà saisis qui ne respectent pas le format réel.
 *  - Salarié : tout `cnss_number` non vide ≠ 9 chiffres → vidé (`undefined`).
 *  - Société : toute `cnss_affiliation` non vide ≠ 7 chiffres → vidée (`undefined`).
 *
 * Pourquoi supprimer plutôt que garder : un faux numéro est PIRE qu'une absence —
 * il fait passer un non-immatriculé pour déclaré (paie normale au lieu des non-déclarés,
 * BDS DAMANCOM fausse, documents opposables faux). Vidé, le salarié retombe dans le
 * circuit honnête : alerte conformité « non immatriculé » → immatriculation DAMANCOM
 * → saisie du vrai N° à 9 chiffres (que le champ, désormais verrouillé, acceptera).
 * Mutation idempotente (rejouée sans effet), appelée par `migrate()` : les données
 * existantes (localStorage, Supabase) sont donc assainies au chargement.
 */
export function purgeInvalidCnss(s: { employees?: Employee[]; firms?: Firm[] }): CnssPurgeReport {
  const report: CnssPurgeReport = { employees: 0, firms: 0 };
  for (const e of s.employees ?? []) {
    if ((e.cnss_number ?? "").trim() && !isValidEmployeeCnss(e.cnss_number)) {
      e.cnss_number = undefined;
      report.employees += 1;
    }
  }
  for (const f of s.firms ?? []) {
    if ((f.cnss_affiliation ?? "").trim() && !isValidAffiliationCnss(f.cnss_affiliation)) {
      f.cnss_affiliation = undefined;
      report.firms += 1;
    }
  }
  return report;
}
