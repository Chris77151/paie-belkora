import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  FileDown,
  FileText,
  Info,
  Lock,
  Printer,
  Send,
  Sheet,
  SlidersHorizontal,
  Trash2,
  Unlock,
  Wallet,
  X,
} from "@/components/icons";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import {
  actions, currentFirm, employeesOfFirm, getState, payslipsOfPeriod, uid, useStore,
} from "@/data/store";
import { useCanWrite } from "@/lib/auth";
import { useT } from "@/lib/i18n";
import type { DocFormat, Employee, Payslip, PayslipInput, SalaryAdvance } from "@/data/types";
import { computeFor, defaultInput, employeesExcludedNoCnss, employeesForNormalPayroll, indemnityYtd } from "@/lib/payroll-helpers";
import { joursMoisEntierByEmployee, paymentsOfFirmPeriod } from "@/lib/non-declares";
import { describeCap } from "@/lib/indemnites";
import type { IndemniteKey } from "@/lib/params";
import type { PayrollResult } from "@/lib/payroll-engine";
import {
  advanceBalanceAfter, advanceDueForPeriod, advanceOutstanding, advanceStartMonth, cappedAdvanceDeduction,
} from "@/lib/advance-engine";
import {
  Badge, Button, Card, CardContent, Field, Input, PageHeader, Select, StatusBadge, Table, Td, Th,
} from "@/components/ui/kit";
import { MONTHS_FR, mad, num, periodLabel } from "@/lib/format";
import { exportPayslipPdf, downloadTex, openHtmlPayslip, type PayslipView } from "@/lib/payslip";
import { getParams } from "@/lib/params";
import { YearSelect } from "@/components/YearSelect";
import { payslipLeave } from "@/lib/leave-balance";
import { buildSettlementReport } from "@/lib/payroll-settlement";
import { exportSettlementPdf, exportSettlementXlsx } from "@/lib/payroll-settlement-export";
import { PinPrompt } from "@/components/PinPrompt";
import PayslipSendDialog from "@/components/PayslipSendDialog";
import { isValidEmail } from "@/lib/email-utils";

export default function Payroll() {
  const s = useStore();
  const t = useT();
  const firm = currentFirm(s);
  const canEdit = useCanWrite(); // « lecture seule » : ni saisie, ni validation de période
  // Liste complète de la société (recherche/affichage des bulletins existants) ...
  const firmEmps = useMemo(() => employeesOfFirm(s, firm.id), [s, firm]);
  const [year, setYear] = useState(2026);
  const [month, setMonth] = useState(6);
  // ... et ceux de la PAIE NORMALE : employés du mois ET immatriculés CNSS.
  // Les sans-CNSS sont INTERDITS ici — ils basculent automatiquement dans le
  // volet « Salariés non déclarés » (même règle inversée, aucun salarié perdu).
  const emps = useMemo(() => employeesForNormalPayroll(firmEmps, year, month), [firmEmps, year, month]);
  const excludedNoCnss = useMemo(() => employeesExcludedNoCnss(firmEmps, year, month), [firmEmps, year, month]);
  const [editing, setEditing] = useState<Employee | null>(null);
  // Affichage de la « Partie réservée à l'employeur » (charges patronales) sur les bulletins exportés.
  const [showEmployer, setShowEmployer] = useState(true);

  // État de règlement : salariés déclarés de la période + solde par mode de règlement (bulletins figés).
  const settlement = useMemo(() => buildSettlementReport(s, firm, year, month), [s, firm, year, month]);

  const period = s.periods.find((p) => p.firm_id === firm.id && p.year === year && p.month === month);
  const locked = period?.status !== "draft" && period != null;

  // Clé stable de l'effectif de la période : change dès qu'un salarié entre/sort (ajout,
  // suppression, embauche/sortie), même à effectif constant — ce que `length` ne détecte pas.
  const rosterKey = emps.map((e) => e.id).sort().join(",");

  // Jours mois entier issus de la fiche d'émargement mois entier (Q1+Q2 additionnés),
  // par salarié de CETTE entité/mois — correspondance stricte firm_id + employee_id.
  // Actualise automatiquement les jours de la paie BROUILLON (déclarations facilitées).
  const joursEmargement = useMemo(
    () => joursMoisEntierByEmployee(paymentsOfFirmPeriod(s, firm.id, year, month)),
    [s.nonDeclarePayments, firm.id, year, month],
  );
  const inputWithEmargementDays = (empId: string, base: PayslipInput): PayslipInput => {
    const j = joursEmargement.get(empId);
    return j != null && j > 0 ? { ...base, days_worked: Math.min(26, j) } : base;
  };

  // Ouvre la période et crée les bulletins manquants (saisie par défaut). Ne touche JAMAIS une
  // période verrouillée (instantané figé).
  useEffect(() => {
    const per = actions.ensurePeriod(firm.id, year, month);
    if (locked) return;
    const existing = new Set(payslipsOfPeriod(getState(), per.id).map((p) => p.employee_id));
    const missing = emps.filter((e) => !existing.has(e.id));
    if (missing.length) {
      actions.bulkUpsertPayslips(
        missing.map((e) => ({ id: uid("slip"), period_id: per.id, employee_id: e.id, input: inputWithEmargementDays(e.id, defaultInput(e)), result: null })),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firm.id, year, month, rosterKey, locked]);

  const slips = period ? payslipsOfPeriod(s, period.id) : [];

  const rows: { emp: Employee; slip: Payslip; result: PayrollResult }[] = locked
    ? // Période VERROUILLÉE : instantané FIGÉ uniquement — les bulletins RÉELLEMENT calculés
      // (result != null). On ne recalcule jamais un bulletin neutralisé (result null) : sinon un
      // bulletin « hors effectif » neutralisé réapparaîtrait avec des montants recalculés.
      // Garde-fou CNSS : un bulletin figé d'un salarié devenu sans-CNSS n'entre plus dans
      // les totaux normaux — il relève du volet non-déclarés.
      (slips
        .filter((slip) => slip.result != null)
        .map((slip) => {
          const emp = firmEmps.find((e) => e.id === slip.employee_id);
          if (!emp || !(emp.cnss_number ?? "").trim()) return null;
          return { emp, slip, result: slip.result as PayrollResult };
        })
        .filter(Boolean) as { emp: Employee; slip: Payslip; result: PayrollResult }[])
    : // Période BROUILLON : l'affichage suit l'EFFECTIF RÉEL de la période (roster), pas les
      // bulletins déjà créés — un salarié saisi apparaît immédiatement, un salarié sorti disparaît.
      emps.map((emp) => {
        const slip: Payslip =
          slips.find((sl) => sl.employee_id === emp.id) ??
          { id: `tmp_${emp.id}`, period_id: period?.id ?? "", employee_id: emp.id, input: inputWithEmargementDays(emp.id, defaultInput(emp)), result: null };
        const result: PayrollResult =
          slip.result ?? computeFor(emp, firm, year, month, slip.input, indemnityYtd(s, emp.id, year, month));
        return { emp, slip, result };
      });

  const totals = rows.reduce(
    (a, r) => ({
      brut: a.brut + r.result.salaireBrut,
      net: a.net + r.result.netAPayer,
      cnss: a.cnss + r.result.cnssSalarie + r.result.cnssPatronal,
      cout: a.cout + r.result.coutTotalEmployeur,
    }),
    { brut: 0, net: 0, cnss: 0, cout: 0 },
  );

  function validate() {
    if (!period) return;
    if (!confirm(`${t("pay.validate.confirm1")} ${periodLabel(year, month)}${t("pay.validate.confirm2")}`)) return;
    // Fige l'effectif RÉEL de la période (roster), avec un id stable (jamais l'id temporaire d'affichage).
    const rosterIds = new Set(emps.map((e) => e.id));
    const endOfPeriod = new Date(year, month, 0);
    const validated = rows.map((r) => {
      // Snapshot CONGÉS figé : acquis / pris / solde arrêtés à fin de période + source.
      // Sans ce snapshot, une saisie ultérieure dans le volet Congés ne remonterait jamais
      // sur un bulletin déjà arrêté (défaut corrigé ici).
      // Bonne pratique (MD) : source LOI (art. 231-232, décompte app) — Odoo n'est jamais source du bulletin.
      const lv = payslipLeave(r.emp, s.leaves, endOfPeriod, "app");
      return {
        ...r.slip,
        id: r.slip.id.startsWith("tmp_") ? uid("slip") : r.slip.id,
        // Cumul annuel injecté : sans lui, un plafond annuel (gratifications) repartirait plein
        // chaque mois et le même montant serait exonéré plusieurs fois dans l'année.
        result: computeFor(r.emp, firm, year, month, r.slip.input, indemnityYtd(s, r.emp.id, year, month)),
        leave_acquired: Math.round(lv.balance.acquired * 10) / 10,
        leave_taken: Math.round(lv.balance.taken * 10) / 10,
        leave_balance: Math.round(lv.balance.balance * 10) / 10,
        leave_source: lv.source,
      };
    });
    // Neutralise TOUT bulletin de la période hors de l'effectif affiché (sorti, embauché après,
    // fantôme) — qu'il ait déjà un résultat ou non → l'instantané figé, l'affichage verrouillé,
    // l'écriture comptable et la déclaration ne portent QUE sur les salariés réellement présents.
    const nonRoster = slips
      .filter((sl) => !rosterIds.has(sl.employee_id) && sl.result != null)
      .map((sl) => ({ ...sl, result: null }));
    // (les non-roster déjà à result=null sont laissés tels quels : inertes, rien à écrire.)
    actions.bulkUpsertPayslips([...validated, ...nonRoster]);
    actions.setPeriodStatus(period.id, "validated");
  }

  // Verrou : si un code de validation est défini pour la société, l'exiger avant de figer la paie.
  const [pinOpen, setPinOpen] = useState(false);
  function requestValidate() {
    if (firm.validation_pin_hash) setPinOpen(true);
    else validate();
  }

  // Distribution des bulletins validés/déclarés par e-mail (bouton « Envoyer »).
  const [sendOpen, setSendOpen] = useState(false);
  const sendableCount = useMemo(
    () => rows.filter((r) => isValidEmail(r.emp.work_email)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows.map((r) => `${r.emp.id}:${r.emp.work_email ?? ""}`).join("|")],
  );
  const distCount = useMemo(
    () => (s.payslipDistributions ?? []).filter((d) => d.period_id === period?.id).length,
    [s.payslipDistributions, period?.id],
  );

  /** Remet une période verrouillée (validée/déclarée/payée) en brouillon : la saisie redevient modifiable. */
  function revertToDraft() {
    if (!period) return;
    const hasClosure = (s.accountingClosures ?? []).some((c) => c.id === `${firm.id}_${year}_${month}`);
    const warn = hasClosure ? `\n\n${t("pay.revert.closureWarn")}` : "";
    if (!confirm(`${t("pay.revert.confirm")} ${periodLabel(year, month)} ?${warn}`)) return;
    actions.setPeriodStatus(period.id, "draft");
  }

  /** Trace un bulletin réellement produit (traçabilité + KPI du volet « Journal des documents »). */
  function trackSlip(emp: Employee, format: DocFormat) {
    actions.recordDocGeneration({
      firm_id: firm.id,
      doc_type: "bulletin",
      format,
      employee_id: emp.id,
      subject: `${emp.first_name} ${emp.last_name}`,
      period_year: year,
      period_month: month,
    });
  }

  async function exportAll() {
    for (const r of rows) {
      trackSlip(r.emp, "pdf");
      await exportPayslipPdf(view(r.emp, r.result, r.slip.input, r.slip));
    }
  }

  /** Applique les jours mois entier de l'émargement aux bulletins BROUILLON existants
   * (même entité/mois/employé, plafonné à 26j). Explicite : ne touche jamais au verrouillé,
   * ni aux saisies manuelles déjà différentes de 26j — seuls les bulletins encore à 26j
   * (valeur par défaut) sont actualisés. Les nouveaux bulletins le sont déjà à la création. */
  const [showEmargementPreview, setShowEmargementPreview] = useState(false);
  // Détail EXACT des modifications qui seront effectuées : une ligne par bulletin concerné,
  // jours avant → après + brut/net avant → après recalculés par le vrai moteur.
  const emargementPreview = useMemo(() => {
    if (locked || joursEmargement.size === 0) return [];
    return slips
      .map((sl) => {
        const j = joursEmargement.get(sl.employee_id);
        if (j == null || j <= 0 || sl.input.days_worked !== 26 || j === 26) return null;
        const emp = firmEmps.find((e) => e.id === sl.employee_id);
        if (!emp) return null;
        const newInput: PayslipInput = { ...sl.input, days_worked: Math.min(26, j) };
        const oldResult = sl.result ?? computeFor(emp, firm, year, month, sl.input, indemnityYtd(s, emp.id, year, month));
        const newResult = computeFor(emp, firm, year, month, newInput, indemnityYtd(s, emp.id, year, month));
        return { emp, slip: sl, newInput, oldDays: sl.input.days_worked, newDays: newInput.days_worked, oldResult, newResult };
      })
      .filter(Boolean) as { emp: Employee; slip: Payslip; newInput: PayslipInput; oldDays: number; newDays: number; oldResult: PayrollResult; newResult: PayrollResult }[];
  }, [slips, joursEmargement, locked, firmEmps, firm, year, month, s]);
  function applyEmargementDays() {
    if (!period || locked || emargementPreview.length === 0) return;
    actions.bulkUpsertPayslips(
      emargementPreview.map((p) => ({ ...p.slip, input: p.newInput, result: null })),
    );
    setShowEmargementPreview(false);
  }
  const view = (emp: Employee, result: PayrollResult, input: PayslipInput, _slip?: Payslip): PayslipView => {
    // Congés 100% DYNAMIQUES (correctif Mariyam 23,5 figé) : recalcul LIVE à chaque affichage /
    // export, arrêté à fin de période, depuis la source choisie (app art. 231-232 ou Odoo).
    // Le snapshot figé (leave_*) reste écrit à la validation comme TRACE d'audit, mais ne pilote
    // PLUS l'affichage — sinon toute valeur figée (ex. avril 2022) restait affichée en juillet 2026.
    // Embauche 12/12/2020 → juillet 2026 : 67 mois complets × 1,5 + 1,5 (5 ans) = 102 j, jamais 23,5.
    const lv = payslipLeave(emp, s.leaves, new Date(period!.year, period!.month, 0), "app");
    return {
      firm, employee: emp, period: period!, result, input,
      showEmployerSection: showEmployer,
      leave: { acquired: Math.round(lv.balance.acquired * 10) / 10, taken: Math.round(lv.balance.taken * 10) / 10, balance: Math.round(lv.balance.balance * 10) / 10 },
      leaveSource: lv.source,
    };
  };

  // Auto-synchronisation silencieuse des snapshots (traçabilité) : dès que le live diffère du
  // snapshot stocké (>0,05 j), on réécrit les 4 champs congés — result (paie) intact, aucun
  // clic requis. C'est ce qui rend le flux « automatique » : le 23,5 se corrige seul en 102.
  useEffect(() => {
    if (!period) return;
    const stale = rows
      .map(({ emp, slip }) => {
        const lv = payslipLeave(emp, s.leaves, new Date(period.year, period.month, 0), "app");
        const na = Math.round(lv.balance.acquired * 10) / 10;
        const nt = Math.round(lv.balance.taken * 10) / 10;
        const nb = Math.round(lv.balance.balance * 10) / 10;
        if (slip.leave_acquired === na && slip.leave_taken === nt && slip.leave_balance === nb && slip.leave_source === lv.source) return null;
        if (slip.id.startsWith("tmp_")) return null; // brouillon non créé : rien à persister
        return { ...slip, leave_acquired: na, leave_taken: nt, leave_balance: nb, leave_source: lv.source };
      })
      .filter(Boolean) as Payslip[];
    if (stale.length > 0) actions.bulkUpsertPayslips(stale);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period?.id, s.leaves, rows.map((r) => `${r.emp.id}:${r.emp.hire_date}:${r.slip.id}`).join("|")]);

  // Migration bonne pratique : toute société encore réglée sur « odoo » repasse à la LOI (app).
  // Odoo reste consultable (import), mais ne pilote plus aucun bulletin.
  useEffect(() => {
    const toFix = s.firms.filter((f) => f.payslip_leave_source === "odoo");
    if (toFix.length > 0) toFix.forEach((f) => actions.upsertFirm({ ...f, payslip_leave_source: "app" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.firms.map((f) => `${f.id}:${f.payslip_leave_source ?? "app"}`).join("|")]);

  // Actualisation des CONGÉS sur bulletins FIGÉS (validé/déclaré/payé) : recalcule le snapshot
  // acquis/pris/solde depuis les congés actuels et l'écrit sur chaque bulletin. Aperçu exact
  // avant/après + confirmation explicite. Ne touche jamais au `result` (montants de paie intacts).
  const [showLeavePreview, setShowLeavePreview] = useState(false);
  const leaveRefreshPreview = useMemo(() => {
    if (!locked || !period) return [];
    const endOfPeriod = new Date(year, month, 0);
    return rows
      .map(({ emp, slip }) => {
        const lv = payslipLeave(emp, s.leaves, endOfPeriod, "app");
        const na = Math.round(lv.balance.acquired * 10) / 10;
        const nt = Math.round(lv.balance.taken * 10) / 10;
        const nb = Math.round(lv.balance.balance * 10) / 10;
        const oa = slip.leave_acquired, ot = slip.leave_taken, ob = slip.leave_balance;
        const changed = oa == null || ot == null || ob == null || oa !== na || ot !== nt || ob !== nb || slip.leave_source !== lv.source;
        if (!changed) return null;
        return { emp, slip, old: { a: oa, t: ot, b: ob, s: slip.leave_source }, next: { a: na, t: nt, b: nb, s: lv.source } };
      })
      .filter(Boolean) as { emp: Employee; slip: Payslip; old: { a?: number | null; t?: number | null; b?: number | null; s?: string }; next: { a: number; t: number; b: number; s: string } }[];
  }, [locked, rows, s.leaves, firm, year, month, period]);
  function applyLeaveRefresh() {
    if (!period || !locked || leaveRefreshPreview.length === 0) return;
    actions.bulkUpsertPayslips(
      leaveRefreshPreview.map((p) => ({
        ...p.slip,
        leave_acquired: p.next.a,
        leave_taken: p.next.t,
        leave_balance: p.next.b,
        leave_source: p.next.s as "app" | "odoo",
      })),
    );
    setShowLeavePreview(false);
  }

  // Rattrapage multi-mois (cas Mariyam : 23,5 figé sur plusieurs mois) : recalcule le
  // snapshot acquis/pris/solde de TOUS les bulletins FIGÉS de la société, chacun arrêté
  // à SA fin de période (pris = congés commencés ≤ fin de période, acquis = mois
  // complets). Montants de paie intacts. Confirmation explicite.
  function applyLeaveRefreshAll() {
    if (!canEdit) return;
    if (!confirm(`Recalculer les congés de TOUS les bulletins figés (${firm.name}), chacun à sa fin de période ? Les montants de paie restent intacts.`)) return;
    const empById = new Map(firmEmps.map((e) => [e.id, e]));
    const updates: typeof slips = [];
    for (const per of s.periods.filter((p) => p.firm_id === firm.id && p.status !== "draft")) {
      const end = new Date(per.year, per.month, 0);
      for (const sl of s.payslips.filter((x) => x.period_id === per.id && x.result != null)) {
        const emp = empById.get(sl.employee_id) ?? firmEmps.find((e) => e.id === sl.employee_id);
        if (!emp) continue;
        const lv = payslipLeave(emp, s.leaves, end, "app");
        const na = Math.round(lv.balance.acquired * 10) / 10;
        const nt = Math.round(lv.balance.taken * 10) / 10;
        const nb = Math.round(lv.balance.balance * 10) / 10;
        if (sl.leave_acquired !== na || sl.leave_taken !== nt || sl.leave_balance !== nb || sl.leave_source !== lv.source) {
          updates.push({ ...sl, leave_acquired: na, leave_taken: nt, leave_balance: nb, leave_source: lv.source });
        }
      }
    }
    if (updates.length === 0) { alert("Aucun bulletin à actualiser : tous les snapshots sont déjà à jour."); return; }
    actions.bulkUpsertPayslips(updates);
    alert(`${updates.length} bulletin(s) actualisé(s) sur tous les mois.`);
  }

  return (
    <div>
      <PageHeader title={t("page.payroll.title")} subtitle={`${t("page.payroll.sub")} · ${firm.name}`}>
        {period && <StatusBadge status={period.status} />}
      </PageHeader>

      <Card className="mb-4">
        <CardContent className="pt-5 flex flex-wrap items-end gap-3">
          <Field label={t("pay.year")}>
            <YearSelect value={year} onChange={setYear} />
          </Field>
          <Field label={t("pay.month")}>
            <Select value={month} onChange={(e) => setMonth(+e.target.value)} className="w-full sm:w-40">
              {MONTHS_FR.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </Select>
          </Field>
          <div className="flex-1" />
          <label
            className="flex items-center gap-2 text-[13px] text-muted-foreground cursor-pointer select-none"
            title={t("pay.showEmployer.hint")}
          >
            <input
              type="checkbox"
              checked={showEmployer}
              onChange={(e) => setShowEmployer(e.target.checked)}
              className="h-4 w-4 accent-primary"
            />
            {t("pay.showEmployer")}
          </label>
          {!locked ? (
            <>
              <Button variant="outline" onClick={exportAll}><FileDown size={16} /> {t("pay.exportGroup")}</Button>
              {joursEmargement.size > 0 && (
                <Button
                  variant="outline"
                  onClick={() => setShowEmargementPreview(true)}
                  title="Affiche le détail exact des modifications (jours et montants avant → après) avant d'actualiser les bulletins brouillon depuis la fiche d'émargement mois entier Q1+Q2"
                >
                  Appliquer jours émargement ({emargementPreview.length})
                </Button>
              )}
              <Button onClick={requestValidate} disabled={!canEdit} title={canEdit ? undefined : t("header.readonly.hint")}><Lock size={16} /> {t("pay.validate")}</Button>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" onClick={exportAll}><FileDown size={16} /> {t("pay.exportGroup")}</Button>
              <Button
                onClick={() => setSendOpen(true)}
                disabled={!canEdit}
                title={
                  canEdit
                    ? sendableCount === 0
                      ? t("pay.send.noSendableHint")
                      : `${t("pay.send.title")} — ${sendableCount}/${rows.length} ${t("pay.send.sendable")}${distCount > 0 ? ` · ${distCount} ${t("pay.send.traced")}` : ""}`
                    : t("header.readonly.hint")
                }
              >
                <Send size={16} /> {t("pay.send.title")} ({sendableCount}/{rows.length})
              </Button>
              <Button variant="outline" onClick={revertToDraft} title={canEdit ? t("pay.revert.hint") : t("header.readonly.hint")} disabled={!canEdit}>
                <Unlock size={16} /> {t("pay.revert")}
              </Button>
              <Button
                variant="outline"
                onClick={() => setShowLeavePreview(true)}
                disabled={!canEdit}
                title="Recalcule acquis / pris / solde depuis le volet Conges (ou soldes Odoo) et met a jour les bulletins FIGES — montants de paie intacts, seuls les conges changent"
              >
                Actualiser conges ({leaveRefreshPreview.length})
              </Button>
              <Button
                variant="outline"
                onClick={applyLeaveRefreshAll}
                disabled={!canEdit}
                title="Rattrapage multi-mois : recalcule les snapshots de TOUS les bulletins figes, chacun à sa fin de période (loi art. 231-232)"
              >
                Tout actualiser (tous mois)
              </Button>
              {period?.status === "validated" && (
                <Button variant="sage" onClick={() => actions.setPeriodStatus(period!.id, "declared")}>
                  <CheckCircle2 size={16} /> {t("pay.markDeclared")}
                </Button>
              )}
              {period?.status === "declared" && (
                <Button variant="sage" onClick={() => actions.setPeriodStatus(period!.id, "paid")}>
                  <CheckCircle2 size={16} /> {t("pay.markPaid")}
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {showEmargementPreview && !locked && (
        <Card className="mb-4">
          <CardContent className="pt-5">
            <h3 className="text-sm font-semibold mb-1">
              Jours d'émargement mois entier (Q1+Q2) — détail exact des modifications
            </h3>
            <p className="text-xs text-muted-foreground mb-3">
              {firm.name} · {periodLabel(year, month)} · brouillon uniquement · correspondance stricte (même salarié, même entité).
              Seuls les bulletins encore à 26j (valeur par défaut) sont proposés — les saisies manuelles (≠ 26j) ne sont jamais touchées.
              Le verrouillé n'est jamais modifié.
            </p>
            {emargementPreview.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Aucune modification à effectuer : tous les bulletins brouillon sont déjà alignés sur l'émargement (ou sans jours d'émargement).
              </p>
            ) : (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>Salarié</Th>
                      <Th className="text-right">Jrs avant → après</Th>
                      <Th className="text-right">Brut avant → après</Th>
                      <Th className="text-right">Net avant → après</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {emargementPreview.map((p) => (
                      <tr key={p.emp.id}>
                        <Td>{p.emp.first_name} {p.emp.last_name}{p.emp.matricule ? ` · ${p.emp.matricule}` : ""}</Td>
                        <Td className="text-right num">{p.oldDays} → <strong>{p.newDays}</strong></Td>
                        <Td className="text-right num">{mad(p.oldResult.salaireBrut)} → <strong>{mad(p.newResult.salaireBrut)}</strong></Td>
                        <Td className="text-right num">{mad(p.oldResult.netAPayer)} → <strong>{mad(p.newResult.netAPayer)}</strong></Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <p className="text-xs text-muted-foreground mt-2">
                  Total brut : {mad(emargementPreview.reduce((t, p) => t + p.oldResult.salaireBrut, 0))} →{" "}
                  <strong>{mad(emargementPreview.reduce((t, p) => t + p.newResult.salaireBrut, 0))}</strong>
                  {" · "}Total net : {mad(emargementPreview.reduce((t, p) => t + p.oldResult.netAPayer, 0))} →{" "}
                  <strong>{mad(emargementPreview.reduce((t, p) => t + p.newResult.netAPayer, 0))}</strong>
                </p>
              </>
            )}
            <div className="flex flex-wrap gap-2 mt-3">
              <Button onClick={applyEmargementDays} disabled={!canEdit || emargementPreview.length === 0} title={canEdit ? undefined : t("header.readonly.hint")}>
                Confirmer ({emargementPreview.length} bulletin{emargementPreview.length > 1 ? "s" : ""})
              </Button>
              <Button variant="outline" onClick={() => setShowEmargementPreview(false)}>Annuler</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {showLeavePreview && locked && (
        <Card className="mb-4">
          <CardContent className="pt-5">
            <h3 className="text-sm font-semibold mb-1">
              Conges payes — actualisation des bulletins FIGES (detail exact)
            </h3>
            <p className="text-xs text-muted-foreground mb-3">
              {firm.name} · {periodLabel(year, month)} · Source : loi — decompte application (art. 231-232) ·
              Seuls acquis / pris / solde sont reecrits — result (brut, CNSS, AMO, IR, net) intacts.
            </p>
            {leaveRefreshPreview.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Aucune modification : tous les bulletins figes portent deja les soldes actuels.
              </p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Salarie</Th>
                    <Th className="text-right">Acquis avant → apres</Th>
                    <Th className="text-right">Pris avant → apres</Th>
                    <Th className="text-right">Solde avant → apres</Th>
                  </tr>
                </thead>
                <tbody>
                  {leaveRefreshPreview.map((p) => (
                    <tr key={p.emp.id}>
                      <Td>{p.emp.first_name} {p.emp.last_name}{p.emp.matricule ? ` · ${p.emp.matricule}` : ""}</Td>
                      <Td className="text-right num">{p.old.a ?? "—"} → <strong>{p.next.a}</strong></Td>
                      <Td className="text-right num">{p.old.t ?? "—"} → <strong>{p.next.t}</strong></Td>
                      <Td className="text-right num">{p.old.b ?? "—"} → <strong>{p.next.b}</strong></Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
            <div className="flex flex-wrap gap-2 mt-3">
              <Button onClick={applyLeaveRefresh} disabled={!canEdit || leaveRefreshPreview.length === 0} title={canEdit ? undefined : t("header.readonly.hint")}>
                Confirmer ({leaveRefreshPreview.length} bulletin{leaveRefreshPreview.length > 1 ? "s" : ""})
              </Button>
              <Button variant="outline" onClick={() => setShowLeavePreview(false)}>Annuler</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {settlement.total.count > 0 && (
        <Card className="mb-4">
          <CardContent className="pt-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Wallet size={17} className="text-primary" />
                Règlement des salaires — {periodLabel(year, month)}
                <span className="text-muted-foreground font-normal">· {settlement.total.count} salarié(s) déclaré(s)</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => void exportSettlementPdf(settlement)}>
                  <FileDown size={16} /> État de règlement (PDF)
                </Button>
                <Button variant="sage" onClick={() => exportSettlementXlsx(settlement)}>
                  <Sheet size={16} /> Excel
                </Button>
              </div>
            </div>
            <div className="overflow-x-auto scrollbar-thin mb-4">
              <Table wide>
                <thead>
                  <tr>
                    <Th>N°</Th>
                    <Th>Matricule</Th>
                    <Th>Nom et prénom</Th>
                    <Th className="text-right">Nb jours</Th>
                    <Th>Mode</Th>
                    <Th className="text-right">Net à régler</Th>
                  </tr>
                </thead>
                <tbody>
                  {settlement.rows.map((r) => (
                    <tr key={r.order}>
                      <Td className="text-right num">{r.order}</Td>
                      <Td className="num">{r.matricule || "—"}</Td>
                      <Td>{r.name}</Td>
                      <Td className="text-right num">{r.days}</Td>
                      <Td className="capitalize">{r.modeLabel}</Td>
                      <Td className="text-right num font-medium">{mad(r.netToPay)}</Td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <Td colSpan={3}>Total ({settlement.total.count})</Td>
                    <Td className="text-right num">{settlement.total.days}</Td>
                    <Td />
                    <Td className="text-right num">{mad(settlement.total.netToPay)}</Td>
                  </tr>
                </tfoot>
              </Table>
            </div>
            <div className="overflow-x-auto scrollbar-thin">
              <Table wide>
                <thead>
                  <tr>
                    <Th>Mode de règlement</Th>
                    <Th>Compte</Th>
                    <Th className="text-right">Effectif</Th>
                    <Th className="text-right">Nb jours</Th>
                    <Th className="text-right">Net à payer</Th>
                    <Th className="text-right">Avances</Th>
                    <Th className="text-right">Net à régler</Th>
                  </tr>
                </thead>
                <tbody>
                  {settlement.byMode.map((m) => (
                    <tr key={m.mode}>
                      <Td className="capitalize">{m.label}</Td>
                      <Td className="num">{m.account}</Td>
                      <Td className="text-right num">{m.count}</Td>
                      <Td className="text-right num">{m.days}</Td>
                      <Td className="text-right num">{mad(m.net)}</Td>
                      <Td className="text-right num">{m.advances ? mad(m.advances) : "—"}</Td>
                      <Td className="text-right num font-medium">{mad(m.netToPay)}</Td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <Td>Total général</Td>
                    <Td />
                    <Td className="text-right num">{settlement.total.count}</Td>
                    <Td className="text-right num">{settlement.total.days}</Td>
                    <Td className="text-right num">{mad(settlement.total.net)}</Td>
                    <Td className="text-right num">{mad(settlement.total.advances)}</Td>
                    <Td className="text-right num">{mad(settlement.total.netToPay)}</Td>
                  </tr>
                </tfoot>
              </Table>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Net à régler = net à payer − avances retenues. Mode par salarié : le sien (fiche), sinon celui de la société, sinon virement.
              Virement / chèque → Banque (5141), espèces → Caisse (5161).
            </p>
          </CardContent>
        </Card>
      )}

      {!locked && (
        <Card className="mb-4 border-warning/40">
          <CardContent className="pt-4 flex items-start gap-2 text-sm">
            <Info size={16} className="mt-0.5 shrink-0 text-warning" />
            <span className="text-muted-foreground">
              <b className="text-foreground">Période reconstituée.</b> Les bulletins sont calculés à partir
              des salariés <b>actuellement employés sur {periodLabel(year, month)}</b> (embauche/fin de contrat
              pris en compte) et de leurs <b>salaires actuels</b>, avec le <b>barème {year}</b>. Ce n'est pas
              forcément la paie réellement déclarée à l'époque : pour une cohérence stricte avec la CNSS/DAMANCOM
              d'une période passée, saisissez les données réelles (effectif, salaires, primes) puis <b>validez</b>.
            </span>
          </CardContent>
        </Card>
      )}

      {excludedNoCnss.length > 0 && (
        <Card className="mb-4 border-destructive/40">
          <CardContent className="pt-4 flex items-start gap-2 text-sm">
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-destructive" />
            <span className="text-muted-foreground">
              <b className="text-foreground">{excludedNoCnss.length} salarié(s) sans N° CNSS exclu(s) de cette paie</b> —{" "}
              {excludedNoCnss.slice(0, 4).map((e) => `${e.first_name} ${e.last_name}`).join(", ")}
              {excludedNoCnss.length > 4 ? ` +${excludedNoCnss.length - 4} autre(s)` : ""}. Ils basculent
              automatiquement dans le volet <Link to="/non-declares" className="underline">Salariés non déclarés</Link> :
              renseignez leur N° CNSS dans Salariés pour les faire entrer en paie normale.
            </span>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-4 mb-4">
        <Mini label={t("pay.kpi.slips")} value={String(rows.length)} />
        <Mini label={t("pay.kpi.gross")} value={mad(totals.brut)} />
        <Mini label={t("pay.kpi.net")} value={mad(totals.net)} />
        <Mini label={t("pay.kpi.cost")} value={mad(totals.cout)} accent />
      </div>

      <Card>
        <div className="flex items-center gap-2 px-5 py-3 border-b text-sm text-muted-foreground">
          <Calculator size={16} className="text-primary" />
          {t("pay.slipsOf")} {periodLabel(year, month)} {locked && <Badge tone="muted" className="ml-1">{t("pay.frozen")}</Badge>}
        </div>
        <Table wide>
          <thead>
            <tr>
              <Th>{t("doc.employee")}</Th>
              <Th className="text-right">{t("pay.col.base")}</Th>
              <Th className="text-right">{t("pay.col.gross")}</Th>
              <Th className="text-right">CNSS</Th>
              <Th className="text-right">AMO</Th>
              <Th className="text-right">IR</Th>
              <Th className="text-right">{t("pay.col.net")}</Th>
              <Th className="text-center">{t("pay.col.slip")}</Th>
              <Th></Th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ emp, slip, result: r }) => (
              <tr key={emp.id} className="hover:bg-muted/40">
                <Td>
                  <div className="font-medium">{emp.first_name} {emp.last_name}</div>
                  <div className="text-xs text-muted-foreground">{emp.matricule ?? "—"} · {emp.position ?? "—"}</div>
                </Td>
                <Td className="text-right num">{num(r.salaireBase)}</Td>
                <Td className="text-right num">{num(r.salaireBrut)}</Td>
                <Td className="text-right num text-muted-foreground">{num(r.cnssSalarie)}</Td>
                <Td className="text-right num text-muted-foreground">{num(r.amoSalarie)}</Td>
                <Td className="text-right num text-muted-foreground">{num(r.ir)}</Td>
                <Td className="text-right num font-semibold text-primary">{num(r.netAPayer)}</Td>
                <Td>
                  <div className="flex items-center justify-center gap-1">
                    <Button variant="ghost" size="icon" title="PDF" onClick={() => { trackSlip(emp, "pdf"); exportPayslipPdf(view(emp, r, slip.input, slip)); }}><FileDown size={15} /></Button>
                    <Button variant="ghost" size="icon" title="LaTeX (.tex)" onClick={() => { trackSlip(emp, "latex"); downloadTex(view(emp, r, slip.input, slip), firm.payslip_template_latex); }}><FileText size={15} /></Button>
                    <Button variant="ghost" size="icon" title={t("pay.printable")} onClick={() => { trackSlip(emp, "html"); openHtmlPayslip(view(emp, r, slip.input, slip)); }}><Printer size={15} /></Button>
                  </div>
                </Td>
                <Td className="text-right">
                  <Button variant="ghost" size="icon" title={t("pay.variableInput")} disabled={locked} onClick={() => setEditing(emp)}>
                    <SlidersHorizontal size={15} />
                  </Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <div className="px-5 py-2 text-xs text-muted-foreground border-t">
          {t("pay.totals")} — {t("pay.col.gross")} {mad(totals.brut)} · {t("pay.kpi.net")} {mad(totals.net)} · {t("pay.cnssContrib")} {mad(totals.cnss)} · {t("pay.kpi.cost")} {mad(totals.cout)}
        </div>
      </Card>

      {editing && period && slips.some((sl) => sl.employee_id === editing.id) && (
        <InputEditor
          emp={editing}
          slip={slips.find((sl) => sl.employee_id === editing.id)!}
          onClose={() => setEditing(null)}
        />
      )}

      {pinOpen && (
        <PinPrompt
          firm={firm}
          title={t("pay.validate")}
          action={t("pay.validate")}
          onSuccess={validate}
          onClose={() => setPinOpen(false)}
        />
      )}

      {sendOpen && period && (
        <PayslipSendDialog
          firm={firm}
          year={year}
          month={month}
          period={period}
          rows={rows}
          viewOf={view}
          onClose={() => setSendOpen(false)}
        />
      )}
    </div>
  );
}

function Mini({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <Card className={accent ? "bg-accent/60" : ""}>
      <CardContent className="pt-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-1 text-lg font-semibold num">{value}</p>
      </CardContent>
    </Card>
  );
}

function InputEditor({
  emp, slip, onClose,
}: {
  emp: Employee;
  slip: { id: string; period_id: string; employee_id: string; input: PayslipInput; result?: PayrollResult | null };
  onClose: () => void;
}) {
  const t = useT();
  const s = useStore();
  const firm = currentFirm(s);
  const period = s.periods.find((p) => p.id === slip.period_id)!;
  const [inp, setInp] = useState<PayslipInput>(slip.input);
  const set = (patch: Partial<PayslipInput>) => setInp((p) => ({ ...p, ...patch }));
  const ytd = indemnityYtd(s, emp.id, period.year, period.month);
  const r = computeFor(emp, firm, period.year, period.month, inp, ytd);
  const bareme = getParams(period.year).indemnitesBareme;
  const smigH = getParams(period.year).smigHourly;
  // Indemnités saisies ailleurs dans le formulaire (champs historiques) : pas de doublon ici.
  // Champs historiques (plus haut dans le formulaire) et voiture de service (bloc dédié ci-dessous).
  const LEGACY: IndemniteKey[] = ["panier", "transport", "salissure", "lait", "representation", "voiture_service"];
  const setIndemnite = (key: IndemniteKey, v: number) =>
    setInp((prev) => ({ ...prev, indemnites: { ...(prev.indemnites ?? {}), [key]: v } }));

  function save() {
    actions.upsertPayslip({ ...slip, input: inp, result: null });
    onClose();
  }

  const numField = (label: string, key: keyof PayslipInput, step = "1", hint?: string) => (
    <Field label={label} hint={hint}>
      <Input type="number" step={step} value={(inp[key] as number | undefined) ?? 0} onChange={(e) => set({ [key]: +e.target.value } as Partial<PayslipInput>)} />
    </Field>
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-foreground/40" onClick={onClose}>
      <div className="h-full w-full max-w-md overflow-y-auto bg-card p-6 shadow-2xl scrollbar-thin" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-lg font-display">{t("pay.input.title")} — {emp.first_name} {emp.last_name}</h2>
          <Button variant="ghost" size="icon" onClick={onClose}><X size={18} /></Button>
        </div>
        <p className="text-xs text-muted-foreground mb-5">{periodLabel(period.year, period.month)} · {t("pay.rate")} {mad(emp.base_hourly_rate)}/h</p>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {numField(t("pay.f.days"), "days_worked")}
          {numField(t("pay.f.hours"), "hours_normal")}
          {numField(t("pay.f.ot25"), "hours_ot_25", "0.5")}
          {numField(t("pay.f.ot50"), "hours_ot_50", "0.5")}
          {numField(t("pay.f.ot100"), "hours_ot_100", "0.5")}
          {numField(t("pay.f.panier"), "panier", "0.01")}
          {numField(t("pay.f.transport"), "transport", "0.01")}
          {numField(t("pay.f.salissure"), "salissure", "0.01")}
          {numField(t("pay.f.lait"), "lait", "0.01")}
          {numField(t("pay.f.representation"), "representation", "0.01")}
          {numField(t("pay.f.other"), "other_gross", "0.01")}
          {numField(t("pay.f.advances"), "advances", "0.01", t("pay.f.advances.hint"))}
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!!inp.transport_outside_urban} onChange={(e) => set({ transport_outside_urban: e.target.checked })} />
          {t("pay.f.transportOutside")}
        </label>

        {/* Indemnités du barème légal : la part exonérée n'est JAMAIS saisie, le moteur l'applique
            à partir du barème de params.ts. L'opérateur saisit ce qui est versé, rien d'autre. */}
        <div className="mt-5 rounded-lg border border-border/60 p-3">
          <p className="text-sm font-medium">Autres indemnités — barème légal</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Saisir le montant versé ; la part exonérée est calculée automatiquement. Plafonds CNSS :
            arrêté n° 1314-25 (en vigueur au 01/10/2025).
          </p>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {bareme.filter((d) => !LEGACY.includes(d.key)).map((d) => {
              const aConfirmer = d.irStatus === "a_confirmer" || d.cnssStatus === "a_confirmer";
              const same = describeCap(d.ir, smigH) === describeCap(d.cnss, smigH);
              const hint = same
                ? `Exonérée jusqu'à ${describeCap(d.ir, smigH)}`
                : `IR : ${describeCap(d.ir, smigH)} · CNSS : ${describeCap(d.cnss, smigH)}`;
              return (
                <Field key={d.key} label={`${d.label}${aConfirmer ? " *" : ""}`} hint={hint}>
                  <Input
                    type="number" step="0.01" min={0}
                    value={inp.indemnites?.[d.key] ?? 0}
                    title={`${d.condition}\n\nSource : ${d.source}`}
                    onChange={(e) => setIndemnite(d.key, +e.target.value)}
                  />
                </Field>
              );
            })}
            <Field label="Kilomètres professionnels" hint="Sans kilométrage déclaré, l'indemnité kilométrique n'est pas exonérée.">
              <Input
                type="number" step="1" min={0}
                value={inp.km_professionnels ?? 0}
                onChange={(e) => set({ km_professionnels: +e.target.value })}
              />
            </Field>
            <Field label="Kilomètres de mutation" hint="Entre l'ancien et le nouveau lieu d'habitation — plafond de l'indemnité de mutation.">
              <Input
                type="number" step="1" min={0}
                value={inp.km_mutation ?? 0}
                onChange={(e) => set({ km_mutation: +e.target.value })}
              />
            </Field>
            <Field label="Nuitées de mission" hint="Sans nuitée déclarée, les frais d'hébergement d'un déplacement ponctuel ne sont pas exonérés.">
              <Input
                type="number" step="1" min={0}
                value={inp.nuitees ?? 0}
                onChange={(e) => set({ nuitees: +e.target.value })}
              />
            </Field>
          </div>

          {/* Voiture de service : un avantage en nature, mais surtout une situation qui fait
              tomber d'autres exonérations — le texte l'impose, l'opérateur ne peut pas l'oublier. */}
          <div className="mt-4 rounded-md bg-muted/40 p-3">
            <p className="text-sm font-medium">Voiture de service ou de fonction</p>
            <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Situation du mois">
                <Select
                  value={inp.voiture_service ?? "aucune"}
                  onChange={(e) => set({ voiture_service: e.target.value as PayslipInput["voiture_service"] })}
                >
                  <option value="aucune">Aucune</option>
                  <option value="retour_quotidien">Rapportée chaque soir</option>
                  <option value="permanente">Laissée en permanence</option>
                </Select>
              </Field>
              {(inp.voiture_service ?? "aucune") !== "aucune" && (
                <Field label="Valeur mensuelle de l'avantage (DH)">
                  <Input
                    type="number" step="0.01" min={0}
                    value={inp.avantage_voiture ?? 0}
                    onChange={(e) => set({ avantage_voiture: +e.target.value })}
                  />
                </Field>
              )}
            </div>
            {(inp.voiture_service ?? "aucune") !== "aucune" && (
              <label className="mt-2 flex items-start gap-2 text-sm">
                <input
                  type="checkbox" className="mt-1"
                  checked={!!inp.voiture_service_justifiee}
                  onChange={(e) => set({ voiture_service_justifiee: e.target.checked })}
                />
                <span>
                  Bénéficiaire cadre dirigeant ou aux fonctions itinérantes (agent commercial, VRP)
                  {inp.voiture_service === "permanente" && " — lettre d'affectation exigée pour les non-dirigeants"}
                  <span className="block text-xs text-muted-foreground">
                    La note DGI subordonne l'exonération à cette qualité, voiture de service comme de
                    fonction : sans elle, l'avantage est soumis à l'IR. La CNSS, elle, l'admet sans
                    condition de qualité tant que la voiture est rapportée chaque soir.
                  </span>
                </span>
              </label>
            )}
            {(inp.voiture_service ?? "aucune") !== "aucune" && (
              <p className="mt-2 text-xs text-warning">
                Avec une voiture de service, l'indemnité kilométrique et les frais de mission ponctuelle ne
                sont plus exonérés, ni la prime de tournée côté CNSS. L'indemnité de transport tombe côté
                CNSS dès la première voiture, et côté IR seulement si elle est laissée en permanence.
              </p>
            )}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
            Plafonds CNSS : arrêté n° 1314-25, BO n° 7443. Plafonds IR : note de service DGI du
            13 mars 2017. Survoler un champ pour lire la condition d'exonération et la référence.
          </p>
        </div>

        <AdvancesPanel
          emp={emp}
          year={period.year}
          month={period.month}
          net={r.netAPayer}
          onApply={(v) => set({ advances: v })}
        />

        <div className="mt-5 rounded-lg bg-muted/60 p-4 text-sm space-y-1.5">
          <Line label={t("pay.l.gross")} value={mad(r.salaireBrut)} />
          <Line label={t("pay.l.sbi")} value={mad(r.sbi)} />
          {r.assietteCnss !== r.sbi && (
            <Line label="Assiette CNSS (soumise à cotisations)" value={mad(r.assietteCnss)} />
          )}
          <Line label={`${t("pay.l.seniority")} (${(r.seniorityRate * 100).toFixed(0)} %)`} value={mad(r.primeAnciennete)} />
          <Line label={t("pay.l.cnssAmo")} value={mad(r.cnssSalarie + r.amoSalarie)} />
          <Line label={`${t("pay.l.fraisPro")} (${(r.fraisProRate * 100).toFixed(0)} %)`} value={`- ${mad(r.fraisPro)}`} />
          <Line label={t("pay.l.sni")} value={mad(r.sni)} />
          <Line label="IR" value={mad(r.ir)} />
          <div className="border-t pt-1.5 mt-1.5">
            <Line label={t("pay.col.net")} value={mad(r.netAPayer)} strong />
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{t("btn.cancel")}</Button>
          <Button onClick={save}>{t("pay.apply")}</Button>
        </div>
      </div>
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? "font-semibold text-primary" : "text-muted-foreground"}`}>
      <span>{label}</span><span className="num">{value}</span>
    </div>
  );
}

/**
 * Registre des avances / acomptes du salarié, intégré au bulletin. Une avance est saisie UNE fois ;
 * le moteur (`advance-engine`) en déduit l'échéance du mois, le solde restant et l'écrêtement au 1/10
 * du net (art. 386 CT, taux depuis `params.ts`). Le bouton « Appliquer » reporte la retenue effective
 * dans le champ `advances` du bulletin (net final = net − avances dans le livre de paie).
 */
function AdvancesPanel({
  emp, year, month, net, onApply,
}: {
  emp: Employee;
  year: number;
  month: number;
  net: number;
  onApply: (value: number) => void;
}) {
  const t = useT();
  const s = useStore();
  const capRate = getParams(year).advanceMonthlyCapRate;
  const list = useMemo(
    () => (s.salaryAdvances ?? []).filter((a) => a.employee_id === emp.id),
    [s.salaryAdvances, emp.id],
  );
  const ded = cappedAdvanceDeduction(list, emp.id, year, month, net, capRate);
  const outstanding = advanceOutstanding(list, emp.id, year, month);

  const [open, setOpen] = useState(false);
  const defMonth = `${year}-${String(month).padStart(2, "0")}`;
  const [form, setForm] = useState<{ kind: "acompte" | "avance"; amount: string; months: string; start_month: string; reason: string }>(
    { kind: "avance", amount: "", months: "1", start_month: defMonth, reason: "" },
  );

  function add() {
    const amount = +form.amount;
    if (!(amount > 0)) return;
    const a: SalaryAdvance = {
      id: uid(),
      firm_id: emp.firm_id,
      employee_id: emp.id,
      kind: form.kind,
      date: `${form.start_month}-01`,
      amount,
      months: form.kind === "acompte" ? 1 : Math.max(1, Math.round(+form.months || 1)),
      start_month: form.start_month,
      reason: form.reason.trim() || undefined,
    };
    actions.upsertSalaryAdvance(a);
    setForm({ kind: "avance", amount: "", months: "1", start_month: defMonth, reason: "" });
    setOpen(false);
  }

  return (
    <div className="mt-5 rounded-lg border border-border/70 p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{t("adv.title")}</h3>
        <span className="text-xs text-muted-foreground">{t("adv.outstanding")} : <span className="num font-medium">{mad(outstanding)}</span></span>
      </div>

      {list.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">{t("adv.none")}</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {list.map((a) => {
            const due = advanceDueForPeriod(a, year, month);
            const bal = advanceBalanceAfter(a, year, month);
            return (
              <li key={a.id} className="flex items-center justify-between gap-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs">
                <div className="min-w-0">
                  <span className={`mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-medium ${a.kind === "acompte" ? "bg-sky-100 text-sky-700" : "bg-amber-100 text-amber-700"}`}>
                    {a.kind === "acompte" ? t("adv.kind.acompte").split(" ")[0] : t("adv.kind.avance").split(" ")[0]}
                  </span>
                  <span className="num font-medium">{mad(a.amount)}</span>
                  {a.kind === "avance" && <span className="text-muted-foreground"> · {a.months} {t("adv.months").toLowerCase()}</span>}
                  <span className="text-muted-foreground"> · {advanceStartMonth(a)}</span>
                  {a.reason && <span className="block truncate text-muted-foreground">{a.reason}</span>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-right">
                    {due > 0 && <span className="num font-medium">{mad(due)}</span>}
                    <span className="block text-[10px] text-muted-foreground">{t("adv.remaining")} {num(bal)}</span>
                  </span>
                  <button type="button" className="text-muted-foreground hover:text-destructive" title={t("adv.delete")} onClick={() => actions.removeSalaryAdvance(a.id)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {ded.due > 0 && (
        <div className="mt-3 rounded-md bg-primary/5 p-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">{t("adv.dueThisMonth")}</span>
            <span className="num font-semibold text-primary">{mad(ded.applied)}</span>
          </div>
          {ded.capApplied && (
            <p className="mt-1 flex gap-1 text-[11px] text-amber-700">
              <AlertTriangle size={13} className="mt-px shrink-0" />
              <span>{t("adv.capNote")} ({t("adv.dueThisMonth").toLowerCase()} {num(ded.avance)} → {num(ded.avanceApplied)}, {t("adv.installment").toLowerCase()} ≤ {num(ded.cap)})</span>
            </p>
          )}
          <div className="mt-2 flex justify-end">
            <Button size="sm" variant="outline" onClick={() => onApply(ded.applied)}>{t("adv.apply")}</Button>
          </div>
        </div>
      )}

      {open ? (
        <div className="mt-3 space-y-2 rounded-md border border-border/70 p-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Field label={t("adv.kind")}>
              <Select value={form.kind} onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value as "acompte" | "avance" }))}>
                <option value="avance">{t("adv.kind.avance")}</option>
                <option value="acompte">{t("adv.kind.acompte")}</option>
              </Select>
            </Field>
            <Field label={t("adv.amount")}>
              <Input type="number" step="0.01" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} />
            </Field>
            {form.kind === "avance" && (
              <Field label={t("adv.months")}>
                <Input type="number" min="1" step="1" value={form.months} onChange={(e) => setForm((f) => ({ ...f, months: e.target.value }))} />
              </Field>
            )}
            <Field label={t("adv.startMonth")}>
              <Input type="month" value={form.start_month} onChange={(e) => setForm((f) => ({ ...f, start_month: e.target.value }))} />
            </Field>
            <div className="col-span-2">
              <Field label={t("adv.reason")}>
                <Input value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
              </Field>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{t("btn.cancel")}</Button>
            <Button size="sm" onClick={add}>{t("adv.save")}</Button>
          </div>
        </div>
      ) : (
        <button type="button" className="mt-3 text-xs font-medium text-primary hover:underline" onClick={() => setOpen(true)}>
          {t("adv.add")}
        </button>
      )}
    </div>
  );
}
