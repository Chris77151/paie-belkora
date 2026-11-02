/**
 * Consentements et dossiers CNDP — pointage, vidéosurveillance, RH/paie, transfert.
 *
 * Deux objets strictement séparés (ne jamais les mélanger) :
 *  - Famille C (« CNDP-PTG » / « CNDP-VID ») : formulaires À SIGNER, PRÉ-REMPLIS
 *    par salarié (entité + site + identité). Exports individuel + groupe + ZIP.
 *  - Dossier entité (« DOSSIER-CNDP-ENTITE ») : fiches F112/F211/F118 + registre,
 *    à recopier sur cndp.ma. Aucune signature salarié.
 *
 * Source unique des packs (loi n° 09-08, décret n° 2-09-165). Chaque pack =
 * qualification (F112 / F211 / F118) + fiche champ par champ pré-remplie depuis
 * la société (jamais inventée : `[À COMPLÉTER : …]`) + mention FR/AR + entrée
 * de registre.
 *
 * Typographie (skills `redaction-francaise`, `typographie-arabe`) :
 *  - HTML/Excel : FR soigné (« … » avec insécables, É, ’, …) + AR MSA
 *    (فصحى), ponctuation arabe (، ؛ ؟), `dir="rtl"`, script arabe natif.
 *  - PDF jsPDF (WinAnsi) : FR uniquement, cartouche systématique vers
 *    l'Excel et le HTML pour l'arabe script. Aucune translittération latine.
 *    Transit par `pdfText`.
 *
 * Règle d’or (skill `cndp-declaration`) : une entité = une déclaration. Les
 * fiches portent l’entité active et ses sites ; ne jamais mélanger deux entités.
 * Textes de référence : loi n° 09-08 consolidée + délibérations sur cndp.ma.
 * Tout cas non routinier (biométrie, CIN conservée, transfert) exige une
 * validation juridique avant dépôt.
 */

import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import type { Employee, Firm } from "@/data/types";
import { pdfText } from "./format";
import {
  FONT,
  FS,
  M,
  CW,
  HEAD_RUN,
  afterTable,
  drawFullHeader,
  drawTitleBox,
  ensure,
  firmLogoPath,
  firmPalette,
  lineHeight,
  loadLogo,
  newPage,
  anchorBottom,
  drawSignatureRight,
  ensureBlock,
  paintFooters,
  tableMargin,
  tableStyles,
  escapeHtml,
  type Cursor,
} from "./pdf-kit";
import {
  FAMILY_C_POINTAGE_CODE,
  FAMILY_C_VIDEO_CODE,
  DOSSIER_ENTITE_CODE,
  FORM_CSS,
  coverHtml,
  footerHtml,
  pdfArabicCartouche,
  pdfFieldLine,
  pdfSectionTitle,
  safeFileToken,
  signaturesHtml,
} from "./form-print-kit";

export { FAMILY_C_POINTAGE_CODE, FAMILY_C_VIDEO_CODE, DOSSIER_ENTITE_CODE };

export const CNDP_PACK_VERSION = "CNDP-v2026.02";
export const CNDP_SHEET_NOTICE = "NOTICE";
export const CNDP_SHEET_FICHES = "FICHES";
export const CNDP_SHEET_REGISTRE = "REGISTRE";
export const CNDP_SHEET_SITES = "SITES";

export type CndpForm = "F112" | "F211" | "F118";
export type CndpTreatmentKey = "rh-paie" | "pointage" | "videosurveillance" | "transfert";
export type CndpConsentKind = "pointage" | "videosurveillance";

/** Un pack = un traitement, une procédure, une fiche prête à recopier. */
export interface CndpPack {
  key: CndpTreatmentKey;
  /** Titre FR (typographie soignée). */
  titleFr: string;
  /** Titre AR (MSA). */
  titleAr: string;
  /** Formulaire du téléportail : F112 / F211 / F118. */
  form: CndpForm;
  /** Procédure : déclaration (simplifiée / normale), autorisation préalable, transfert. */
  procedureFr: string;
  procedureAr: string;
  /** Qualification juridique (1 à 2 lignes) + base légale. */
  qualificationFr: string;
  qualificationAr: string;
  /** Fiche champ par champ, blocs A à I (lignes « Libellé : valeur »). */
  fiche: string[];
  /** Points à valider avant dépôt. */
  checklistFr: string[];
  /** Entrée de registre interne (une ligne = ce traitement). */
  registerFr: string;
}

const MISSING = "[À COMPLÉTER : …]";

function val(v: string | number | undefined | null, missingLabel: string): string {
  const s = String(v ?? "").trim();
  return s ? s : `${MISSING} ${missingLabel}`;
}

/** Sites de travail : siège + sites distincts des salariés (triés, sans doublon). */
export function sitesForFirm(firm: Firm, employees: Employee[]): string[] {
  const out: string[] = [];
  const push = (s: string | undefined | null): void => {
    const t = (s ?? "").trim();
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  };
  push(firm.city);
  for (const e of employees) push(e.site);
  return out;
}

/* ------------------------------------------------------------------ fiches ------------------------------------------------------------------ */

function blocA(firm: Firm): string[] {
  return [
    "Bloc A — Responsable du traitement (tous formulaires)",
    `Dénomination / raison sociale : ${val(firm.name, "raison sociale")}`,
    `Forme juridique : ${val(firm.legal_form, "forme juridique (SARL, SARL AU, personne physique…)")}`,
    `ICE : ${val(firm.ice, "ICE à 15 chiffres")}`,
    `Identifiant fiscal (IF) : ${val(firm.if_fiscal, "IF")}`,
    `RC : ${val(firm.rc, "n° RC")} — Tribunal : ${val((firm as Firm).rc_city, "ville du RC")}`,
    `Affiliation CNSS (employeur) : ${val(firm.cnss_affiliation, "n° d’affiliation à 7 chiffres")}`,
    `Siège social : ${val(firm.address, "adresse du siège")}`,
    `Ville : ${val(firm.city, "ville")} — Tél. : ${val(firm.phone, "téléphone")} — E-mail : ${val(firm.email, "e-mail")}`,
    `Représentant légal : ${val(firm.signatory_name, "nom du signataire")} — Qualité : ${val(firm.signatory_role, "qualité")}`,
    `Correspondant CNDP : ${MISSING} nom, fonction, e-mail, téléphone du correspondant`,
  ];
}

function blocI(firm: Firm): string[] {
  const city = (firm.city ?? "").trim() || MISSING;
  return [
    "Bloc I — Engagement",
    "Engagement de conformité à la loi n° 09-08 et à ses textes d’application : oui",
    `Fait à ${city}, le …………… (date de dépôt)`,
    `Nom, qualité, signature et cachet du représentant légal : ${val(firm.signatory_name, "nom")} — ${val(firm.signatory_role, "qualité")}`,
  ];
}

const SEC_TECH =
  "Mesures techniques : contrôle d’accès logique (comptes nominatifs, mots de passe), journalisation des accès, antivirus, sauvegarde chiffrée, chiffrement des RIB (empreinte HMAC-SHA-256 salée, jamais en clair).";
const SEC_ORGA =
  "Mesures organisationnelles : habilitations nominatives, clause de confidentialité des intervenants, sensibilisation du personnel, procédure en cas d’incident.";
const SEC_PHYS =
  "Mesures physiques : locaux fermés, armoires verrouillées pour les registres papier, caméras signalées par panneaux.";
const DROITS =
  "Droits des personnes (art. 7 à 9) : accès, rectification, opposition pour motif légitime, exercés par demande écrite (e-mail ou courrier au siège, copie de la CIN jointe). Réponse promise sous trente (30) jours.";

/**
 * Construit les 4 packs pour l’entité (sites inclus dans les fiches).
 * Pur et testable. `transfertActif` = l’entité héberge-t-elle des données hors
 * Maroc (cloud, SaaS, maison mère) ? Inconnu par défaut → F118 marquée à confirmer.
 */
export function buildCndpPacks(
  firm: Firm,
  sites: string[],
  opts?: { transfertActif?: boolean },
): CndpPack[] {
  const siteList = sites.length ? sites.join(" ; ") : `${MISSING} sites de travail (chantiers, pépinière, siège)`;
  const name = (firm.name ?? "").trim() || MISSING;

  const rhPaie: CndpPack = {
    key: "rh-paie",
    titleFr: "Gestion du personnel et de la paie",
    titleAr: "تدبير المستخدمين والأجور",
    form: "F112",
    procedureFr: "Déclaration (F112) — régime de droit commun",
    procedureAr: "التصريح (F112) — النظام العام",
    qualificationFr:
      "Traitement courant de gestion du personnel, sans donnée biométrique ni interconnexion : déclaration F112. Si la CIN est conservée en base, le traitement bascule en autorisation préalable F211 (le n° de CIN déclenche le régime renforcé).",
    qualificationAr:
      "معالجة اعتيادية لتدبير المستخدمين، دون معطيات بيومترية ولا ربط بين الملفات: تصريح F112. وإذا حُفظ رقم البطاقة الوطنية في القاعدة، لزم إذن مسبق F211.",
    fiche: [
      ...blocA(firm),
      "Bloc B — Identification du traitement",
      `Intitulé : Gestion du personnel et de la paie — ${name}`,
      "Finalité principale : administration du personnel, calcul et versement des salaires, déclarations sociales (CNSS, AMO, IR, TFP), médecine du travail, gestion disciplinaire.",
      "Finalités secondaires : aucune (tout usage incompatible exigerait une autorisation).",
      "Traitement : mixte (application locale + registres papier signés).",
      `Service responsable : service RH — Sites couverts : ${siteList}.`,
      "Sous-traitance : expert-comptable et prestataire de paie le cas échéant (à préciser, clause de confidentialité exigée).",
      "Bloc C — Données traitées",
      "Personnes concernées : salariés (déclarés et, en paie séparée, journaliers non déclarés).",
      "Données : identité, naissance, situation familiale, poste, contrat, salaire, RIB, n° CNSS, congés, absences, pointage non biométrique.",
      "Données sensibles : non. Biométrie : non. Infractions : non.",
      "N° de CIN conservé en base ? Non par défaut (présenté à vue pour l’émargement, non stocké) ; si oui → déposer F211.",
      "Origine : directement auprès de la personne (fiche d’information FR/AR). Caractère obligatoire pour la paie et les déclarations.",
      "Bloc D — Destinataires",
      "Internes : direction, RH, comptabilité (habilitations nominatives).",
      "Externes : CNSS (DAMANCOM), DGI (IR), OFPPT (TFP), médecine du travail, tribunaux sur réquisition.",
      "Interconnexion : non.",
      "Bloc F — Durée de conservation",
      "Pièces sociales : cinq (5) ans après la fin du contrat (art. 395 du Code des obligations et des contrats, prescription de deux ans, portée à cinq par sécurité). Pièces comptables : dix (10) ans.",
      "Sort : archivage probant puis suppression sécurisée.",
      "Bloc G — Sécurité (art. 23)",
      SEC_TECH,
      SEC_ORGA,
      SEC_PHYS,
      "Bloc H — Droits des personnes",
      `Information : mention remise à l’embauche (fiche FR/AR) + art. 11 des contrats. ${DROITS}`,
      ...blocI(firm),
    ],
    checklistFr: [
      "Entité unique vérifiée (ICE, IF, RC cohérents, une seule société par dossier).",
      "Aucune CIN conservée en base ; sinon basculer en F211 avant tout dépôt.",
      "Pas de biométrie, pas de donnée sensible, pas d’interconnexion.",
      "Durées de conservation limitées et justifiées (5 ans social, 10 ans comptable).",
      "Mention d’information remise à chaque salarié (copie archivée).",
    ],
    registerFr: `Gestion du personnel et de la paie — F112 — Déclaration — Sites : ${siteList}.`,
  };

  const pointage: CndpPack = {
    key: "pointage",
    titleFr: "Pointage et contrôle des horaires (non biométrique)",
    titleAr: "تتبع الحضور ومراقبة أوقات العمل (غير بيومتري)",
    form: "F112",
    procedureFr: "Déclaration (F112) — pointage non biométrique",
    procedureAr: "التصريح (F112) — تتبع غير بيومتري",
    qualificationFr:
      "Feuilles d’émargement et relevés d’heures (papier, Google Sheets) sans biométrie : déclaration F112. Tout dispositif biométrique (empreinte, visage) bascule en autorisation préalable F211.",
    qualificationAr:
      "أوراق الحضور وكشوف الساعات دون بيومترية: تصريح F112. وأي جهاز بيومتري (بصمة، وجه) يستلزم إذنا مسبقا F211.",
    fiche: [
      ...blocA(firm),
      "Bloc B — Identification du traitement",
      `Intitulé : Pointage et contrôle des horaires — ${name}`,
      "Finalité : établir la présence et les heures payées (base de la paie et du livre de paie, art. 371).",
      "Traitement : mixte (fiches papier signées + tableur).",
      `Service responsable : chefs d’équipe et RH — Sites couverts : ${siteList}.`,
      "Sous-traitance : Google Sheets / hébergeur du tableur le cas échéant (voir pack transfert F118).",
      "Bloc C — Données traitées",
      "Personnes concernées : ouvriers et salariés pointés (par site et par quinzaine).",
      "Données : nom, catégorie de paie, jours et heures, avances, site, signatures ou empreintes de pouce sur la fiche papier.",
      "Biométrie : non (l’empreinte de pouce sur papier n’est pas un gabarit biométrique automatisé). Si badge biométrique → F211.",
      "CIN : présentée à vue au paiement, non stockée.",
      "Bloc D — Destinataires",
      "Internes : chefs d’équipe (leur site), RH, paie.",
      "Externes : aucun, hors contentieux (inspection du travail, tribunaux).",
      "Bloc F — Durée de conservation",
      "Fiches de pointage : cinq (5) ans avec la paie (preuve des heures payées).",
      "Bloc G — Sécurité (art. 23)",
      SEC_TECH,
      "Originaux papier conservés sous clé, tableur à accès restreint (RH + chefs d’équipe).",
      "Bloc H — Droits des personnes",
      `Information : note affichée sur chaque site + consentement signé à l’embauche. ${DROITS}`,
      ...blocI(firm),
    ],
    checklistFr: [
      "Confirmer l’absence de tout capteur biométrique sur chaque site ; sinon F211.",
      "CIN non stockée (simple présentation au paiement).",
      "Note d’information affichée sur chaque site de pointage.",
      "Consentement de pointage signé par chaque salarié (formulaire CNDP-PTG).",
    ],
    registerFr: `Pointage et horaires non biométriques — F112 — Déclaration — Sites : ${siteList}.`,
  };

  const video: CndpPack = {
    key: "videosurveillance",
    titleFr: "Vidéosurveillance des locaux et chantiers",
    titleAr: "المراقبة بالفيديو للمقرات والأوراش",
    form: "F211",
    procedureFr: "Autorisation préalable (F211) — vidéosurveillance",
    procedureAr: "إذن مسبق (F211) — المراقبة بالفيديو",
    qualificationFr:
      "Caméras filmant des personnes identifiables : autorisation préalable F211. Finalité strictement limitée à la sécurité des biens et des personnes ; toute surveillance individuelle d’un salarié y est interdite.",
    qualificationAr:
      "كاميرات تصور أشخاصا يمكن التعرف عليهم: إذن مسبق F211. والغاية محصورة حصرا في أمن الأموال والأشخاص؛ ويُمنع أي تتبع فردي لأجير.",
    fiche: [
      ...blocA(firm),
      "Bloc B — Identification du traitement",
      `Intitulé : Vidéosurveillance des locaux et chantiers — ${name}`,
      "Finalité : sécurité des biens et des personnes, prévention des intrusions et des vols. Exclusion expresse : ni évaluation du travail, ni surveillance nominative.",
      "Traitement : automatisé (enregistrement vidéo).",
      `Sites et zones filmées : ${siteList} — ${MISSING} préciser par site (entrées, stocks, parkings, jamais vestiaires, sanitaires, locaux syndicaux).`,
      `Nombre de caméras et durée d’enregistrement : ${MISSING} compléter par site.`,
      "Bloc C — Données traitées",
      "Personnes concernées : salariés, visiteurs, prestataires passant dans le champ.",
      "Données : images vidéo (pas de son sauf justification jointe).",
      "Biométrie : non (pas de reconnaissance faciale ; si ajoutée → nouvelle autorisation).",
      "Bloc D — Destinataires",
      "Internes : responsable sécurité désigné (visionnage sur incident uniquement).",
      "Externes : autorités judiciaires sur réquisition exclusivement.",
      "Bloc F — Durée de conservation",
      `Images : trente (30) jours en écrasement automatique ${MISSING} confirmer le paramétrage de l’enregistreur ; extraction conservée uniquement en cas d’incident (scellé).`,
      "Bloc G — Sécurité (art. 23)",
      "Enregistreur en local fermé, accès journalisé, pas d’accès distant sauf justification jointe.",
      SEC_ORGA,
      "Bloc H — Droits des personnes",
      "Information : panneaux à chaque entrée de zone filmée + note remise aux salariés. Droit d’accès aux images (art. 7) exercé auprès du responsable désigné ; opposition pour motif légitime.",
      `Responsable désigné : ${MISSING} nom, fonction, téléphone.`,
      ...blocI(firm),
    ],
    checklistFr: [
      "Cartographier chaque caméra (site, zone, angle) et vérifier l’absence de zone interdite.",
      "Panneaux d’information posés à chaque entrée de zone filmée avant la mise en service.",
      "Durée de 30 jours paramétrée et prouvable (capture de l’enregistreur).",
      "Responsable du visionnage nommément désigné (journal des accès).",
      "Dossier F211 complet (plan des zones, photos des panneaux, mesures de sécurité).",
    ],
    registerFr: `Vidéosurveillance — F211 — Autorisation préalable — Sites : ${siteList}.`,
  };

  const transfertActif = opts?.transfertActif ?? false;
  const transfert: CndpPack = {
    key: "transfert",
    titleFr: "Transfert de données hors du Maroc (le cas échéant)",
    titleAr: "نقل المعطيات إلى خارج المغرب (عند الاقتضاء)",
    form: "F118",
    procedureFr: "Déclaration / autorisation de transfert (F118) — si hébergement hors Maroc",
    procedureAr: "التصريح / الإذن بنقل المعطيات (F118) — عند الاستضافة خارج المغرب",
    qualificationFr: transfertActif
      ? "Des données RH sont hébergées hors du Maroc (cloud, SaaS, maison mère) : déposer F118 en plus de F112 / F211, sur le fondement de l’art. 43 (pays adéquat) ou de l’art. 44 (dérogation). "
      : "À qualifier : si aucun hébergeur hors Maroc (serveur et sauvegardes au Maroc, Odoo local, e-mails Maroc), aucun F118 n’est requis. Dès qu’un prestataire étranger intervient, F118 devient obligatoire.",
    qualificationAr: transfertActif
      ? "تُستضاف معطيات الموارد البشرية خارج المغرب: يلزم F118 إلى جانب F112 / F211."
      : "يُحدَّد حسب الحالة: دون استضافة خارج المغرب، لا يلزم F118. ومع أي مقدم خدمة أجنبي، يصبح F118 واجبا.",
    fiche: [
      ...blocA(firm),
      "Bloc B — Traitement concerné par le transfert",
      `Traitements sources : RH/paie, pointage ${MISSING} cocher les traitements effectivement transférés.`,
      "Bloc C — Données transférées : recopie du bloc C du traitement source (minimisation stricte).",
      "Bloc E — Transfert (cœur du F118)",
      `Transfert hors du Maroc : ${transfertActif ? "oui" : `${MISSING} oui / non (vérifier chaque hébergeur)`}.`,
      `Pays destinataires : ${MISSING} lister (UE, États-Unis… selon l’hébergeur).`,
      `Destinataires à l’étranger : ${MISSING} éditeur SaaS, hébergeur cloud, maison mère (rôle de chacun).`,
      `Finalité du transfert : ${MISSING} hébergement, sauvegarde, support (pas de finalité nouvelle).`,
      `Niveau de protection du pays : ${MISSING} adéquat reconnu CNDP (art. 43) ou dérogation art. 44 (consentement, contrat, sauvegarde de la vie, intérêt public, action en justice).`,
      `Garanties contractuelles : ${MISSING} clauses de confidentialité, sécurité, non-réutilisation, restitution à la fin.`,
      "Bloc G — Sécurité : chiffrement en transit et au repos, journalisation des accès distants.",
      ...blocI(firm),
    ],
    checklistFr: [
      "Inventorier chaque hébergeur et son pays (Odoo, messagerie, sauvegarde, SaaS de paie).",
      "Si tout est hébergé au Maroc : classer ce pack « sans objet » avec la preuve.",
      "Sinon : fondement art. 43 ou art. 44 identifié et clauses signées avant le dépôt.",
    ],
    registerFr: `Transfert hors Maroc — F118 — ${transfertActif ? "à déposer" : "à qualifier (sans objet si tout est hébergé au Maroc)"}.`,
  };

  return [rhPaie, pointage, video, transfert];
}

/* ------------------------------------------------- mentions FR/AR ------------------------------------------------- */

/** Mention d’information « pointage » — FR soigné + AR MSA (à afficher et à signer). */
export function pointageNotice(): { fr: string; ar: string } {
  return {
    fr: "« Votre présence est relevée chaque jour par la fiche de pointage de votre site. Ces relevés servent uniquement à établir votre paie et à prouver vos heures en cas de contrôle. Ils sont conservés cinq (5) ans avec votre dossier de paie. Vous disposez d’un droit d’accès, de rectification et d’opposition pour motif légitime (art. 7 à 9 de la loi n° 09-08), exercé par demande écrite auprès du service RH. Réponse sous trente (30) jours. »",
    ar: "«يُسجَّل حضوركم يوميا في ورقة الحضور الخاصة بموقعكم. وتُستعمل هذه البيانات فقط لإعداد أجركم وإثبات ساعاتكم عند المراقبة. وتُحفظ خمس (5) سنوات مع ملف الأجر. ولكم حق الولوج والتصحيح والتعرض لسبب مشروع (المواد 7 إلى 9 من القانون رقم 09-08)، بمطلب كتابي لدى مصلحة الموارد البشرية. والجواب خلال ثلاثين (30) يوما.»",
  };
}

/** Mention d’information « vidéosurveillance » — FR soigné + AR MSA (panneau + note). */
export function videoNotice(): { fr: string; ar: string } {
  return {
    fr: "« Site placé sous vidéosurveillance pour la sécurité des biens et des personnes. Les images sont conservées trente (30) jours puis écrasées automatiquement, sauf incident (scellé remis aux autorités). Le visionnage est réservé au responsable désigné, sur incident uniquement. Droit d’accès aux images vous concernant (art. 7 de la loi n° 09-08) auprès du responsable désigné. Ni évaluation du travail, ni surveillance nominative. »",
    ar: "«هذا الموقع خاضع للمراقبة بالفيديو لأمن الأموال والأشخاص. وتُحفظ الصور ثلاثين (30) يوما ثم تُمحى تلقائيا، إلا عند حادث (تُسلَّم للسلطات). والاطّلاع محصور في المسؤول المعيَّن، وعند الحادث فقط. ولكم حق الولوج إلى الصور الخاصة بكم (المادة 7 من القانون رقم 09-08) لدى المسؤول المعيَّن. ولا تقييم للعمل ولا تتبع فردي.»",
  };
}

/* -------------------------------------------- consentements pré-remplis par salarié -------------------------------------------- */

function escH(s: string): string {
  return escapeHtml(s);
}

/** Code famille du formulaire : CNDP-PTG (pointage) ou CNDP-VID (vidéosurveillance). */
export function consentCode(kind: CndpConsentKind): string {
  return kind === "pointage" ? FAMILY_C_POINTAGE_CODE : FAMILY_C_VIDEO_CODE;
}

/** Nom de fichier individuel : CODE_matricule-nom (sans accents ni espaces). */
export function consentFileBase(kind: CndpConsentKind, employee?: Employee): string {
  const who = employee
    ? `${employee.matricule?.trim() || employee.id.slice(0, 8)}-${employee.first_name}-${employee.last_name}`
    : "vierge";
  return `${consentCode(kind)}_${safeFileToken(who)}`;
}

/**
 * Champs d’identité du signataire, PRÉ-REMPLIS depuis la fiche salarié.
 * Vide = ligne pointillée à compléter à la main (jamais inventé).
 * `ar` = intitulé arabe MSA en script natif (HTML) ; le PDF reste en FR uniquement.
 */
export function consentIdentityFields(employee?: Employee): { fr: string; ar: string; arLat?: string; value?: string; required?: boolean }[] {
  const person = employee ? `${employee.first_name} ${employee.last_name}`.trim() : "";
  return [
    { fr: "Salarié (nom et prénom)", ar: "الأجير (الاسم والنسب)", arLat: "al-ajir", required: true, value: person || undefined },
    { fr: "Matricule", ar: "رقم التسجيل", arLat: "raqm at-tasjil", value: employee?.matricule?.trim() || undefined },
    { fr: "CIN (présentée à vue, non conservée)", ar: "بطاقة التعريف الوطنية (تُقدَّم للاطّلاع فقط)", arLat: "bitaqat at-ta3rif", value: employee?.cin?.trim() || undefined },
    { fr: "Poste", ar: "المنصب", arLat: "al-mansib", value: employee?.position?.trim() || undefined },
  ];
}

/**
 * Données manquantes pour un consentement pleinement pré-rempli.
 * Un salarié sans nom est exclu du lot groupé (signalé, jamais deviné).
 */
export function consentMissing(employee: Employee): string[] {
  const out: string[] = [];
  if (!employee.first_name.trim() || !employee.last_name.trim()) out.push("Nom et prénom");
  if (!employee.matricule?.trim()) out.push("Matricule (réservé paie)");
  if (!employee.cin?.trim()) out.push("CIN (à présenter à vue)");
  if (!employee.position?.trim()) out.push("Poste");
  return out;
}

/** Un consentement prêt à rendre : formulaire + salarié + manquants. */
export interface CndpConsentJob {
  kind: CndpConsentKind;
  code: string;
  employee?: Employee;
  missing: string[];
}

/** Construit les jobs d’un lot : salariés triés (nom, prénom), sans-nom exclus. */
export function buildConsentJobs(kind: CndpConsentKind, employees: Employee[]): { jobs: CndpConsentJob[]; skipped: number } {
  const sorted = [...employees].sort((a, b) =>
    `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`, "fr"),
  );
  const jobs: CndpConsentJob[] = [];
  let skipped = 0;
  for (const e of sorted) {
    if (!e.first_name.trim() || !e.last_name.trim()) { skipped += 1; continue; }
    jobs.push({ kind, code: consentCode(kind), employee: e, missing: consentMissing(e) });
  }
  return { jobs, skipped };
}

function consentCheckHtml(kind: CndpConsentKind): string {
  return kind === "pointage"
    ? `<div class="check">☐ J’ai été informé(e) du pointage quotidien de mon site et j’y consens pour l’établissement de ma paie. / تم إعلامي بتتبع الحضور اليومي وأوافق عليه لأجل أجري.<br>☐ Je joins une copie de ma CIN (présentée à vue, non conservée en base sauf F211). / أرفق نسخة بطاقتي (للاطّلاع فقط).</div>`
    : `<div class="check">☐ J’ai été informé(e) de la vidéosurveillance de mon site (panneaux affichés aux entrées) et de mes droits. / تم إعلامي بالمراقبة بالفيديو (لافتات عند المداخل) وبحقوقي.<br>☐ Je reconnais que les images ne servent ni à évaluer mon travail ni à me surveiller nominativement. / أقر بأن الصور لا تُستعمل لتقييم عملي ولا لتتبعي فرديا.</div>`;
}

function consentNoticeHtml(kind: CndpConsentKind): string {
  const notice = kind === "pointage" ? pointageNotice() : videoNotice();
  return `<div class="check" style="border:1px solid #999;background:#f7f7f7;padding:10px"><div>${notice.fr}</div>`
    + `<div dir="rtl" lang="ar" style="margin-top:6px;color:#1d4d1d">${notice.ar}</div></div>`;
}

function consentFooterHtml(kind: CndpConsentKind, firmName: string): string {
  void kind;
  return `<p class="small">Données traitées sous la responsabilité de ${escH(firmName)} (responsable du traitement, art. 5). `
    + `Droits d’accès, de rectification et d’opposition (art. 7 à 9) : demande écrite au service RH, réponse sous trente (30) jours. `
    + `Document à conserver cinq (5) ans avec le dossier du personnel. / تُعالَج المعطيات تحت مسؤولية ${escH(firmName)}. `
    + `الحقوق بمطلب كتابي، والجواب خلال ثلاثين يوما. يُحفظ خمس سنوات.</p>`;
}

/**
 * CNDP-PTG / CNDP-VID — formulaire bilingue PRÉ-REMPLI (famille C).
 * Page de garde au code famille, identité du signataire pré-remplie, cases,
 * signatures, pied de version. Impression via le navigateur (arabe fidèle).
 */
export function buildCndpConsentHtml(
  firm: Firm,
  site: string,
  kind: CndpConsentKind,
  employee?: Employee,
): string {
  const code = consentCode(kind);
  const titleFr = kind === "pointage"
    ? "Consentement — Pointage et contrôle des horaires"
    : "Information — Vidéosurveillance du site";
  const titleAr = kind === "pointage"
    ? "الموافقة — تتبع الحضور ومراقبة أوقات العمل"
    : "الإعلام — المراقبة بالفيديو للموقع";
  const entityLine = `${firm.name}${firm.city ? ` — ${firm.city}` : ""}`;
  const fields = consentIdentityFields(employee);
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${code} — ${escH(titleFr)} — ${escH(firm.name)}</title>
<style>${FORM_CSS}</style></head><body>`
    + coverHtml({
      code,
      titleFr: employee ? `${titleFr} — ${employee.first_name} ${employee.last_name}` : `${titleFr} (vierge)`,
      titleAr,
      entityLine,
      siteLine: site?.trim() ? `Site : ${site.trim()}` : "Site : ………………",
      version: CNDP_PACK_VERSION,
      warnFr: kind === "videosurveillance"
        ? "Formulaire <b>d’information</b> (pas de consentement) : la vidéosurveillance relève de l’<b>autorisation préalable F211</b>."
        : "Formulaire de <b>consentement individuel</b> — pointage <b>non biométrique</b> (F112). Tout dispositif biométrique bascule en F211.",
    })
    + `<div class="sec"><h2><span>1 — Salarié signataire</span><span dir="rtl" lang="ar">الأجير الموقّع</span></h2>`
    + fields.map((f) => `<div class="fld"><div class="lbl"><span class="fr">${escH(f.fr)}${f.required ? `<span class="badge req">Obligatoire</span>` : ""}</span><span class="ar" dir="rtl" lang="ar">${escH(f.ar ?? "")}</span></div><div class="box">${escH(f.value ?? "")}</div></div>`).join("")
    + `</div>`
    + `<div class="sec"><h2><span>2 — Information et consentement</span><span dir="rtl" lang="ar">الإعلام والموافقة</span></h2>`
    + consentNoticeHtml(kind) + consentCheckHtml(kind) + `</div>`
    + `<div class="sec signzone"><h2><span>3 — Signatures</span><span dir="rtl" lang="ar">التوقيعات</span></h2>`
    + signaturesHtml()
    + `<div class="fld" style="margin-top:8px"><div class="lbl"><span class="fr">Pour l’employeur (nom, qualité)</span><span class="ar" dir="rtl" lang="ar">عن المشغّل</span></div><div class="box">${escH(`${firm.signatory_name ?? ""} — ${firm.signatory_role ?? ""}`.replace(/^ — | — $/g, "").trim())}</div></div>`
    + `</div>`
    + consentFooterHtml(kind, firm.name)
    + footerHtml(code, CNDP_PACK_VERSION)
    + `</body></html>`;
}

/** Ouvre l’aperçu HTML bilingue (impression → PDF navigateur, arabe fidèle). */
export function previewCndpConsentHtml(firm: Firm, site: string, kind: CndpConsentKind, employee?: Employee): void {
  const html = buildCndpConsentHtml(firm, site, kind, employee);
  const w = window.open("", "_blank");
  if (!w) return;
  w.document.write(html);
  w.document.close();
}

/* ------------------------------------------- PDF : individuel + groupe ------------------------------------------- */

/** Dessine un consentement pré-rempli dans un doc existant (logo déjà chargé). */
function renderConsentInto(
  doc: jsPDF,
  pal: ReturnType<typeof firmPalette>,
  cur: Cursor,
  firm: Firm,
  site: string,
  kind: CndpConsentKind,
  employee?: Employee,
): void {
  const code = consentCode(kind);
  const titleFr = kind === "pointage"
    ? "Consentement — Pointage et contrôle des horaires"
    : "Information — Vidéosurveillance du site";
  const who = employee ? ` — ${employee.first_name} ${employee.last_name}` : " (vierge)";
  cur.y = drawTitleBox(doc, pal, `[${code}] ${titleFr}${who}`, cur.y) + 4;
  pdfArabicCartouche(doc, pal, cur);
  doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
  for (const line of doc.splitTextToSize(pdfText(
    `${firm.name}${firm.city ? ` — ${firm.city}` : ""} — Site : ${site?.trim() || "à compléter"} — ${CNDP_PACK_VERSION}. `
    + (kind === "videosurveillance"
      ? "Formulaire d’information (autorisation préalable F211)."
      : "Consentement individuel — pointage non biométrique (F112). Biométrie → F211."),
  ), CW) as string[]) {
    ensure(cur, 6);
    doc.text(line, M, cur.y);
    cur.y += lineHeight(FS.note, 1.25);
  }
  cur.y += 2;
  pdfSectionTitle(doc, pal, cur, "1 — Salarié signataire");
  for (const f of consentIdentityFields(employee)) {
    pdfFieldLine(doc, pal, cur, { fr: f.fr, ar: f.ar, required: f.required, value: f.value });
  }
  pdfSectionTitle(doc, pal, cur, "2 — Information et consentement");
  const notice = kind === "pointage" ? pointageNotice() : videoNotice();
  doc.setFont(FONT, "normal").setFontSize(FS.note).setTextColor(...pal.ink);
  for (const line of doc.splitTextToSize(pdfText(notice.fr.replace(/[«»]/g, "")), CW) as string[]) {
    ensure(cur, 6);
    doc.text(line, M, cur.y);
    cur.y += lineHeight(FS.note, 1.25);
  }
  cur.y += 2;
  ensure(cur, 8);
  doc.setFont(FONT, "normal").setFontSize(FS.body).setTextColor(...pal.ink);
  const checks = kind === "pointage"
    ? ["[ ] Informé(e) du pointage quotidien, j’y consens pour l’établissement de ma paie.", "[ ] CIN jointe (présentée à vue, non conservée sauf F211)."]
    : ["[ ] Informé(e) de la vidéosurveillance (panneaux aux entrées) et de mes droits.", "[ ] Les images ne servent ni à évaluer mon travail ni à me surveiller."];
  for (const c of checks) {
    for (const line of doc.splitTextToSize(pdfText(c), CW) as string[]) {
      ensure(cur, 6);
      doc.text(line, M, cur.y);
      cur.y += lineHeight(FS.body, 1.1);
    }
    cur.y += 1;
  }
  anchorBottom(cur, 92); // signatures plaquées en bas de page (documents d'une page)
  pdfSectionTitle(doc, pal, cur, "3 — Signatures");
  ensureBlock(cur, 34); // bas de page insécable : jamais de signature orpheline
  doc.setFont(FONT, "normal").setFontSize(FS.body).setTextColor(...pal.ink);
  for (const line of ["Fait à ………………, le ……/……/…………", "Signature du salarié (précédée de « Lu et approuvé ») :"] as string[]) {
    ensure(cur, 8);
    doc.text(pdfText(line), M, cur.y);
    const w = doc.getTextWidth(pdfText(line));
    doc.setDrawColor(150, 150, 150).setLineWidth(0.2);
    doc.line(M + w + 2, cur.y + 0.8, Math.min(M + w + 62, M + CW), cur.y + 0.8);
    cur.y += lineHeight(FS.body, 1.25);
  }
  // Bloc employeur au gabarit officiel (\signaturemiya) : nom + fonction à droite.
  drawSignatureRight(
    doc,
    pal,
    cur,
    (firm.signatory_name ?? "").trim() || firm.name,
    (firm.signatory_role ?? "").trim(),
  );
  cur.y += 2;
  doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
  for (const line of doc.splitTextToSize(pdfText(
    "Loi n° 09-08 — droits d’accès, de rectification, d’opposition (art. 7 à 9) auprès du service RH. Conservation : cinq (5) ans.",
  ), CW) as string[]) {
    ensure(cur, 6);
    doc.text(line, M, cur.y);
    cur.y += lineHeight(FS.note, 1.25);
  }
}

function docFooters(doc: jsPDF, firm: Firm, pal: ReturnType<typeof firmPalette>): void {
  paintFooters(doc, firm, pal);
}

/** PDF individuel pré-rempli (téléchargement navigateur). */
export async function exportCndpConsentPdf(
  firm: Firm,
  site: string,
  kind: CndpConsentKind,
  employee?: Employee,
): Promise<void> {
  const pal = firmPalette(firm);
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  doc.setProperties({ title: `${consentCode(kind)} — ${employee ? `${employee.first_name} ${employee.last_name}` : "vierge"} — ${firm.name}` });
  const logo = await loadLogo(firmLogoPath(firm));
  const cur: Cursor = { doc, firm, pal, y: drawFullHeader(doc, firm, logo, pal), page: 1 };
  renderConsentInto(doc, pal, cur, firm, site, kind, employee);
  docFooters(doc, firm, pal);
  doc.save(`${consentFileBase(kind, employee)}.pdf`);
}

/** PDF GROUPE : garde + sommaire nominatif + une section par salarié (saut de page). */
export async function exportCndpGroupPdf(
  firm: Firm,
  site: string,
  kind: CndpConsentKind,
  jobs: CndpConsentJob[],
): Promise<void> {
  const code = consentCode(kind);
  const pal = firmPalette(firm);
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  doc.setProperties({ title: `${code} — LOT GROUPE (${jobs.length}) — ${firm.name}` });
  const logo = await loadLogo(firmLogoPath(firm));
  const cur: Cursor = { doc, firm, pal, y: drawFullHeader(doc, firm, logo, pal), page: 1 };
  cur.y = drawTitleBox(doc, pal, `[${code}] LOT GROUPE — ${jobs.length} CONSENTEMENT(S)`, cur.y) + 4;
  pdfArabicCartouche(doc, pal, cur);
  doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
  for (const line of doc.splitTextToSize(pdfText(
    `${firm.name}${firm.city ? ` — ${firm.city}` : ""} — Site : ${site?.trim() || "tous"} — ${CNDP_PACK_VERSION}. Chaque section commence sur une page distincte, prête à détacher et faire signer.`,
  ), CW) as string[]) {
    ensure(cur, 6);
    doc.text(line, M, cur.y);
    cur.y += lineHeight(FS.note, 1.25);
  }
  cur.y += 2;
  autoTable(doc, {
    startY: cur.y,
    head: [[pdfText("N°"), pdfText("Salarié"), pdfText("Matricule"), pdfText("À compléter à la main")]],
    body: jobs.map((j, i) => [
      String(i + 1),
      pdfText(`${j.employee?.first_name ?? ""} ${j.employee?.last_name ?? ""}`.trim()),
      pdfText(j.employee?.matricule?.trim() || "—"),
      pdfText(j.missing.length ? j.missing.join(" ; ") : "complet"),
    ]),
    ...tableStyles(pal),
    styles: { ...tableStyles(pal).styles, fontSize: 9 },
    margin: tableMargin(M),
  });
  afterTable(cur, 3);
  const missingAll = jobs.filter((j) => j.missing.length);
  if (missingAll.length) {
    doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
    doc.text(pdfText(`${missingAll.length} fiche(s) avec compléments manuscrits (pointillés).`), M, cur.y);
    cur.y += lineHeight(FS.note, 1.25) + 2;
  }
  jobs.forEach((j) => {
    newPage(cur); // en-tête courant dessiné — jamais de page sans haut de page
    renderConsentInto(doc, pal, cur, firm, site, kind, j.employee);
  });
  docFooters(doc, firm, pal);
  const siteTok = safeFileToken(site) || "tous-sites";
  doc.save(`${code}_${safeFileToken(firm.id)}_${siteTok}_GROUPE-${jobs.length}.pdf`);
}

/** ZIP du lot : un PDF par salarié + SOMMAIRE.csv (nominatif + manquants). Logo chargé une seule fois. */
export async function exportCndpZip(
  firm: Firm,
  site: string,
  kind: CndpConsentKind,
  jobs: CndpConsentJob[],
): Promise<void> {
  const code = consentCode(kind);
  const logo = await loadLogo(firmLogoPath(firm));
  const zip = new JSZip();
  const sommaire: string[][] = [["N°", "Salarié", "Matricule", "Fichier", "À compléter à la main"]];
  let n = 0;
  for (const j of jobs) {
    n += 1;
    const pal = firmPalette(firm);
    const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    const cur: Cursor = { doc, firm, pal, y: drawFullHeader(doc, firm, logo, pal), page: 1 };
    renderConsentInto(doc, pal, cur, firm, site, kind, j.employee);
    paintFooters(doc, firm, pal);
    const base = consentFileBase(kind, j.employee);
    const blob = doc.output("blob") as Blob;
    zip.file(`${base}.pdf`, blob);
    const who = `${j.employee?.first_name ?? ""} ${j.employee?.last_name ?? ""}`.trim();
    sommaire.push([String(n), who, j.employee?.matricule?.trim() || "", `${base}.pdf`, j.missing.join(" ; ") || "complet"]);
  }
  const csv = sommaire.map((r) => r.map((c) => `"${c.replace(/"/g, "\"\"")}"`).join(";")).join("\r\n");
  zip.file("SOMMAIRE.csv", `\uFEFF${csv}`);
  const out = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
  const url = URL.createObjectURL(out);
  const a = document.createElement("a");
  a.href = url;
  const siteTok = safeFileToken(site) || "tous-sites";
  a.download = `${code}_${safeFileToken(firm.id)}_${siteTok}_LOT-${jobs.length}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/* ------------------------------------------------- exports dossier entité ------------------------------------------------- */

export function cndpPackFileName(firmId: string, ext: string): string {
  return `CNDP_${firmId}_${CNDP_PACK_VERSION}.${ext}`;
}

/** PDF du DOSSIER ENTITÉ (4 fiches F112/F211/F118 + registre) — à recopier sur cndp.ma, sans signature salarié. */
export async function exportCndpPdf(firm: Firm, packs: CndpPack[], sites: string[]): Promise<void> {
  const pal = firmPalette(firm);
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  doc.setProperties({ title: `Dossier CNDP entité — ${firm.name}` });
  const logo = await loadLogo(firmLogoPath(firm));
  const cur: Cursor = { doc, firm, pal, y: drawFullHeader(doc, firm, logo, pal), page: 1 };
  cur.y = drawTitleBox(doc, pal, `[${DOSSIER_ENTITE_CODE}] FICHES F112 / F211 / F118`, cur.y) + 4;
  doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
  for (const line of doc.splitTextToSize(
    pdfText(`${firm.name} — Sites : ${sites.join(" ; ") || "à compléter"} — ${CNDP_PACK_VERSION}. Une entité = une déclaration. Fiches à recopier sur cndp.ma (téléportail) — ce dossier ne contient AUCUN formulaire à faire signer (voir codes CNDP-PTG / CNDP-VID). Textes de référence : loi 09-08 + délibérations CNDP. Validation juridique recommandée.`),
    CW,
  ) as string[]) {
    ensure(cur, 6);
    doc.text(line, M, cur.y);
    cur.y += lineHeight(FS.note, 1.25);
  }
  cur.y += 3;
  for (const pack of packs) {
    ensure(cur, 30);
    doc.setFont(FONT, "bold").setFontSize(FS.section).setTextColor(...pal.deep);
    doc.text(pdfText(`${pack.form} — ${pack.titleFr}`), M, cur.y);
    cur.y += lineHeight(FS.section, 1.1);
    doc.setDrawColor(...pal.olive).setLineWidth(0.3);
    doc.line(M, cur.y, M + CW, cur.y);
    cur.y += 4;
    doc.setFont(FONT, "italic").setFontSize(FS.note).setTextColor(...pal.muted);
    for (const line of doc.splitTextToSize(pdfText(`${pack.procedureFr}. ${pack.qualificationFr}`), CW) as string[]) {
      ensure(cur, 6);
      doc.text(line, M, cur.y);
      cur.y += lineHeight(FS.note, 1.25);
    }
    cur.y += 2;
    autoTable(doc, {
      startY: cur.y,
      head: [[pdfText("Rubrique"), pdfText("Valeur à saisir sur cndp.ma")]],
      body: pack.fiche.map((l) => {
        const i = l.indexOf(":");
        return i > 0 ? [pdfText(l.slice(0, i).trim()), pdfText(l.slice(i + 1).trim())] : [pdfText("Note"), pdfText(l)];
      }),
      ...tableStyles(pal),
      styles: { ...tableStyles(pal).styles, fontSize: 8.5 },
      margin: tableMargin(M),
    });
    afterTable(cur, 3);
  }
  paintFooters(doc, firm, pal);
  doc.save(cndpPackFileName(firm.id, "pdf"));
}

/** Classeur Excel : NOTICE + FICHES (prêtes à recopier) + REGISTRE + SITES. */
export function exportCndpWorkbook(firm: Firm, packs: CndpPack[], sites: string[]): void {
  const notice: string[][] = [
    [`[${DOSSIER_ENTITE_CODE}] DOSSIER CNDP ENTITÉ — ${firm.name} — ${CNDP_PACK_VERSION}`],
    [`ملف حماية المعطيات (الملف الخاص بالمقاولة) — ${firm.name}`],
    [],
    ["Ce classeur est le DOSSIER DE L’ENTITÉ (à recopier sur cndp.ma). Il ne contient AUCUN formulaire à faire signer."],
    ["Les formulaires à signer sont les consentements pré-remplis par salarié (CNDP-PTG / CNDP-VID, page CNDP)."],
    [],
    ["Mode d’emploi"],
    ["1. Une entité = une déclaration : ce classeur ne couvre que l’entité active."],
    ["2. Recopiez chaque fiche (F112 / F211 / F118) dans le téléportail cndp.ma, sans inventer les [À COMPLÉTER]."],
    ["3. Faites signer les consentements (pointage, vidéosurveillance) par site, conservez 5 ans."],
    ["4. Posez les panneaux vidéo avant la mise en service, paramétrez 30 jours d’écrasement."],
    ["5. Faites valider tout cas non routinier (biométrie, CIN stockée, transfert) par le conseil juridique."],
  ];
  const fiches: string[][] = [["Formulaire", "Traitement", "Rubrique", "Valeur à saisir"]];
  for (const p of packs) for (const l of p.fiche) {
    const i = l.indexOf(":");
    fiches.push([p.form, p.titleFr, i > 0 ? l.slice(0, i).trim() : "Note", i > 0 ? l.slice(i + 1).trim() : l]);
  }
  const registre: string[][] = [
    ["N°", "Intitulé", "Formalité", "Réf. CNDP", "Statut", "Date", "Révision"],
    ...packs.map((p, i) => [String(i + 1), p.titleFr, p.procedureFr, p.form, "à déposer", "", "annuelle"]),
  ];
  const sitesRows: string[][] = [
    ["Site", "Pointage (F112)", "Vidéosurveillance (F211)", "Panneau posé", "30 jours paramétrés"],
    ...sites.map((s) => [s, "oui", "à confirmer", "", ""]),
  ];
  const wb = XLSX.utils.book_new();
  const wsN = XLSX.utils.aoa_to_sheet(notice);
  wsN["!cols"] = [{ wch: 120 }];
  XLSX.utils.book_append_sheet(wb, wsN, CNDP_SHEET_NOTICE);
  const wsF = XLSX.utils.aoa_to_sheet(fiches);
  wsF["!cols"] = [{ wch: 12 }, { wch: 40 }, { wch: 44 }, { wch: 80 }];
  wsF["!freeze"] = { xSplit: 0, ySplit: 1, topLeftCell: "A2", activePane: "bottomRight", state: "frozen" };
  XLSX.utils.book_append_sheet(wb, wsF, CNDP_SHEET_FICHES);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(registre), CNDP_SHEET_REGISTRE);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sitesRows), CNDP_SHEET_SITES);
  XLSX.writeFile(wb, cndpPackFileName(firm.id, "xlsx"));
}
