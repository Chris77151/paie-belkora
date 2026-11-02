/**
 * Registre des fiches PREUVES (telles quelles, PDF) — par entité et période.
 *
 * Les 8 PDF vivent dans `public/preuves/` (copies conformes des sources,
 * empreinte SHA-256 relevée au dépôt) : 6 fiches d'émargement de septembre
 * (Q1 × 3, Q2 × 3 dont la consolidation Pépinière) + pointage et décharge
 * d'octobre (Kenitra 04-17/10). Le rapport mensuel non déclaré les reprend
 * TELS QUELS en annexe (feuille Excel « Preuves », section PDF, carte
 * applicative avec téléchargement) — jamais recopiés, jamais résumés.
 *
 * S'y ajoutent les scans versés par l'utilisateur (`emargement_signee`
 * archivés en IndexedDB pour la même entité × période).
 *
 * Moteur PUR (aucune écriture, aucune date implicite) + tests.
 */
import type { PayrollAttachment } from "@/data/types";

export interface PreuveRegistre {
  /** Référence de la fiche (cartouche du document). */
  ref: string;
  /** Entité dont le rapport mensuel reprend la fiche. */
  firmId: "firm_miya" | "firm_pep" | "firm_chakir";
  year: number;
  month: number;
  /** Période exacte portée par la fiche (reprise telle quelle). */
  periodeExacte: string;
  /** Chemin public du PDF tel quel (relatif à la racine déployée). */
  fichier: string;
  /** Libellé lisible (contenu + totaux arrêtés de la fiche). */
  label: string;
  /** Empreinte SHA-256 (hex) du PDF copié — intégrité et non-répudiation. */
  sha256: string;
  /** Taille en octets au dépôt. */
  taille: number;
}

export const PREUVES_FICHIERS: PreuveRegistre[] = [
  {
    ref: "MBD-EM/QZ-2026-18",
    firmId: "firm_miya",
    year: 2026,
    month: 9,
    periodeExacte: "du 06/09/2026 au 19/09/2026",
    fichier: "preuves/2026-09-Q1-MBD-KENITRA.pdf",
    label: "Fiche d'émargement MIYA, Q1 Kénitra (34 émargés, 34 620 DH)",
    sha256: "10CE2723D66E21981887E8B4489CB961BB9F9F61738E68DEF7289C87CDA109EA",
    taille: 189414,
  },
  {
    ref: "CK-EM/QZ-2026-18",
    firmId: "firm_chakir",
    year: 2026,
    month: 9,
    periodeExacte: "du 06/09/2026 au 19/09/2026",
    fichier: "preuves/2026-09-Q1-CHAKIR-KENITRA.pdf",
    label: "Fiche d'émargement CHAKIR, Q1 Kénitra (3 émargés, 4 825 DH)",
    sha256: "0477884CF12F832365DD033360907372E8125432A0B6AE7D6F41E72526E0A4DF",
    taille: 5580,
  },
  {
    ref: "PB-EM/QZ-2026-18",
    firmId: "firm_pep",
    year: 2026,
    month: 9,
    periodeExacte: "du 06/09/2026 au 19/09/2026",
    fichier: "preuves/2026-09-Q1-PEPINIERE-KENITRA.pdf",
    label: "Fiche d'émargement Pépinière, Q1 Kénitra (6 émargés, 7 245 DH)",
    sha256: "5C72F8B6BCE9B4857A3E36D4200842FEE26DCD0E6159A5B204814EF14CA9B5A8",
    taille: 138808,
  },
  {
    ref: "12/EM-2026-10-CHAKIR",
    firmId: "firm_chakir",
    year: 2026,
    month: 9,
    periodeExacte: "du 20/09/2026 au 03/10/2026",
    fichier: "preuves/2026-09-Q2-CHAKIR-KENITRA.pdf",
    label: "Fiche d'émargement CHAKIR, Q2 Kénitra (17 payés, net 19 906 DH)",
    sha256: "D592B7C4DD81816F19A8A445B9B09DD0A4007BB7FB725AF05C722A341470A508",
    taille: 16958,
  },
  {
    ref: "12/EM-2026-10-MIYA",
    firmId: "firm_miya",
    year: 2026,
    month: 9,
    periodeExacte: "du 20/09/2026 au 03/10/2026",
    fichier: "preuves/2026-09-Q2-MIYA-SIDI-YAHYA.pdf",
    label: "Fiche d'émargement MIYA, Q2 Sidi Yahya (33 payés, 21 842 DH)",
    sha256: "5759039590EBC00BB9FD20FBB05C4896D851AEF5D7EE23477FE1F9FB2B24074C",
    taille: 194082,
  },
  {
    ref: "12/EM-2026-10",
    firmId: "firm_pep",
    year: 2026,
    month: 9,
    periodeExacte: "du 20/09/2026 au 03/10/2026",
    fichier: "preuves/2026-09-Q2-PEPINIERE-SIDI-YAHYA.pdf",
    label: "Fiche Pépinière Q2 (consolidation 17 + 33 : 0 compté, 50 doublons ignorés)",
    sha256: "9258A6EEDAC240A42AEA26EA10A5603F28DDE7ABA00A2D1A5659B6DC9DEC220A",
    taille: 169629,
  },
  {
    ref: "POINTAGE-KENITRA-04-17/10",
    firmId: "firm_chakir",
    year: 2026,
    month: 10,
    periodeExacte: "du 04/10/2026 au 17/10/2026",
    fichier: "preuves/2026-10-Q1-POINTAGE-KENITRA.pdf",
    label: "Pointage Kenitra 04-17/10 (108 ouvriers, colonne TOT Jrs travaillés)",
    sha256: "8438E9760F8249FB4A35E935EB88EC0F951C53AA2239240ACC62781644B5183D",
    taille: 149049,
  },
  {
    ref: "DECHARGE-04-17/10-V2",
    firmId: "firm_chakir",
    year: 2026,
    month: 10,
    periodeExacte: "du 04/10/2026 au 17/10/2026",
    fichier: "preuves/2026-10-Q1-DECHARGE-KENITRA.pdf",
    label: "Décharge REMIS Kenitra 04-17/10 v2 (69 lignes, remis 92 047,50 DH)",
    sha256: "5D7F7782C3D91F589A89D38111F40B861595D2541DB1841215969D0062FA0320",
    taille: 207279,
  },
];

/** Une preuve telle quelle, telle que portée en annexe (registre ou archive). */
export interface PreuveAnnexe {
  ref: string;
  periodeExacte: string;
  /** Fichier tel quel : chemin public (registre) ou nom + mention d'archive. */
  fichier: string;
  label: string;
  sha256: string;
  taille: number;
  origine: "référentiel" | "archive";
}

/** Fiches du référentiel pour une entité × période (ordre du registre). PUR. */
export function preuvesRegistre(firmId: string, year: number, month: number): PreuveAnnexe[] {
  return PREUVES_FICHIERS.filter((p) => p.firmId === firmId && p.year === year && p.month === month).map(
    (p): PreuveAnnexe => ({
      ref: p.ref,
      periodeExacte: p.periodeExacte,
      fichier: p.fichier,
      label: p.label,
      sha256: p.sha256,
      taille: p.taille,
      origine: "référentiel",
    }),
  );
}

/** Scans `emargement_signee` archivés par l'utilisateur pour la même entité × période. PUR. */
export function preuvesArchive(
  list: PayrollAttachment[] | undefined,
  firmId: string,
  year: number,
  month: number,
): PreuveAnnexe[] {
  return (list ?? [])
    .filter((a) => a.firm_id === firmId && a.year === year && a.month === month && a.kind === "emargement_signee")
    .map(
      (a): PreuveAnnexe => ({
        ref: (a.label ?? "").trim() || "scan sans référence",
        periodeExacte: "",
        fichier: `${a.filename} (archive locale — voir Preuves de paie)`,
        label: `Scan déposé le ${a.uploaded_at.slice(0, 10)}${a.uploaded_by ? ` par ${a.uploaded_by}` : ""}`,
        sha256: a.sha256,
        taille: a.size,
        origine: "archive",
      }),
    );
}

/** Annexe complète d'un rapport mensuel : référentiel, puis scans archivés. PUR. */
export function preuvesAnnexe(
  list: PayrollAttachment[] | undefined,
  firmId: string,
  year: number,
  month: number,
): PreuveAnnexe[] {
  return [...preuvesRegistre(firmId, year, month), ...preuvesArchive(list, firmId, year, month)];
}
