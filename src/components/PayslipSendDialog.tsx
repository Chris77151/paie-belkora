/**
 * Distribution des bulletins de paie par e-mail — dialogue « Envoyer ».
 *
 * Conditions : période VALIDÉE / DÉCLARÉE / PAYÉE uniquement (bulletins figés).
 * Chaque envoi :
 *  1. produit le PDF EXACT remis (même moteur que l'export groupé),
 *  2. le fait télécharger (pièce à joindre manuellement — `mailto:` ne joint pas),
 *  3. ouvre le client mail pré-rempli (objet + message poli FR/AR qui demande l'AR),
 *  4. consigne la PREUVE (empreinte SHA-256, horodatage, auteur, destinataire figé).
 * L'accusé de réception est confirmé MANUELLEMENT à réception de la réponse du salarié.
 */
import { useMemo, useState } from "react";
import { CheckCircle2, Copy, RotateCcw, Send, X } from "@/components/icons";
import { actions, useStore } from "@/data/store";
import { useT } from "@/lib/i18n";
import type { Employee, Firm, PayrollPeriod, Payslip } from "@/data/types";
import type { PayrollResult } from "@/lib/payroll-engine";
import type { PayslipView } from "@/lib/payslip";
import { buildPayslipDoc } from "@/lib/payslip";
import {
  buildDistributionMail,
  buildMailtoLink,
  buildRecipients,
  canDistributePeriod,
  distributionCoverage,
  distributionFilename,
} from "@/lib/payslip-distribution";
import { isValidEmail } from "@/lib/email-utils";
import { sha256Hex } from "@/lib/attachments";
import { putBinary } from "@/lib/blob-store";
import { dateTimeFr, periodLabel } from "@/lib/format";
import { Button, Badge, Table, Td, Th } from "@/components/ui/kit";

export interface SendRow {
  emp: Employee;
  slip: Payslip;
  result: PayrollResult;
}

export default function PayslipSendDialog({
  firm,
  year,
  month,
  period,
  rows,
  viewOf,
  onClose,
}: {
  firm: Firm;
  year: number;
  month: number;
  period: PayrollPeriod;
  rows: SendRow[];
  viewOf: (emp: Employee, result: PayrollResult, input: Payslip["input"], slip?: Payslip) => PayslipView;
  onClose: () => void;
}) {
  const t = useT();
  const s = useStore();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sendingAll, setSendingAll] = useState(false);
  const [copied, setCopied] = useState(false);

  const recipients = useMemo(
    () => buildRecipients(rows.map((r) => r.emp)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows.map((r) => r.emp.id).join(","), rows.map((r) => r.emp.work_email ?? "").join("|")],
  );
  const coverage = useMemo(() => distributionCoverage(recipients), [recipients]);
  const allowed = canDistributePeriod(period.status);

  const dists = useMemo(
    () => (s.payslipDistributions ?? []).filter((d) => d.period_id === period.id),
    [s.payslipDistributions, period.id],
  );
  const distByEmp = useMemo(() => new Map(dists.map((d) => [d.employee_id, d])), [dists]);
  const ackCount = dists.filter((d) => d.status === "accuse").length;

  // Aperçu du message (premier destinataire distribuable, sinon générique).
  const previewEmp = rows.find((r) => isValidEmail(r.emp.work_email))?.emp;
  const previewMail = useMemo(
    () =>
      buildDistributionMail(
        firm,
        previewEmp ? `${previewEmp.first_name} ${previewEmp.last_name}` : "Prénom Nom",
        year,
        month,
      ),
    [firm, previewEmp, year, month],
  );

  async function sendOne(row: SendRow): Promise<boolean> {
    const to = (row.emp.work_email ?? "").trim();
    if (!isValidEmail(to) || !allowed) return false;
    setBusyId(row.emp.id);
    try {
      // 1) PDF EXACT remis (même moteur que l'export).
      const view = viewOf(row.emp, row.result, row.slip.input, row.slip);
      const doc = await buildPayslipDoc(view);
      const filename = distributionFilename(row.emp.last_name, year, month);
      const blob: Blob = doc.output("blob");
      const sha = await sha256Hex(await blob.arrayBuffer());

      // 2) Téléchargement (le `mailto:` ne peut pas joindre le fichier seul).
      doc.save(filename);

      // 3) Client mail pré-rempli (objet + FR/AR + demande polie d'AR).
      const mail = buildDistributionMail(firm, `${row.emp.first_name} ${row.emp.last_name}`, year, month);
      window.location.href = buildMailtoLink(to, mail);

      // 4) PREUVE : archive du PDF + trace journal + distribution.
      const eventId = actions.recordDocGeneration({
        firm_id: firm.id,
        doc_type: "bulletin",
        format: "email",
        employee_id: row.emp.id,
        subject: `${row.emp.first_name} ${row.emp.last_name} — ${to}`,
        period_year: year,
        period_month: month,
      });
      try {
        await putBinary(eventId, blob, filename);
        actions.setDocArchive(eventId, { filename, size: blob.size, sha256: sha });
      } catch {
        /* archive indisponible : la trace d'envoi reste, sans pièce jointe */
      }
      const distId = actions.recordDistribution({
        firm_id: firm.id,
        period_id: period.id,
        employee_id: row.emp.id,
        year,
        month,
        recipient_email: to.toLowerCase(),
        recipient_name: `${row.emp.first_name} ${row.emp.last_name}`,
        bulletin_filename: filename,
        bulletin_sha256: sha,
      });
      try {
        await putBinary(distId, blob, filename);
      } catch {
        /* preuve déjà portée par le hash ; le binaire est un confort */
      }
      return true;
    } finally {
      setBusyId(null);
    }
  }

  async function sendAll() {
    setSendingAll(true);
    try {
      for (const row of rows) {
        if (!isValidEmail(row.emp.work_email)) continue;
        if (distByEmp.get(row.emp.id)?.status === "accuse") continue;
        // eslint-disable-next-line no-await-in-loop
        await sendOne(row);
      }
    } finally {
      setSendingAll(false);
    }
  }

  function copyMessage() {
    void navigator.clipboard?.writeText(`Objet : ${previewMail.subject}\n\n${previewMail.bodyBilingual}`)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => undefined);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4" onClick={onClose}>
      <div
        className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-lg bg-card p-4 shadow-2xl sm:p-6 scrollbar-thin"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-start justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-display">
            <Send size={18} className="text-primary" /> {t("pay.send.title")}
          </h2>
          <Button variant="ghost" size="icon" onClick={onClose}><X size={18} /></Button>
        </div>
        <p className="mb-4 text-sm text-muted-foreground">
          {t("pay.send.sub")} {periodLabel(year, month)} · {firm.name} — {coverage.sendable}/{coverage.total}{" "}
          {t("pay.send.sendable")} ({ackCount} {t("pay.send.acked")}).
          {!allowed && (
            <span className="mt-1 block text-destructive">{t("pay.send.blockedDraft")}</span>
          )}
        </p>

        {!allowed ? (
          <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
            {t("pay.send.blockedDraftDetail")}
          </p>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Button onClick={() => void sendAll()} disabled={sendingAll || coverage.sendable === 0}>
                <Send size={16} /> {sendingAll ? t("pay.send.sending") : `${t("pay.send.sendAll")} (${coverage.sendable})`}
              </Button>
              <Button variant="outline" onClick={copyMessage}>
                <Copy size={15} /> {copied ? t("pay.send.copied") : t("pay.send.copyMsg")}
              </Button>
              <span className="ml-auto text-xs text-muted-foreground">
                {t("pay.send.proofNote")}
              </span>
            </div>

            {coverage.missing + coverage.invalid > 0 && (
              <p className="mb-3 rounded-md border border-warning/40 bg-warning/5 p-2.5 text-xs text-muted-foreground">
                {t("pay.send.missingNote")} : {coverage.missing} {t("pay.send.missing")} · {coverage.invalid}{" "}
                {t("pay.send.invalid")} — {t("pay.send.fixInFile")}
              </p>
            )}

            <div className="overflow-x-auto rounded-md border scrollbar-thin">
              <Table>
                <thead>
                  <tr>
                    <Th>{t("doc.employee")}</Th>
                    <Th>E-mail</Th>
                    <Th>{t("pay.send.colStatus")}</Th>
                    <Th className="text-right">{t("pay.send.colAction")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const ok = isValidEmail(row.emp.work_email);
                    const dist = distByEmp.get(row.emp.id);
                    return (
                      <tr key={row.emp.id} className="hover:bg-muted/40">
                        <Td>
                          <div className="font-medium">{row.emp.first_name} {row.emp.last_name}</div>
                          <div className="text-[11px] text-muted-foreground">{row.emp.matricule ?? "—"}</div>
                        </Td>
                        <Td className="text-xs">
                          {ok ? (
                            <span className="num">{(row.emp.work_email ?? "").trim().toLowerCase()}</span>
                          ) : (
                            <Badge tone="warning">{t("pay.send.noEmail")}</Badge>
                          )}
                        </Td>
                        <Td className="text-xs">
                          {!dist ? (
                            <Badge tone="muted">{t("pay.send.stNever")}</Badge>
                          ) : dist.status === "accuse" ? (
                            <span title={dist.acknowledged_at ? `${t("pay.send.ackAt")} ${dateTimeFr(dist.acknowledged_at)}` : ""}>
                              <Badge tone="success"><CheckCircle2 size={12} /> {t("pay.send.stAck")}</Badge>
                            </span>
                          ) : dist.status === "relance" ? (
                            <span title={`${t("pay.send.sentAt")} ${dateTimeFr(dist.sent_at)} · ${dist.bulletin_sha256.slice(0, 12)}…`}>
                              <Badge tone="warning"><RotateCcw size={12} /> {t("pay.send.stRetry")}</Badge>
                            </span>
                          ) : (
                            <span title={`${t("pay.send.sentAt")} ${dateTimeFr(dist.sent_at)} · ${dist.bulletin_sha256.slice(0, 12)}…`}>
                              <Badge tone="primary"><Send size={12} /> {t("pay.send.stSent")}</Badge>
                            </span>
                          )}
                        </Td>
                        <Td className="whitespace-nowrap text-right">
                          <div className="flex justify-end gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!ok || busyId === row.emp.id}
                              onClick={() => void sendOne(row)}
                              title={t("pay.send.sendOneHint")}
                            >
                              <Send size={13} /> {busyId === row.emp.id ? "…" : t("pay.send.sendOne")}
                            </Button>
                            {dist && dist.status !== "accuse" && (
                              <Button
                                variant="sage"
                                size="sm"
                                onClick={() => actions.acknowledgeDistribution(dist.id)}
                                title={t("pay.send.ackHint")}
                              >
                                <CheckCircle2 size={13} /> AR
                              </Button>
                            )}
                            {dist && dist.status !== "accuse" && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => actions.relanceDistribution(dist.id)}
                                title={t("pay.send.retryHint")}
                              >
                                <RotateCcw size={13} />
                              </Button>
                            )}
                          </div>
                          {dist && (
                            <div className="mt-1 text-[10.5px] text-muted-foreground">
                              {t("pay.send.sentAt")} {dateTimeFr(dist.sent_at)} · {dist.sent_by ?? "—"} · SHA{" "}
                              <span className="num">{dist.bulletin_sha256.slice(0, 12)}…</span>
                              {dist.acknowledged_at && (
                                <span className="block">
                                  {t("pay.send.ackAt")} {dateTimeFr(dist.acknowledged_at)} · {dist.acknowledged_by ?? "—"}
                                </span>
                              )}
                            </div>
                          )}
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>

            <details className="mt-4 rounded-md border border-border/60 bg-muted/20 p-3 text-xs">
              <summary className="cursor-pointer font-medium">
                {t("pay.send.previewTitle")} — « {previewMail.subject} »
              </summary>
              <p className="mt-2 whitespace-pre-wrap">{previewMail.bodyFr}</p>
              <p className="mt-3 whitespace-pre-wrap" dir="rtl" lang="ar">{previewMail.bodyAr}</p>
            </details>
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              {t("pay.send.howto")}
            </p>
          </>
        )}

        <div className="mt-5 flex justify-end">
          <Button variant="outline" onClick={onClose}>{t("btn.cancel")}</Button>
        </div>
      </div>
    </div>
  );
}
