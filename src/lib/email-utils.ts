/**
 * E-mails professionnels des salariés — validation, normalisation, rapprochement.
 *
 * Moteur PUR (aucun DOM, aucune horloge) + tests. Sert :
 *  - la fiche salarié (saisie contrôlée),
 *  - l'import Odoo (`hr.employee.work_email`),
 *  - la distribution des bulletins (destinataires réels, zéro reconstruction).
 *
 * Principe (skill `cartographie-mails-salaries`) : une adresse absente est rapportée
 * ABSENTE, jamais déduite du nom. `normalizeEmail` ne crée rien : elle nettoie une
 * valeur saisie (chevrons, espaces, casse). `suggestDomain` ne fait que signaler une
 * coquille probable de domaine, sans corriger à la place de l'utilisateur.
 * Seule exception documentée : `backfillWorkspaceEmails` recopie l'adresse OBSERVÉE
 * sur la capture Workspace du 06/10/2026 (référence vérifiée ci-dessous), et seulement
 * sur les fiches SANS e-mail appariées par nom normalisé exact — jamais d'écrasement.
 */
import type { Employee } from "@/data/types";

/** Expression de validation : pragmatique (RFC 5322 complète hors périmètre), anti-faux-positif. */
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

/** Extrait l'adresse d'un champ « Nom <a@b.com> », découpe sur `,`/`;`, nettoie. */
export function normalizeEmail(raw: string | undefined | null): string {
  if (!raw) return "";
  // « Nom <a@b.com> » → a@b.com
  const m = /<([^<>@\s]+@[^<>\s]+)>/.exec(raw);
  const first = (m ? m[1] : raw).split(/[;,]/)[0] ?? "";
  return first.trim().toLowerCase();
}

/** L'adresse (déjà normalisée ou brute) est-elle utilisable pour un envoi ? */
export function isValidEmail(raw: string | undefined | null): boolean {
  const v = normalizeEmail(raw);
  if (!v || v.length > 254 || /\s/.test(v) || v.includes("..")) return false;
  if (!EMAIL_RE.test(v)) return false;
  const [local, domain] = v.split("@");
  if (!local || !domain || local.length > 64) return false;
  if (domain.startsWith("-") || domain.startsWith(".") || domain.endsWith("-") || domain.endsWith(".")) return false;
  if (!domain.includes(".")) return false;
  return true;
}

/** Domaine d'une adresse normalisée (après `@`), vide si invalide. */
export function emailDomain(raw: string | undefined | null): string {
  const v = normalizeEmail(raw);
  const at = v.lastIndexOf("@");
  return at > 0 ? v.slice(at + 1) : "";
}

/**
 * Nom normalisé pour rapprochement salarié ↔ annuaire (insensible casse/accents/ordre).
 * « SEMLANI Fadwa » ↔ « Fadwa Semlani ». Ne construit JAMAIS une adresse.
 */
export function normPersonName(first: string | undefined, last: string | undefined): string {
  const full = `${first ?? ""} ${last ?? ""}`
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return full.split(" ").filter(Boolean).sort().join(" ");
}

/** Distance de Levenshtein (coquilles de domaine : `gmial.com` → `gmail.com`). PUR. */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[m][n];
}

const COMMON_DOMAINS = [
  "gmail.com",
  "yahoo.com",
  "yahoo.fr",
  "hotmail.com",
  "hotmail.fr",
  "outlook.com",
  "outlook.fr",
  "live.com",
  "icloud.com",
  "pepinierebelkora.com",
  "miyabelkoradesign.ma",
];

/**
 * Suggestion de correction d'une coquille de domaine (`med@gmial.com` → `med@gmail.com`).
 * Renvoie `null` si le domaine est inconnu (jamais de devinette) ou déjà correct.
 * Affichage uniquement : l'utilisateur reste seul décideur.
 */
export function suggestDomainCorrection(raw: string | undefined | null): string | null {
  const v = normalizeEmail(raw);
  const at = v.lastIndexOf("@");
  if (at <= 0) return null;
  const domain = v.slice(at + 1);
  if (COMMON_DOMAINS.includes(domain)) return null;
  let best: string | null = null;
  let bestDist = 3;
  for (const c of COMMON_DOMAINS) {
    const d = levenshtein(domain, c);
    if (d < bestDist && d > 0) {
      bestDist = d;
      best = c;
    }
  }
  return best ? `${v.slice(0, at + 1)}${best}` : null;
}

/* ------------------------------------------------------------------ */
/* Référence observée : capture Google Workspace Pépinière Belkora    */
/* (image WhatsApp 2026-10-06). Adresses PROFESSIONNELLES constatées, */
/* à rapprocher par le NOM — jamais attribuées aveuglément.          */
/* ------------------------------------------------------------------ */

/** Adresse professionnelle observée dans la capture Workspace (domaine `pepinierebelkora.com`). */
export interface KnownWorkspaceMail {
  displayName: string;
  email: string;
}

/**
 * Annuaire de RÉFÉRENCE (lecture seule) : les 15 comptes Workspace visibles sur la
 * capture du 06/10/2026. Sert UNIQUEMENT de suggestion de rapprochement dans la fiche
 * salarié (« Remplir depuis la référence » quand le nom normalisé correspond).
 * Toute adresse hors de cette liste reste saisissable librement après validation.
 */
export const PEPINIERE_WORKSPACE_REFERENCE: KnownWorkspaceMail[] = [
  { displayName: "Abderrahim Moumen", email: "abderrahim@pepinierebelkora.com" },
  { displayName: "Achoua Christian Davy Gnamon", email: "christian.agnamon@pepinierebelkora.com" },
  { displayName: "Ahmed Belkora", email: "contact@pepinierebelkora.com" },
  { displayName: "Assia Elmohammadi", email: "assia@pepinierebelkora.com" },
  { displayName: "Imane Lahnine", email: "imane.lahnine@pepinierebelkora.com" },
  { displayName: "Mariyam El Malyani", email: "mariyam@pepinierebelkora.com" },
  { displayName: "Michel COLLEU", email: "michel.colleu@pepinierebelkora.com" },
  { displayName: "Mohammed Jbilou", email: "mohammed.jbilou@pepinierebelkora.com" },
  { displayName: "Mouad HAmilii", email: "mouad.hamlili@pepinierebelkora.com" },
  { displayName: "My El Hassan Hasnai", email: "mhasnai@pepinierebelkora.com" },
  { displayName: "Naima BENTAYEB", email: "naima@pepinierebelkora.com" },
  { displayName: "Nihad FATOUHI", email: "nihad@pepinierebelkora.com" },
  { displayName: "Soukaina El Bouanani", email: "soukaina.e@pepinierebelkora.com" },
  { displayName: "youssef bennis", email: "youssef.bennis@pepinierebelkora.com" },
  { displayName: "zouheir Benyahya", email: "zouheir.benyahya@pepinierebelkora.com" },
];

/**
 * Retrouve la référence Workspace correspondant à un salarié (nom normalisé identique).
 * `null` = aucun rapprochement fiable → laisser vide, ne jamais deviner.
 */
export function findWorkspaceReference(firstName: string, lastName: string): KnownWorkspaceMail | null {
  const key = normPersonName(firstName, lastName);
  if (!key) return null;
  for (const ref of PEPINIERE_WORKSPACE_REFERENCE) {
    const parts = ref.displayName.trim().split(/\s+/);
    const refFirst = parts[0] ?? "";
    const refLast = parts.slice(1).join(" ");
    if (normPersonName(refFirst, refLast) === key) return ref;
  }
  return null;
}

/**
 * RENSEIGNE les e-mails professionnels vides depuis la capture Workspace du 06/10/2026.
 * Ne remplit QUE les fiches sans e-mail (`work_email` vide) appariées par nom normalisé
 * exact à la référence observée — un e-mail déjà saisi (Odoo ou manuel) n'est JAMAIS
 * écrasé. Idempotent : rejoué sans effet (retourne le nombre de fiches remplies).
 * Note : `mhasnai@…` (compte suspendu côté Workspace) reste renseigné comme adresse
 * de contact — la délivrabilité relève de la messagerie, pas de l'annuaire.
 */
export function backfillWorkspaceEmails(employees: Employee[]): number {
  let n = 0;
  for (const e of employees) {
    if ((e.work_email ?? "").trim()) continue;
    const ref = findWorkspaceReference(e.first_name ?? "", e.last_name ?? "");
    if (!ref) continue;
    e.work_email = ref.email;
    n += 1;
  }
  return n;
}
