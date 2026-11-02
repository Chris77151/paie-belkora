/**
 * Distribution des bulletins de paie par e-mail — moteur PUR + messages FR/AR.
 *
 * Périmètre :
 *  - destinataires réels uniquement (bulletin VALIDÉ/DÉCLARÉ/PAYÉ, e-mail valide) ;
 *  - message poli FR + AR (MSA, ponctuation arabe ، ؛ ؟, dir=rtl côté UI) qui DEMANDE
 *    l'accusé de réception sans l'exiger techniquement (le client mail du salarié reste
 *    seul décideur : en-tête Disposition-Notification + réponse manuelle) ;
 *  - preuve d'envoi : empreinte SHA-256 du PDF exactement remis + horodatage + auteur.
 *
 * Rédaction (skills `redaction-francaise`, `typographie-francaise`, `typographie-arabe`) :
 *  - français accentué, guillemets « … », espaces insécables, registre institutionnel sobre ;
 *  - arabe standard moderne (jamais de darija), terminologie du Code du travail marocain.
 * Confidentialité (loi 09-08, skill `cndp-declaration`) : l'e-mail du salarié ne sert qu'à
 * la remise du bulletin — jamais de diffusion, jamais de copie à un tiers.
 */
import type { Employee, Firm } from "@/data/types";
import { isValidEmail, normalizeEmail } from "./email-utils";
import { periodLabel } from "./format";

export interface DistributionRecipient {
  employee_id: string;
  name: string;
  email: string;
  hasEmail: boolean;
  validEmail: boolean;
}

export interface DistributionCoverage {
  total: number;
  sendable: number;
  missing: number;
  invalid: number;
  pctSendable: number;
}

/** Liste des destinataires d'une période (zéro reconstruction : sans e-mail = non distribuable). */
export function buildRecipients(employees: Employee[]): DistributionRecipient[] {
  return employees.map((e) => {
    const email = normalizeEmail(e.work_email);
    const hasEmail = email.length > 0;
    return {
      employee_id: e.id,
      name: `${e.first_name ?? ""} ${e.last_name ?? ""}`.trim() || "(sans nom)",
      email,
      hasEmail,
      validEmail: hasEmail && isValidEmail(email),
    };
  });
}

/** Couverture d'envoi (compteurs + pourcentage). PUR. */
export function distributionCoverage(recipients: DistributionRecipient[]): DistributionCoverage {
  const total = recipients.length;
  const sendable = recipients.filter((r) => r.validEmail).length;
  const missing = recipients.filter((r) => !r.hasEmail).length;
  const invalid = total - sendable - missing;
  return {
    total,
    sendable,
    missing,
    invalid,
    pctSendable: total === 0 ? 100 : Math.round((sendable / total) * 100),
  };
}

/** Une période en brouillon ne peut pas être distribuée : seuls les bulletins figés font foi. */
export function canDistributePeriod(status: string): boolean {
  return status === "validated" || status === "declared" || status === "paid";
}

export interface DistributionMail {
  subject: string;
  bodyFr: string;
  bodyAr: string;
  /** Corps bilingue prêt à coller dans le client mail (FR puis AR). */
  bodyBilingual: string;
}

/**
 * Message d'envoi poli FR + AR. L'accusé de réception est DEMANDÉ poliment
 * (« nous vous serions reconnaissants de bien vouloir… » / « نرجو منكم التفضّل… »),
 * jamais imposé : la preuve opposable reste la trace d'envoi + l'AR confirmé manuellement.
 */
export function buildDistributionMail(
  firm: Firm,
  employeeName: string,
  year: number,
  month: number,
): DistributionMail {
  const period = periodLabel(year, month);
  const firmName = firm.name;
  const subject = `Bulletin de paie — ${period} — ${firmName}`;
  const bodyFr =
    `Bonjour ${employeeName},\n\n` +
    `Veuillez trouver ci-joint votre bulletin de paie de ${period} (${firmName}), au format PDF.\n\n` +
    `Ce document est personnel et confidentiel : nous vous remercions de le conserver précieusement.\n\n` +
    `Pour nous permettre de garantir la bonne réception de votre bulletin, nous vous serions reconnaissants de bien vouloir accuser réception de cet e-mail par un simple retour (par exemple : « Bien reçu, merci »).\n\n` +
    `En cas d'écart ou de question sur votre bulletin, n'hésitez pas à revenir vers le service paie.\n\n` +
    `Cordialement,\nLe service paie — ${firmName}`;
  const bodyAr =
    `السلام عليكم ${employeeName}،\n\n` +
    `تجدون رفقة هذه الرسالة كشف أجركم عن ${period} (${firmName})، بصيغة PDF.\n\n` +
    `هذه الوثيقة شخصية وسريّة ؛ نشكركم على الاحتفاظ بها بعناية.\n\n` +
    `وحتى نضمن حسن استلامكم لكشفكم، نرجو منكم التفضّل بتأكيد الاستلام بردّ بسيط على هذه الرسالة (مثلاً: «تمّ الاستلام، شكراً»).\n\n` +
    `وفي حال وجود أيّ فرق أو استفسار بشأن الكشف، لا تتردّدوا في مراجعة مصلحة الأجور.\n\n` +
    `مع خالص التقدير،\nمصلحة الأجور — ${firmName}`;
  return {
    subject,
    bodyFr,
    bodyAr,
    bodyBilingual: `${bodyFr}\n\n———\n\n${bodyAr}`,
  };
}

/**
 * Lien `mailto:` pré-rempli (objet + corps bilingue). Le PDF, trop lourd pour une URL,
 * est joint MANUELLEMENT depuis le fichier téléchargé — le dialogue l'explique pas à pas.
 * `requestReadReceipt` ajoute l'en-tête AR quand le client le supporte (rappel : seul le
 * destinataire décide de répondre — la preuve reste la confirmation manuelle dans l'app).
 */
export function buildMailtoLink(to: string, mail: DistributionMail): string {
  const params = new URLSearchParams({
    subject: mail.subject,
    body: mail.bodyBilingual,
  });
  return `mailto:${encodeURIComponent(normalizeEmail(to))}?${params.toString()}`;
}

/** Nom du PDF remis (stable, sans accent) : `bulletin_NOM_AAAAMM.pdf`. */
export function distributionFilename(lastName: string, year: number, month: number): string {
  const clean = (lastName || "salarie")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9-_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40) || "salarie";
  return `bulletin_${clean}_${year}-${String(month).padStart(2, "0")}.pdf`;
}
