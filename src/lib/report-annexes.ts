/**
 * Annexe « Preuves » des rapports — septembre 2026 (06/09 → 03/10).
 *
 * SOURCE UNIQUE : les 6 fiches d'émargement du périmètre, relues LIGNE À
 * LIGNE sur leurs PDF (6 fichiers, `C:\Users\Hp\Downloads`) et sur 24 photos
 * de pages signées (empreintes) du 28-10-2026 à 17:56 (18 contenus distincts,
 * 5 doublons de prise de vue). Aucun chiffre n'est saisi ici : chaque total
 * est RECOMPTÉ depuis les lignes des modules d'import (`*_ROWS`), eux-mêmes
 * transcrits à l'exact des fiches et verrouillés par tests.
 *
 * Périmètre :
 *  - Q1 06–19/09/2026 (Kénitra) : MBD-EM/QZ-2026-18 (MIYA 34 → 34 620),
 *    CK-EM/QZ-2026-18 (CHAKIR 3 → 4 825), PB-EM/QZ-2026-18 (Pépinière 6 → 7 245).
 *  - Q2 20/09–03/10/2026 : 12/EM-2026-10-CHAKIR (CHAKIR 17 → net 19 906) +
 *    12/EM-2026-10-MIYA (MIYA 33 → 21 842). La fiche 12/EM-2026-10 Pépinière
 *    (50 lignes = reprise des 17 + 33) est une CONSOLIDATION de caisse, pas un
 *    second paiement : 0 compté, 50 doublons ignorés (skill emargement-realite).
 *
 * Moteur PUR (aucune écriture, aucune date implicite) + tests. Les exports
 * (classeur consolidé, feuille « Annexes » ; PDF, section 4) ne font que
 * mettre en forme ce référentiel.
 */
import { MBDQ1_FICHE_REF, MBDQ1_PERIODE, MBDQ1_ROWS, MBDQ1_TOTAUX } from "./import-fiche-mbd-q1-0619-sept";
import { CKQ1_FICHE_REF, CKQ1_PERIODE, CKQ1_ROWS, CKQ1_TOTAUX } from "./import-fiche-ck-q1-0619-sept";
import { PBQ1_FICHE_REF, PBQ1_PERIODE, PBQ1_ROWS, PBQ1_TOTAUX } from "./import-fiche-pb-q1-0619-sept";
import {
  KENITRA0417_REF, KENITRA0417_ROWS, KENITRA0417_TOTALS,
} from "./import-fiche-kenitra-04-17-oct";
import {
  DECHARGE_OUVRIERS_TOTAUX, DECHARGE_NON_SALARIAL_TOTAUX, DECHARGE_TOTAUX,
} from "./import-decharge-04-17-oct";
import {
  CHAKIR_FICHE_REF, CHAKIR_PAID_ROWS, CHAKIR_NON_SALARIAL,
  CHAKIR_NET_TOTAL, CHAKIR_BRUT_TOTAL,
} from "./import-fiche-chakir";
import {
  FICHE_REF as MIYA_FICHE_REF, FICHE_PAID_ROWS as MIYA_ROWS,
  FICHE_NEANT_NAMES as MIYA_NEANTS, FICHE_TOTAL as MIYA_TOTAL,
} from "./import-fiche-sidi-yahya";
import { PEP_FICHE_REF, PEP_NET_TOTAL, PEP_BRUT_TOTAL } from "./import-fiche-pepiniere";

export type PreuveStatut = "comptee" | "consolidation-ignoree";

export interface PreuveFiche {
  ref: string;
  entite: "MIYA BELKORA DESIGN SARL AU" | "BELKORA CHAKIR" | "PEPINIERE BELKORA";
  periodeExacte: string;
  rattachement: string;
  chantierLieu: string;
  payeeLe: string;
  lignesPayees: number;
  lignesNeant: number;
  excluNonSalarial: string;
  brut: number;
  avances: number;
  net: number;
  statut: PreuveStatut;
  statutDetail: string;
  fichierSource: string;
  photos: string;
}

const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (ns: number[]): number => ns.reduce((t, n) => r2(t + n), 0);

/** Les 6 fiches sources du périmètre 06/09 → 03/10/2026 (ordre chronologique, Q1 puis Q2). */
export const PREUVES_SEPT2026: PreuveFiche[] = [
  {
    ref: MBDQ1_FICHE_REF,
    entite: "MIYA BELKORA DESIGN SARL AU",
    periodeExacte: MBDQ1_PERIODE,
    rattachement: "09/2026 · Q1",
    chantierLieu: "Chantier Kénitra (lieu de paiement non renseigné — pointillés)",
    payeeLe: "non renseignée (pointillés — jamais devinée)",
    lignesPayees: MBDQ1_ROWS.length,
    lignesNeant: 0,
    excluNonSalarial: "—",
    brut: sum(MBDQ1_ROWS.map((r) => r.montantDu)),
    avances: 0,
    net: MBDQ1_TOTAUX.remis,
    statut: "comptee",
    statutDetail: "34 versements comptés en 09/2026 Q1 (avances à « — » = 0)",
    fichierSource: "Fiche-emargement-MBD-KENITRA-QZ-2026-18-du-06-09-au-19-09-2026.pdf",
    photos: "6 photos, une par page (n°1-6, 7-12, 13-18, 19-24, 25-30, 31-34 + TOTAL 34 620) — 28-10-2026 17:56:09/10",
  },
  {
    ref: CKQ1_FICHE_REF,
    entite: "BELKORA CHAKIR",
    periodeExacte: CKQ1_PERIODE,
    rattachement: "09/2026 · Q1",
    chantierLieu: "Chantier Kénitra (lieu de paiement non renseigné — pointillés)",
    payeeLe: "non renseignée (pointillés — jamais devinée)",
    lignesPayees: CKQ1_ROWS.length,
    lignesNeant: 0,
    excluNonSalarial: "—",
    brut: sum(CKQ1_ROWS.map((r) => r.montantDu)),
    avances: 0,
    net: CKQ1_TOTAUX.remis,
    statut: "comptee",
    statutDetail: "3 versements comptés en 09/2026 Q1 (avances à « — » = 0)",
    fichierSource: "Fiche-emargement-CK-KENITRA-QZ-2026-18-du-06-09-au-19-09-2026.pdf",
    photos: "1 photo (TOTAL 4 825, 3 émargés) — 28-10-2026 17:56:09",
  },
  {
    ref: PBQ1_FICHE_REF,
    entite: "PEPINIERE BELKORA",
    periodeExacte: PBQ1_PERIODE,
    rattachement: "09/2026 · Q1",
    chantierLieu: "Chantier Kénitra (lieu de paiement non renseigné — pointillés)",
    payeeLe: "non renseignée (pointillés — jamais devinée)",
    lignesPayees: PBQ1_ROWS.length,
    lignesNeant: 0,
    excluNonSalarial: "—",
    brut: sum(PBQ1_ROWS.map((r) => r.montantDu)),
    avances: 0,
    net: PBQ1_TOTAUX.remis,
    statut: "comptee",
    statutDetail: "6 versements comptés en 09/2026 Q1 (avances à « — » = 0)",
    fichierSource: "Fiche-emargement-PB-KENITRA-QZ-2026-18-du-06-09-au-19-09-2026.pdf",
    photos: "1 photo (p.1, 6 émargés : 1 500 + 1 625 + 640 + 960 + 720 + 1 800) — 28-10-2026 17:56:10",
  },
  {
    ref: CHAKIR_FICHE_REF,
    entite: "BELKORA CHAKIR",
    periodeExacte: "du 20/09/2026 au 03/10/2026",
    rattachement: "09/2026 · Q2",
    chantierLieu: "Chantier non renseigné (pointillés) / lieu Kénitra",
    payeeLe: "05/10/2026 (ne déplace pas le rattachement : la fiche fait foi)",
    lignesPayees: CHAKIR_PAID_ROWS.length,
    lignesNeant: 0,
    excluNonSalarial: `transport + attach ${sum(CHAKIR_NON_SALARIAL.map((l) => l.montant))} DH (charges, jamais de la paie ; TOTAL GÉNÉRAL fiche 24 798)`,
    brut: sum(CHAKIR_PAID_ROWS.map((r) => r.montantDu)),
    avances: sum(CHAKIR_PAID_ROWS.map((r) => r.avance)),
    net: CHAKIR_NET_TOTAL,
    statut: "comptee",
    statutDetail: "17 versements comptés en 09/2026 Q2 (seule avance : Aziz chlima 1 825 − 1 500 = 325)",
    fichierSource: "Fiche_Emargement_CHAKIR_20-09-2026_03-10-2026.pdf",
    photos: "4 pages signées (p.1 n°1-5, p.2 n°6-11 ×2 prises, p.3 n°12-17 ×2 prises, p.4 transport + TOTAL) — 28-10-2026 17:56:10/11/12",
  },
  {
    ref: MIYA_FICHE_REF,
    entite: "MIYA BELKORA DESIGN SARL AU",
    periodeExacte: "du 20/09/2026 au 03/10/2026",
    rattachement: "09/2026 · Q2",
    chantierLieu: "Travaux exterieur - Sidi Yahya / lieu Sidi Yahya",
    payeeLe: "05/10/2026 (ne déplace pas le rattachement : la fiche fait foi)",
    lignesPayees: MIYA_ROWS.length,
    lignesNeant: MIYA_NEANTS.length,
    excluNonSalarial: "— (13 néants sans aucun versement)",
    brut: sum(MIYA_ROWS.map((r) => r.montantDu)),
    avances: 0,
    net: MIYA_TOTAL,
    statut: "comptee",
    statutDetail: "33 versements comptés en 09/2026 Q2 (avances à « — » = 0 ; 13 néants ignorés)",
    fichierSource: "Fiche_Emargement_MIYA_Sidi-Yahya_20-09-2026_03-10-2026.pdf",
    photos: "7 pages (n°1-5, 6-16, 17-27, 28-33, 34-39, 40-45, 46 + TOTAL 21 842) — 28-10-2026 17:56:11/12/13",
  },
  {
    ref: PEP_FICHE_REF,
    entite: "PEPINIERE BELKORA",
    periodeExacte: "du 20/09/2026 au 03/10/2026",
    rattachement: "09/2026 · Q2",
    chantierLieu: "Travaux exterieur - Sidi Yahya / lieu Sidi Yahya",
    payeeLe: "05/10/2026",
    lignesPayees: CHAKIR_PAID_ROWS.length + MIYA_ROWS.length,
    lignesNeant: MIYA_NEANTS.length,
    excluNonSalarial: "—",
    brut: PEP_BRUT_TOTAL,
    avances: CHAKIR_BRUT_TOTAL - CHAKIR_NET_TOTAL,
    net: PEP_NET_TOTAL,
    statut: "consolidation-ignoree",
    statutDetail: "CONSOLIDATION de caisse (reprend ligne à ligne les 17 CHAKIR + 33 MIYA) : 0 compté, 50 doublons ignorés — un même travail ne se paie pas deux fois",
    fichierSource: "Fiche_Emargement_Pepiniere_20-09-2026_03-10-2026.pdf",
    photos: "aucune (PDF seul — aucune des 24 photos ne la montre ; en attente d'une preuve de paiement distinct)",
  },
];

export interface AnnexeTotaux {
  versements: number;
  brut: number;
  avances: number;
  net: number;
}

function totalDe(fiches: PreuveFiche[]): AnnexeTotaux {
  return {
    versements: fiches.reduce((t, f) => t + f.lignesPayees, 0),
    brut: r2(fiches.reduce((t, f) => t + f.brut, 0)),
    avances: r2(fiches.reduce((t, f) => t + f.avances, 0)),
    net: r2(fiches.reduce((t, f) => t + f.net, 0)),
  };
}

/** Totaux d'un périmètre de l'annexe : Q1, Q2 réelle (hors consolidation), ou septembre entier. */
export function totauxAnnexe(perimetre: "Q1" | "Q2-reelle" | "septembre"): AnnexeTotaux {
  const comptees = PREUVES_SEPT2026.filter((f) => f.statut === "comptee");
  if (perimetre === "Q1") return totalDe(comptees.filter((f) => f.rattachement === "09/2026 · Q1"));
  if (perimetre === "Q2-reelle") return totalDe(comptees.filter((f) => f.rattachement === "09/2026 · Q2"));
  return totalDe(comptees);
}

/**
 * Annexe octobre 2026 — pointage DÛ + décharge REMIS (Kenitra 04-17/10).
 *
 * Les 2 fiches ne s'additionnent JAMAIS (la décharge CORRIGE les 69 actifs du
 * pointage, elle ne les re-paie pas) : le total réel = 108 versements app
 * (69 corrigés REMIS + 39 soldés nets 0) = brut 111 054,50 / avances 29 770 /
 * net 81 284,50 (recompté : décharge ouvriers 87 184,50/5 900 + 39 soldés
 * pointage 23 870/23 870/0). La fiche pointage est conservée telle quelle
 * (preuve du DÛ), la décharge fait foi pour le REMIS (règle d'or).
 */
export const PREUVES_OCT2026: PreuveFiche[] = [
  {
    ref: KENITRA0417_REF,
    entite: "BELKORA CHAKIR",
    periodeExacte: "du 04/10/2026 au 17/10/2026",
    rattachement: "10/2026 · Q1",
    chantierLieu: "Fiche de paie Belkora kenitra (travaux exterieur, Sidi Yahya, Gotion)",
    payeeLe: "non renseignée (pointillés — jamais devinée)",
    lignesPayees: KENITRA0417_TOTALS.count,
    lignesNeant: 0,
    excluNonSalarial: "3attach 763 + transport zdegh 8 400 + fahim transport 2 000 (charges, hors paie)",
    brut: KENITRA0417_TOTALS.brut,
    avances: KENITRA0417_TOTALS.avances,
    net: KENITRA0417_TOTALS.net,
    statut: "comptee",
    statutDetail: "108 DÛ (69 actifs + 39 soldés nets 0) — montants actifs corrigés par la décharge, fiche conservée telle quelle",
    fichierSource: "Fiche_pointage_KENITRA_04-17-10-2026.pdf",
    photos: "couche texte native relue (pointage-pdf, ancrage TOT/Montant/Avances/Reste)",
  },
  {
    ref: DECHARGE_TOTAUX ? "DECHARGE-04-17-OCT-2026-V2" : "DECHARGE-04-17-OCT-2026-V2",
    entite: "BELKORA CHAKIR",
    periodeExacte: "du 04/10/2026 au 17/10/2026",
    rattachement: "10/2026 · Q1",
    chantierLieu: "Kénitra / Gotion (entité payeuse MIYA, rattachement conservé)",
    payeeLe: "remise espèces (date non renseignée — fin de période par défaut)",
    lignesPayees: DECHARGE_OUVRIERS_TOTAUX.lignes,
    lignesNeant: 0,
    excluNonSalarial: `transport + 3attach ${DECHARGE_NON_SALARIAL_TOTAUX.brut} DH (charges, journal de caisse ; remis ${DECHARGE_NON_SALARIAL_TOTAUX.remis})`,
    brut: DECHARGE_OUVRIERS_TOTAUX.brut,
    avances: DECHARGE_OUVRIERS_TOTAUX.avances,
    net: DECHARGE_OUVRIERS_TOTAUX.remis,
    statut: "comptee",
    statutDetail: "69 REMIS font foi (prime sur le DÛ : victor 225→1010, Aziz 2625→2820) — correctif, pas un second paiement",
    fichierSource: "Decharge_remise_especes_04-17_oct_2026_v2.pdf",
    photos: "7 pages, signatures Khalifa EZZAITOUNY / Youssef BENNIS, visa Nihad FATOUHI",
  },
];

/** Total octobre réel corrigé (108 versements app, jamais la somme 108+69). */
export const OCT2026_CORRIGE_TOTAUX: AnnexeTotaux = (() => {
  const soldes = KENITRA0417_ROWS.filter((r) => r.section === "Paye et demissionne");
  const brutSoldes = r2(soldes.reduce((t, r) => t + r.montantDu, 0));
  const avSoldes = r2(soldes.reduce((t, r) => t + r.avance, 0));
  return {
    versements: DECHARGE_OUVRIERS_TOTAUX.lignes + soldes.length,
    brut: r2(DECHARGE_OUVRIERS_TOTAUX.brut + brutSoldes),
    avances: r2(DECHARGE_OUVRIERS_TOTAUX.avances + avSoldes),
    net: r2(DECHARGE_OUVRIERS_TOTAUX.remis),
  };
})();

/** Fiches preuves selon le mois du rapport (09 = septembre, 10 = octobre). */
export function preuvesPourMois(year: number, month: number): PreuveFiche[] {
  if (year === 2026 && month === 9) return PREUVES_SEPT2026;
  if (year === 2026 && month === 10) return PREUVES_OCT2026;
  return [];
}

/** Totaux d'annexe selon le mois (septembre recompté, octobre corrigé). */
export function totauxAnnexeMois(year: number, month: number): AnnexeTotaux {
  if (year === 2026 && month === 10) return OCT2026_CORRIGE_TOTAUX;
  if (year === 2026 && month === 9) return totauxAnnexe("septembre");
  return { versements: 0, brut: 0, avances: 0, net: 0 };
}

/** En-têtes FR de la feuille Excel « Annexes » (ordre = `preuveToRow`). */
export const ANNEXE_HEADERS = [
  "Fiche", "Entité", "Période exacte", "Rattachement", "Chantier / lieu", "Payée le",
  "Lignes payées", "Néants", "Exclu (charges)", "Brut (DH)", "Avances (DH)", "Net (DH)",
  "Statut", "Fichier source", "Photos vérifiées",
];

/** Une fiche preuve → une ligne Excel (brut/avances/net NOMBRES, jamais du texte). */
export function preuveToRow(p: PreuveFiche): (string | number)[] {
  return [
    p.ref, p.entite, p.periodeExacte, p.rattachement, p.chantierLieu, p.payeeLe,
    p.lignesPayees, p.lignesNeant, p.excluNonSalarial, p.brut, p.avances, p.net,
    p.statut === "comptee" ? `Comptée — ${p.statutDetail}` : p.statutDetail,
    p.fichierSource, p.photos,
  ];
}
