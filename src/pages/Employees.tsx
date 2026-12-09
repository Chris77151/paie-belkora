import {
  Plus,
  Search,
  Pencil,
  UserRound,
  X,
  Trash2,
  DownloadCloud,
  UploadCloud,
  ArrowRight,
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
} from "@/components/icons";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { actions, currentFirm, employeesOfFirm, uid, useStore } from "@/data/store";
import { useCanWrite, useSession } from "@/lib/auth";
import { useT } from "@/lib/i18n";
import { findWorkspaceReference, isValidEmail, normalizeEmail, suggestDomainCorrection } from "@/lib/email-utils";
import { cnssRefusalKey } from "@/lib/cnss-utils";
import {
  odooImportEmployees, buildEmployeeSyncPlan, applyEmployeeSyncPlan,
  odooReadiness, odooErrorHint, IMPORT_ELEMENTS, importUpdateFields, maskRib, type ImportElement,
} from "@/lib/odoo";
import type { SyncAttachment, SyncPlan } from "@/lib/odoo";
import { attachmentKindLabel } from "@/lib/attachments";
import { getBinary } from "@/lib/blob-store";
import type { ContractType, Employee, PaymentMode } from "@/data/types";
import type { CnssExemption } from "@/lib/payroll-engine";
import { DEPARTURE_REASONS, type DepartureReason } from "@/lib/stc-engine";
import {
  Badge, Button, Card, CardContent, Field, Input, PageHeader, Select, Table, Td, Th,
} from "@/components/ui/kit";
import { PinPrompt } from "@/components/PinPrompt";
import { AttachmentsPanel } from "@/components/AttachmentsPanel";
import { dateFr, mad } from "@/lib/format";
import { findDuplicateGroups } from "@/lib/employee-dedupe";
import { getParams } from "@/lib/params";
import { seniorityYears, seniorityRate, nextSeniorityMilestone } from "@/lib/payroll-engine";
import { exportEmployeeFormPdf, exportEmployeeFormXlsx, previewManualFormHtml } from "@/lib/employee-form-export";
import {
  parseManualFormWorkbook,
  type ManualParseResult,
} from "@/lib/employee-manual-form";

const CONTRACTS: ContractType[] = ["CDI", "CDD", "ANAPEC", "Interim", "Stagiaire"];

/**
 * Contenu d'un fichier en base64 SANS le préfixe `data:` — c'est le format attendu par le champ
 * `datas` d'`ir.attachment`. Chaîne vide si la lecture échoue : la pièce est alors omise du plan
 * plutôt qu'envoyée tronquée.
 */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? "").split(",")[1] ?? "");
    r.onerror = () => resolve("");
    r.readAsDataURL(blob);
  });
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Salaire mensuel minimum légal selon le régime de la société (valeurs issues de params.ts). */
function regimeMonthlyMin(regime: "SMIG" | "SMAG"): number {
  const p = getParams(new Date().getFullYear());
  return regime === "SMAG"
    ? round2(p.smagDaily * p.smagMonthlyDays) // 97,44 × 26 = 2 533,44
    : round2(p.smigHourly * p.legalMonthlyHours); // 17,92 × 191 = 3 422,72
}

export default function Employees() {
  const s = useStore();
  const t = useT();
  const canEdit = useCanWrite(); // false pour le rôle « lecture seule »
  const isSuperAdmin = useSession()?.role === "super_admin"; // import Odoo réservé au super admin
  const firm = currentFirm(s);
  const all = employeesOfFirm(s, firm.id);
  const [searchParams] = useSearchParams();
  const [q, setQ] = useState(() => searchParams.get("q") ?? "");
  const [site, setSite] = useState("all");
  const [contract, setContract] = useState("all");
  const [status, setStatus] = useState("active");
  const [editing, setEditing] = useState<Employee | null>(null);
  const [importing, setImporting] = useState(false);
  const [syncPlan, setSyncPlan] = useState<SyncPlan | null>(null);
  const [syncing, setSyncing] = useState(false);
  // Import « à la carte » : dialogue de choix des éléments à importer depuis Odoo.
  const [importOpen, setImportOpen] = useState(false);
  const [importSel, setImportSel] = useState<ImportElement[]>(() => IMPORT_ELEMENTS.map((el) => el.key));
  // Formulaire manuel FR/AR : analyse du classeur rempli avant import.
  const [manualReport, setManualReport] = useState<ManualParseResult | null>(null);
  const [manualFileName, setManualFileName] = useState("");
  const [manualBusy, setManualBusy] = useState(false);

  const sites = useMemo(() => Array.from(new Set(all.map((e) => e.site).filter(Boolean))) as string[], [all]);

  // Ce que la synchronisation pousse EN PLUS des champs du dossier. Les pièces justificatives
  // et le RIB sont des données sensibles : leur envoi est explicite et révocable, jamais implicite.
  const [syncAtt, setSyncAtt] = useState(true);
  const [syncBank, setSyncBank] = useState(true);

  /**
   * Rassemble les pièces justificatives à pousser. Le binaire vit en IndexedDB sur CE poste : une
   * pièce déposée ailleurs n'est pas lisible ici et est simplement omise — jamais envoyée vide.
   */
  async function collectAttachments(): Promise<SyncAttachment[]> {
    const metas = (s.attachments ?? []).filter((a) => a.firm_id === firm.id);
    const out: SyncAttachment[] = [];
    for (const a of metas) {
      const found = await getBinary(a.id);
      if (!found) continue; // déposée depuis un autre poste : le fichier n'est pas ici
      const base64 = await blobToBase64(found.blob);
      if (!base64) continue;
      out.push({
        id: a.id, employee_id: a.employee_id, kind: a.kind,
        kindLabel: attachmentKindLabel(a.kind),
        filename: a.filename, mime: a.mime, sha256: a.sha256, base64,
        pushedOdooId: a._odoo_attachment_id,
      });
    }
    return out;
  }

  async function prepareSync() {
    const cfgErr = odooReadiness(s.odoo, firm);
    if (cfgErr || !s.odoo || !firm.odoo_company_id) {
      alert(cfgErr ?? "Configuration Odoo incomplète.");
      return;
    }
    setSyncing(true);
    try {
      const attachments = syncAtt ? await collectAttachments() : [];
      // Lecture-avant-écriture : construit un plan (dry-run), aucune donnée n'est écrite ici.
      const plan = await buildEmployeeSyncPlan(s.odoo, firm.odoo_company_id, all, {
        attachments, pushBank: syncBank,
      });
      setSyncPlan(plan);
    } catch (e) {
      alert(`Échec de la préparation de la synchronisation : ${odooErrorHint((e as Error).message)}`);
    } finally {
      setSyncing(false);
    }
  }

  /** Ouvre le dialogue de choix des éléments à importer (après contrôle de la config Odoo). */
  function openImport() {
    const cfgErr = odooReadiness(s.odoo, firm);
    if (cfgErr || !s.odoo || !firm.odoo_company_id) {
      alert(cfgErr ?? "Configuration Odoo incomplète.");
      return;
    }
    setImportOpen(true);
  }

  /** Lance l'import selon la sélection : mise à jour SÉLECTIVE et non destructive des salariés. */
  async function runImport() {
    if (!s.odoo || !firm.odoo_company_id) return;
    setImporting(true);
    try {
      // « identite » toujours inclus (nom nécessaire à la création / à l'appariement).
      const selection = Array.from(new Set<ImportElement>(["identite", ...importSel]));
      const imported = await odooImportEmployees(s.odoo, firm.odoo_company_id, firm.id, selection);
      const { added, updated } = actions.mergeEmployees(imported, importUpdateFields(selection));
      setImportOpen(false);
      alert(`Import Odoo terminé : ${added} ajouté(s), ${updated} mis à jour (société « ${firm.name} »).`);
    } catch (e) {
      alert(`Échec de l'import Odoo : ${odooErrorHint((e as Error).message)}`);
    } finally {
      setImporting(false);
    }
  }

  /** Analyse un classeur manuel FR/AR rempli (sans écrire) puis affiche le rapport. */
  async function handleManualFile(file: File) {
    setManualBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const p = getParams(new Date().getFullYear());
      const report = parseManualFormWorkbook(buf, {
        legalMonthlyHours: p.legalMonthlyHours,
        smigMonthlyMin: Math.round(p.smigHourly * p.legalMonthlyHours * 100) / 100,
        smagMonthlyMin: Math.round(p.smagDaily * p.smagMonthlyDays * 100) / 100,
      });
      setManualReport(report);
      setManualFileName(file.name);
    } catch (e) {
      alert(`Fichier illisible : ${(e as Error).message}`);
    } finally {
      setManualBusy(false);
    }
  }

  /** Confirme l'import manuel : crée/met à jour via `mergeEmployees` (mêmes clés que l'Odoo). */
  function confirmManualImport() {
    if (!manualReport) return;
    const list: Employee[] = manualReport.employees
      .filter((r) => r.employee.first_name && r.employee.last_name && r.employee.hire_date)
      .map((r) => ({ ...r.employee, id: uid("emp"), firm_id: firm.id }) as Employee);
    // N'importe que les lignes SANS erreur bloquante.
    const errorRows = new Set(
      manualReport.issues.filter((i) => i.severity === "error").map((i) => `${i.sheet}:${i.row}`),
    );
    const clean = manualReport.employees.filter((r) => !errorRows.has(`SALARIES:${r.row}`));
    const cleanList: Employee[] = clean
      .filter((r) => r.employee.first_name && r.employee.last_name && r.employee.hire_date)
      .map((r) => ({ ...r.employee, id: uid("emp"), firm_id: firm.id }) as Employee);
    void list;
    const { added, updated } = actions.mergeEmployees(cleanList);
    setManualReport(null);
    setManualFileName("");
    alert(`Import manuel terminé : ${added} ajouté(s), ${updated} mis à jour (${clean.length}/${manualReport.employees.length} lignes valides). Les lignes en erreur ont été ignorées — corrigez-les dans Excel et réimportez.`);
  }

  // Prédicat de filtrage (recherche + site + contrat + statut). « Actifs » = présents (actif ET
  // sans date de sortie) ; « Sortis » = date de sortie renseignée ; « Inactifs » = désactivés
  // sans date de sortie ; « Tous » = aucun filtre de statut.
  // Seuil « entrée récente » : embauché dans les 12 derniers mois (mouvements de main-d'œuvre).
  const entryThreshold = useMemo(() => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); return d.getTime(); }, []);
  const enteredRecently = (e: Employee) => {
    const h = e.hire_date ? Date.parse(e.hire_date) : NaN;
    return Number.isFinite(h) && h >= entryThreshold;
  };

  const matches = (e: Employee) => {
    if (q && !`${e.first_name} ${e.last_name} ${e.matricule ?? ""}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (site !== "all" && e.site !== site) return false;
    if (contract !== "all" && e.contract_type !== contract) return false;
    if (status === "active" && (!e.is_active || !!e.exit_date)) return false;
    if (status === "entered" && !enteredRecently(e)) return false;
    if (status === "exited" && !e.exit_date) return false;
    if (status === "inactive" && (e.is_active || !!e.exit_date)) return false;
    return true;
  };
  const rows = all.filter(matches);
  const enteredCount = all.filter(enteredRecently).length;
  const exitedCount = all.filter((e) => e.exit_date).length;

  // Suivi AUTOMATIQUE des redressements de la prime d'ancienneté : salariés présents dont la prime
  // s'applique et qui franchissent un palier (revalorisation du taux) dans les 12 prochains mois.
  const seniorityWatch = useMemo(() => {
    const now = new Date();
    const p = getParams(now.getFullYear());
    const horizon = new Date(); horizon.setFullYear(horizon.getFullYear() + 1);
    return all
      .filter((e) => e.is_active && !e.exit_date && (e.seniority_bonus ?? true) && e.hire_date)
      .map((e) => {
        const years = seniorityYears(e.hire_date, now.getFullYear(), now.getMonth() + 1);
        return { e, currentRate: seniorityRate(years, p), next: nextSeniorityMilestone(e.hire_date, now, p) };
      })
      .filter((x) => x.next && new Date(x.next.date) <= horizon)
      .sort((a, b) => a.next!.date.localeCompare(b.next!.date));
  }, [all]);

  /** Après enregistrement d'un salarié : s'il n'est plus visible sous le filtre courant (ex.
   *  il vient d'être marqué « sorti » alors qu'on est sur « Actifs »), on bascule sur « Tous »
   *  pour qu'il RESTE visible et modifiable — au lieu de disparaître silencieusement. */
  function ensureVisible(saved: Employee) {
    if (!matches(saved)) setStatus("all");
  }

  function newEmployee() {
    const hours = getParams(new Date().getFullYear()).legalMonthlyHours;
    const monthlyMin = regimeMonthlyMin(firm.regime); // prérempli au minimum du régime, éditable
    setEditing({
      id: uid("emp"), firm_id: firm.id, first_name: "", last_name: "",
      hire_date: new Date().toISOString().slice(0, 10), contract_type: "CDI",
      base_hourly_rate: round6(monthlyMin / hours), monthly_hours: hours, dependents: 0, is_active: true,
    });
  }

  return (
    <div>
      <PageHeader title={t("page.employees.title")} subtitle={`${all.length} ${t("page.employees.count")} · ${firm.name}`}>
        <Button variant="outline" onClick={() => void exportEmployeeFormPdf(firm)} title="Fiche d'information vierge (collecte, cases vides) — PDF à imprimer et faire remplir">
          <DownloadCloud size={16} /> Fiche vierge PDF
        </Button>
        <Button variant="outline" onClick={() => exportEmployeeFormXlsx(firm)} title="Classeur vierge de collecte (NOTICE/SALARIES/PERSONNES_A_CHARGE) — ne contient aucune donnée">
          <DownloadCloud size={16} /> Fiche vierge Excel
        </Button>
        <Button variant="outline" onClick={() => previewManualFormHtml(firm)} title="Fiche vierge bilingue (arabe script, RTL) — aperçu imprimable">
          <DownloadCloud size={16} /> Fiche vierge HTML
        </Button>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-4 text-sm h-9 hover:bg-accent" title="Importer le classeur FR/AR rempli : analyse (erreurs/alertes) puis alimentation de l'application">
          {manualBusy ? <Loader2 size={16} className="animate-spin" /> : <UploadCloud size={16} />} Importer remplis
          <input type="file" accept=".xlsx,.xls" className="hidden" disabled={!canEdit || manualBusy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleManualFile(f); e.target.value = ""; }} />
        </label>
        {isSuperAdmin && (
          <Button variant="outline" onClick={openImport} disabled={importing || !canEdit}>
            {importing ? <Loader2 size={16} className="animate-spin" /> : <DownloadCloud size={16} />} {t("emp.importOdoo")}
          </Button>
        )}
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Joint les CIN, contrats et autres pièces du dossier à la fiche du salarié dans Odoo.">
          <input type="checkbox" checked={syncAtt} onChange={(ev) => setSyncAtt(ev.target.checked)} /> pièces
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Renseigne le compte bancaire du salarié dans Odoo à partir du RIB de l'application.">
          <input type="checkbox" checked={syncBank} onChange={(ev) => setSyncBank(ev.target.checked)} /> RIB
        </label>
        <Button variant="sage" onClick={prepareSync} disabled={syncing || !canEdit} title={t("emp.syncOdoo.hint")}>
          {syncing ? <Loader2 size={16} className="animate-spin" /> : <UploadCloud size={16} />} {t("emp.syncOdoo")}
        </Button>
        <Button onClick={newEmployee} disabled={!canEdit}><Plus size={16} /> {t("emp.new")}</Button>
      </PageHeader>

      <DedupeCard firmId={firm.id} canEdit={canEdit} />

      <Card className="mb-4">
        <CardContent className="pt-5 flex flex-wrap gap-3 items-end">
          <div className="relative flex-1 min-w-[200px]">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("emp.search")} className="pl-9" />
          </div>
          <Select value={site} onChange={(e) => setSite(e.target.value)} className="w-full sm:w-44">
            <option value="all">{t("emp.allSites")}</option>
            {sites.map((si) => <option key={si} value={si}>{si}</option>)}
          </Select>
          <Select value={contract} onChange={(e) => setContract(e.target.value)} className="w-full sm:w-40">
            <option value="all">{t("emp.allContracts")}</option>
            {CONTRACTS.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-full sm:w-44">
            <option value="active">{t("emp.active")}</option>
            <option value="entered">{t("emp.filterEntered")}{enteredCount ? ` (${enteredCount})` : ""}</option>
            <option value="exited">{t("emp.filterExited")}{exitedCount ? ` (${exitedCount})` : ""}</option>
            <option value="inactive">{t("emp.inactive")}</option>
            <option value="all">{t("emp.all")}</option>
          </Select>
        </CardContent>
      </Card>

      {seniorityWatch.length > 0 && (
        <Card className="mb-4 border-warning/40">
          <CardContent className="pt-5">
            <p className="text-sm font-semibold">{t("emp.senioTrack.title")}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("emp.senioTrack.sub")}</p>
            <Table className="mt-3">
              <thead>
                <tr>
                  <Th>{t("doc.employee")}</Th>
                  <Th className="text-right">{t("emp.senioTrack.current")}</Th>
                  <Th>{t("emp.senioTrack.next")}</Th>
                  <Th className="text-right">{t("emp.senioTrack.newRate")}</Th>
                </tr>
              </thead>
              <tbody>
                {seniorityWatch.map(({ e, currentRate, next }) => (
                  <tr key={e.id} className="hover:bg-muted/40">
                    <Td className="font-medium">{e.first_name} {e.last_name}</Td>
                    <Td className="text-right num text-muted-foreground">{(currentRate * 100).toFixed(0)} %</Td>
                    <Td>
                      <span className="inline-flex items-center gap-1.5">
                        {dateFr(next!.date)}
                        <Badge tone="warning">{next!.years} {t("emp.senioTrack.soon")}</Badge>
                      </span>
                    </Td>
                    <Td className="text-right num font-semibold text-primary">{(next!.rate * 100).toFixed(0)} %</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card>
        <Table wide>
          <thead>
            <tr>
              <Th>{t("doc.employee")}</Th><Th>{t("emp.matricule")}</Th><Th>{t("emp.contract")}</Th><Th>{t("emp.site")}</Th>
              <Th className="text-right">{t("emp.hourlyRate")}</Th><Th>{t("emp.hire")}</Th><Th>{t("emp.status")}</Th><Th>{t("emp.compliance")}</Th><Th></Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} className="hover:bg-muted/40">
                <Td>
                  <div className="flex items-center gap-2.5">
                    <span className="grid h-8 w-8 place-items-center rounded-full bg-accent text-accent-foreground text-xs font-semibold">
                      {e.first_name[0]}{e.last_name[0]}
                    </span>
                    <div>
                      <div className="font-medium">{e.first_name} {e.last_name}</div>
                      <div className="text-xs text-muted-foreground">{e.position ?? "—"}</div>
                      <div className="text-[11px] text-muted-foreground" title={t("emp.workEmail")}>
                        {e.work_email?.trim() ? e.work_email.trim() : `— ${t("emp.workEmail.missingShort")}`}
                      </div>
                      {e.exit_date && e.exit_reason && (
                        <div className="text-[11px] text-muted-foreground">
                          {DEPARTURE_REASONS.find((r) => r.value === e.exit_reason)?.label ?? e.exit_reason}
                        </div>
                      )}
                    </div>
                  </div>
                </Td>
                <Td className="text-muted-foreground">{e.matricule ?? "—"}</Td>
                <Td><Badge tone={e.contract_type === "CDI" ? "sage" : "muted"}>{e.contract_type}</Badge></Td>
                <Td className="text-muted-foreground">{e.site ?? "—"}</Td>
                <Td className="text-right num">{mad(e.base_hourly_rate)}</Td>
                <Td className="text-muted-foreground">{dateFr(e.hire_date)}</Td>
                <Td>
                  {e.exit_date ? (
                    <Badge tone="muted" title={`${t("emp.status.exited")} ${dateFr(e.exit_date)}`}>
                      {t("emp.status.exited")} · {dateFr(e.exit_date)}
                    </Badge>
                  ) : e.is_active ? (
                    <Badge tone="success">{t("emp.status.active")}</Badge>
                  ) : (
                    <Badge tone="muted">{t("emp.status.inactive")}</Badge>
                  )}
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {!e.cnss_number && <Badge tone="destructive">CNSS</Badge>}
                    {!e.cin && <Badge tone="warning">CIN</Badge>}
                    {!e.work_email?.trim() && <Badge tone="warning" title={t("emp.workEmail.hint")}>E-mail</Badge>}
                    {e.work_email?.trim() && !isValidEmail(e.work_email) && <Badge tone="destructive">E-mail ✗</Badge>}
                    {e.cnss_number && e.cin && e.work_email?.trim() && isValidEmail(e.work_email) && <Badge tone="success">OK</Badge>}
                  </div>
                </Td>
                <Td className="text-right">
                  <Button variant="ghost" size="icon" onClick={() => setEditing({ ...e })} disabled={!canEdit} title={canEdit ? undefined : t("header.readonly.hint")}><Pencil size={15} /></Button>
                </Td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><Td className="text-center text-muted-foreground py-8" >{t("emp.empty")}</Td></tr>
            )}
          </tbody>
        </Table>
      </Card>

      {editing && <EmployeeDrawer emp={editing} onSaved={ensureVisible} onClose={() => setEditing(null)} />}
      {manualReport && (
        <ManualImportDialog
          fileName={manualFileName}
          report={manualReport}
          onClose={() => { setManualReport(null); setManualFileName(""); }}
          onConfirm={confirmManualImport}
        />
      )}
      {syncPlan && s.odoo && (
        <OdooSyncDialog
          plan={syncPlan}
          config={s.odoo}
          firmName={firm.name}
          onClose={() => setSyncPlan(null)}
        />
      )}
      {importOpen && (
        <OdooImportDialog
          selection={importSel}
          setSelection={setImportSel}
          firmName={firm.name}
          importing={importing}
          onClose={() => setImportOpen(false)}
          onRun={runImport}
        />
      )}
    </div>
  );
}

/* ---------------- Rapport d'analyse du formulaire manuel FR/AR ---------------- */
function ManualImportDialog({
  fileName, report, onClose, onConfirm,
}: {
  fileName: string;
  report: ManualParseResult;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const errors = report.issues.filter((i) => i.severity === "error");
  const warnings = report.issues.filter((i) => i.severity === "warning");
  const errorRows = new Set(errors.map((i) => `${i.sheet}:${i.row}`));
  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-foreground/40 p-4 overflow-y-auto" onClick={onClose}>
      <div className="my-8 h-fit w-full max-w-4xl rounded-lg bg-card p-4 shadow-2xl sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h2 className="text-lg font-display flex items-center gap-2">
              <UploadCloud size={18} className="text-sage" /> Analyse du formulaire rempli
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Fichier « {fileName} » · {report.stats.rowsRead} fiche(s) lue(s) · {report.stats.rowsOk} valide(s) · {report.stats.rowsError} en erreur · {report.stats.warnings} alerte(s) · {report.stats.dependentsLinked} ayant(s) droit rattaché(s){report.stats.dependentsOrphan ? ` · ${report.stats.dependentsOrphan} orphelin(s)` : ""}.
              Seules les lignes SANS erreur seront importées. Les lignes en erreur sont ignorées : corrigez-les dans Excel et réimportez.
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose}><X size={18} /></Button>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <SummaryCell label="Fiches lues" value={report.stats.rowsRead} tone="muted" />
          <SummaryCell label="Valides" value={report.stats.rowsOk} tone="sage" />
          <SummaryCell label="En erreur" value={report.stats.rowsError} tone="destructive" />
          <SummaryCell label="Alertes" value={report.stats.warnings} tone="warning" />
        </div>

        {report.employees.length > 0 && (
          <div className="mb-4 max-h-56 overflow-y-auto rounded-md border scrollbar-thin">
            <Table>
              <thead className="sticky top-0 bg-card">
                <tr>
                  <Th>Ligne</Th><Th>Salarié</Th><Th>Contrat / Embauche</Th><Th>Salaire / e-mails</Th><Th>État</Th>
                </tr>
              </thead>
              <tbody>
                {report.employees.map((r) => {
                  const bad = errorRows.has(`SALARIES:${r.row}`);
                  return (
                    <tr key={r.row} className="align-top">
                      <Td className="text-muted-foreground">L{r.row}</Td>
                      <Td className="font-medium">{r.employee.first_name} {r.employee.last_name}{r.employee.matricule ? ` · ${r.employee.matricule}` : ""}{r.dependents.length ? ` · ${r.dependents.length} ayant(s) droit` : ""}</Td>
                      <Td className="text-xs text-muted-foreground">{r.employee.contract_type} · {r.employee.hire_date || "—"}</Td>
                      <Td className="text-xs text-muted-foreground">
                        {r.data["monthly_salary"] || "—"} DH · {r.employee.work_email || "pro : —"} · {r.employee.personal_email || "perso : —"}
                      </Td>
                      <Td>{bad ? <Badge tone="destructive">Erreur</Badge> : <Badge tone="sage">Valide</Badge>}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
        )}

        {(errors.length > 0 || warnings.length > 0) && (
          <div className="mb-4 max-h-64 space-y-1 overflow-y-auto rounded-md border border-border/60 bg-muted/20 p-3 text-xs scrollbar-thin">
            {errors.map((i, k) => (
              <p key={`e${k}`} className="flex items-start gap-1.5 text-destructive">
                <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                <span><b>L{i.row} · {i.sheet} · {i.column}</b> — {i.messageFr} <span className="text-muted-foreground">« {i.value} »</span></span>
              </p>
            ))}
            {warnings.map((i, k) => (
              <p key={`w${k}`} className="flex items-start gap-1.5 text-muted-foreground">
                <AlertTriangle size={12} className="mt-0.5 shrink-0 text-warning" />
                <span><b>L{i.row} · {i.sheet} · {i.column}</b> — {i.messageFr} <span className="text-muted-foreground">« {i.value} »</span></span>
              </p>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            Import non destructif (mêmes clés que l'Odoo : lien, matricule, CIN, homonyme unique). RIB masqué dans le rapport.
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>Annuler</Button>
            <Button variant="sage" onClick={onConfirm} disabled={report.stats.rowsOk === 0}>
              <CheckCircle2 size={16} /> Importer {report.stats.rowsOk} fiche(s)
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Dialogue d'import « à la carte » Odoo -> app ---------------- */
function OdooImportDialog({
  selection, setSelection, firmName, importing, onClose, onRun,
}: {
  selection: ImportElement[];
  setSelection: (s: ImportElement[]) => void;
  firmName: string;
  importing: boolean;
  onClose: () => void;
  onRun: () => void;
}) {
  const toggle = (key: ImportElement, on: boolean) =>
    setSelection(on ? Array.from(new Set([...selection, key])) : selection.filter((k) => k !== key));
  const optional = IMPORT_ELEMENTS.filter((el) => el.key !== "identite");
  const allOn = optional.every((el) => selection.includes(el.key));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-lg bg-card p-4 shadow-2xl sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 flex items-center justify-between">
          <h2 className="inline-flex items-center gap-2 text-lg font-display">
            <DownloadCloud size={18} className="text-primary" /> Importer depuis Odoo
          </h2>
          <Button variant="ghost" size="icon" onClick={onClose}><X size={18} /></Button>
        </div>
        <p className="mb-4 text-sm text-muted-foreground">
          Société « {firmName} ». Cochez les <b>éléments à importer</b>. L'import est <b>non destructif</b> :
          seuls les éléments cochés sont écrits, et une valeur vide côté Odoo n'écrase jamais une donnée existante.
        </p>

        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] uppercase tracking-wide text-muted-foreground">Éléments</span>
          <button
            type="button"
            className="text-xs text-primary hover:underline"
            onClick={() => setSelection(allOn ? ["identite"] : IMPORT_ELEMENTS.map((el) => el.key))}
          >
            {allOn ? "Tout décocher" : "Tout cocher"}
          </button>
        </div>

        <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
          {IMPORT_ELEMENTS.map((el) => {
            const forced = el.key === "identite";
            const checked = forced || selection.includes(el.key);
            return (
              <label key={el.key} className={`flex items-start gap-2 rounded-md border p-2 text-sm ${forced ? "opacity-70" : "cursor-pointer"}`}>
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={checked}
                  disabled={forced}
                  onChange={(e) => toggle(el.key, e.target.checked)}
                />
                <span>
                  {el.label}
                  {el.hint && <span className="block text-xs text-muted-foreground">{el.hint}</span>}
                </span>
              </label>
            );
          })}
        </div>

        <div className="mt-3 flex items-start gap-1.5 rounded-md bg-sage/8 p-2 text-xs text-muted-foreground">
          <ShieldCheck size={14} className="mt-0.5 shrink-0 text-sage" />
          Appariement par lien Odoo, matricule puis CIN. Les salariés existants ne sont mis à jour que sur les
          champs cochés ; les autres champs de l'app restent intacts.
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Annuler</Button>
          <Button onClick={onRun} disabled={importing}>
            {importing ? <Loader2 size={16} className="animate-spin" /> : <DownloadCloud size={16} />} Importer
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Dialogue de synchronisation app -> Odoo ---------------- */
const OP_META: Record<string, { label: string; tone: Parameters<typeof Badge>[0]["tone"] }> = {
  create: { label: "À créer", tone: "sage" },
  update: { label: "À mettre à jour", tone: "warning" },
  unchanged: { label: "À jour", tone: "muted" },
  conflict: { label: "Conflit", tone: "destructive" },
};

function OdooSyncDialog({
  plan, config, firmName, onClose,
}: {
  plan: SyncPlan;
  config: NonNullable<ReturnType<typeof useStore>["odoo"]>;
  firmName: string;
  onClose: () => void;
}) {
  const t = useT();
  const [applying, setApplying] = useState(false);
  const [done, setDone] = useState<
    | (Awaited<ReturnType<typeof applyEmployeeSyncPlan>> & { fatal?: string })
    | null
  >(null);

  const writable = plan.items.filter((i) => i.op === "create" || i.op === "update");
  const shown = plan.items.filter((i) => i.op !== "unchanged"); // on masque les "déjà à jour" (bruit)

  async function confirm() {
    setApplying(true);
    try {
      const res = await applyEmployeeSyncPlan(config, plan);
      actions.attachOdooIds(res.createdIds);
      // Mémorise l'identifiant Odoo de chaque pièce poussée : une synchro ultérieure sait
      // qu'elle est déjà là, et l'app peut y renvoyer.
      actions.attachOdooAttachmentIds(res.pushedAttachments);
      setDone(res);
    } catch (e) {
      setDone({
        created: 0, updated: 0, jobsCreated: 0, attachmentsPushed: 0, banksLinked: 0,
        errors: [{ name: "—", message: (e as Error).message }], createdIds: [], pushedAttachments: [],
        fatal: (e as Error).message,
      });
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-foreground/40 p-4 overflow-y-auto" onClick={onClose}>
      <div
        className="my-8 h-fit w-full max-w-3xl rounded-lg bg-card p-4 shadow-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h2 className="text-lg font-display flex items-center gap-2">
              <UploadCloud size={18} className="text-sage" /> {t("emp.syncOdoo")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Société « {firmName} » · {plan.odooCount} salarié(s) lus dans Odoo (company_id {plan.companyId}).
              L'app fait foi : les champs vides d'Odoo sont <b>complétés</b> et les valeurs divergentes
              (dont le poste) sont <b>corrigées</b>. Le nom n'est jamais réécrit ; un champ absent de
              l'instance Odoo est ignoré. Rien n'est écrit avant confirmation.
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose}><X size={18} /></Button>
        </div>

        {/* Récapitulatif */}
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <SummaryCell label={t("emp.sync.create")} value={plan.summary.create} tone="sage" />
          <SummaryCell label={t("emp.sync.update")} value={plan.summary.update} tone="warning" />
          <SummaryCell label={t("emp.sync.unchanged")} value={plan.summary.unchanged} tone="muted" />
          <SummaryCell label={t("emp.sync.conflict")} value={plan.summary.conflict} tone="destructive" />
        </div>

        {(plan.warnings.length > 0 || plan.attachmentSummary.push + plan.attachmentSummary.present + plan.attachmentSummary.blocked > 0) && (
          <div className="mb-4 space-y-1 rounded-md border border-border/60 bg-muted/20 p-3 text-xs text-muted-foreground">
            {plan.attachmentSummary.push + plan.attachmentSummary.present + plan.attachmentSummary.blocked > 0 && (
              <p>
                <b className="text-foreground">Pièces justificatives</b> — {plan.attachmentSummary.push} à joindre,{" "}
                {plan.attachmentSummary.present} déjà dans Odoo, {plan.attachmentSummary.blocked} bloquée(s). Elles sont
                attachées à la fiche du salarié (<code>ir.attachment</code> sur <code>hr.employee</code>).
              </p>
            )}
            {plan.warnings.map((w, i) => (
              <p key={i} className="flex items-start gap-1.5">
                <AlertTriangle size={12} className="mt-0.5 shrink-0 text-warning" /> {w}
              </p>
            ))}
          </div>
        )}

        {done ? (
          <div className="rounded-md border bg-muted/30 p-4">
            <p className="flex items-center gap-2 text-sm font-medium text-success">
              <CheckCircle2 size={16} /> Synchronisation terminée : {done.created} créé(s), {done.updated} mis à jour.
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {done.attachmentsPushed} pièce(s) jointe(s) · {done.jobsCreated} poste(s) créé(s) · {done.banksLinked} RIB porté(s)
            </p>
            {done.errors.length > 0 && (
              <div className="mt-3">
                <p className="flex items-center gap-2 text-sm font-medium text-destructive">
                  <AlertTriangle size={15} /> {done.errors.length} erreur(s) :
                </p>
                <ul className="mt-1 list-disc pl-6 text-xs text-muted-foreground">
                  {done.errors.map((er, i) => <li key={i}>{er.name} : {er.message}</li>)}
                </ul>
              </div>
            )}
            <div className="mt-4 flex justify-end">
              <Button onClick={onClose}>{t("emp.close")}</Button>
            </div>
          </div>
        ) : (
          <>
            <div className="max-h-[45vh] overflow-y-auto rounded-md border scrollbar-thin">
              <Table>
                <thead className="sticky top-0 bg-card">
                  <tr>
                    <Th>{t("doc.employee")}</Th><Th>{t("emp.sync.colAction")}</Th><Th>{t("emp.sync.colMatch")}</Th><Th>{t("emp.sync.colPushed")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((it) => (
                    <tr key={it.employee_id} className="align-top">
                      <Td className="font-medium">{it.name}</Td>
                      <Td><Badge tone={OP_META[it.op].tone}>{OP_META[it.op].label}</Badge></Td>
                      <Td className="text-xs text-muted-foreground">
                        {it.matchKey
                          ? <>par {it.matchKey}{" "}
                              <Badge tone={it.matchConfidence === "faible" ? "warning" : "muted"}>{it.matchConfidence}</Badge>
                              {it.odooId != null && <span className="ml-1">#{it.odooId}</span>}
                            </>
                          : "—"}
                      </Td>
                      <Td className="text-xs">
                        {it.changes.length === 0 ? (
                          <span className="text-muted-foreground">{it.note ?? "—"}</span>
                        ) : (
                          <ul className="space-y-0.5">
                            {it.changes.map((c) => (
                              <li key={c.field} className="flex items-center gap-1.5">
                                <Badge tone={c.kind === "diff" ? "warning" : "muted"} className="shrink-0">
                                  {c.kind === "diff" ? "corrigé" : "complété"}
                                </Badge>
                                <span className="font-medium">{c.label} :</span>
                                <span className="text-muted-foreground line-through">{c.odoo}</span>
                                <ArrowRight size={11} className="text-muted-foreground" />
                                <span className="text-foreground">{c.app}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {it.attachments.length > 0 && (
                          <ul className="mt-1 space-y-0.5">
                            {it.attachments.map((a) => (
                              <li key={a.attachment.id} className="flex items-center gap-1.5">
                                <Badge tone={a.state === "push" ? "sage" : a.state === "present" ? "muted" : "destructive"} className="shrink-0">
                                  {a.state === "push" ? "pièce" : a.state === "present" ? "déjà là" : "bloquée"}
                                </Badge>
                                <span className="text-muted-foreground">{a.odooName}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {it.bankRib && (
                          <p className="mt-1 flex items-center gap-1.5">
                            <Badge tone="warning" className="shrink-0">RIB</Badge>
                            <span className="text-muted-foreground">{maskRib(it.bankRib)} — porté au compte bancaire</span>
                          </p>
                        )}
                      </Td>
                    </tr>
                  ))}
                  {shown.length === 0 && (
                    <tr><Td className="py-6 text-center text-muted-foreground">{t("emp.sync.allUpToDate")}</Td></tr>
                  )}
                </tbody>
              </Table>
            </div>

            {plan.summary.conflict > 0 && (
              <p className="mt-3 flex items-start gap-1.5 text-xs text-destructive">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                {plan.summary.conflict} conflit(s) d'appariement (même enregistrement Odoo visé par 2 salariés) : ignorés,
                à lever manuellement (matricule/CIN distincts).
              </p>
            )}

            <div className="mt-5 flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                {writable.length} écriture(s) seront envoyées à Odoo après confirmation. Rien n'a encore été écrit.
              </p>
              <div className="flex gap-2">
                <Button variant="outline" onClick={onClose}>{t("btn.cancel")}</Button>
                <Button variant="sage" onClick={confirm} disabled={applying || writable.length === 0}>
                  {applying ? <Loader2 size={16} className="animate-spin" /> : <UploadCloud size={16} />}
                  Confirmer &amp; écrire dans Odoo
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function SummaryCell({ label, value, tone }: { label: string; value: number; tone: Parameters<typeof Badge>[0]["tone"] }) {
  return (
    <div className="rounded-md border bg-muted/20 p-3 text-center">
      <div className="text-xl font-semibold num">{value}</div>
      <Badge tone={tone} className="mt-1">{label}</Badge>
    </div>
  );
}

function EmployeeDrawer({ emp, onClose, onSaved }: { emp: Employee; onClose: () => void; onSaved?: (e: Employee) => void }) {
  const t = useT();
  const [f, setF] = useState<Employee>(emp);
  const set = (patch: Partial<Employee>) => setF((prev) => ({ ...prev, ...patch }));
  const isNew = !emp.first_name && !emp.last_name;

  // Régime de la société (SMIG / SMAG) -> preset proposé.
  const s = useStore();
  const firm = s.firms.find((x) => x.id === f.firm_id) ?? currentFirm(s);
  const regime = firm?.regime ?? "SMIG";
  const smigMonthly = regimeMonthlyMin("SMIG");
  const smagMonthly = regimeMonthlyMin("SMAG");

  // Salaire mensuel saisi = ancre (anti-jitter) ; il pilote base_hourly_rate.
  const [salaireMensuel, setSalaireMensuel] = useState<number>(round2(emp.base_hourly_rate * emp.monthly_hours));
  const applyMonthly = (m: number) => {
    setSalaireMensuel(m);
    set({ base_hourly_rate: m > 0 && f.monthly_hours > 0 ? round6(m / f.monthly_hours) : 0 });
  };
  const applyHours = (h: number) => {
    set({ monthly_hours: h, base_hourly_rate: h > 0 ? round6(salaireMensuel / h) : 0 });
  };

  /**
   * Verrou de la fiche salarié. Toute écriture — création, modification, suppression — passe par
   * le code de validation à 4 chiffres de la société : la fiche pilote la paie, les déclarations
   * CNSS et les documents opposables, une saisie erronée s'y propage silencieusement.
   *
   * Le code est EXIGÉ, pas optionnel : sans code configuré, l'enregistrement est refusé et
   * l'utilisateur est renvoyé vers Paramètres. Un verrou que l'on peut contourner en ne le
   * définissant pas n'en est pas un.
   */
  const pinConfigured = !!firm?.validation_pin_hash;
  const [pinFor, setPinFor] = useState<null | "save" | "delete">(null);

  function commitSave() {
    // Une sortie DÉJÀ effective (date passée) implique un salarié non actif : on aligne le drapeau
    // pour que l'effectif « actif » et les vues qui s'appuient sur is_active restent cohérents.
    const left = !!f.exit_date && Date.parse(f.exit_date) <= Date.now();
    const saved = left ? { ...f, is_active: false } : f;
    actions.upsertEmployee(saved);
    onSaved?.(saved); // garde le salarié visible même s'il vient d'être marqué « sorti »
    onClose();
  }
  // N° CNSS : format réel exigé (9 chiffres) — un contenu non conforme REFUSE
  // l'enregistrement (le champ ne laisse rien passer d'invalide vers la paie/BDS).
  const cnssRefused = cnssRefusalKey("salarie", f.cnss_number);
  function save() {
    if (!f.first_name.trim() || !f.last_name.trim()) return;
    if (cnssRefusalKey("salarie", f.cnss_number)) return; // refusé : corriger le N° CNSS
    setPinFor("save");
  }
  function commitRemove() {
    actions.removeEmployee(f.id);
    onClose();
  }
  function remove() {
    if (confirm(`${t("emp.delete.confirm1")} ${f.first_name} ${f.last_name}${t("emp.delete.confirm2")}`)) {
      setPinFor("delete");
    }
  }

  return (
    <>
    <div className="fixed inset-0 z-50 flex justify-end bg-foreground/40" onClick={onClose}>
      <div
        className="h-full w-full max-w-lg overflow-y-auto bg-card p-6 shadow-2xl scrollbar-thin"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-display flex items-center gap-2">
            <UserRound size={18} className="text-primary" /> {isNew ? t("emp.new") : t("emp.edit")}
          </h2>
          <Button variant="ghost" size="icon" onClick={onClose}><X size={18} /></Button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t("emp.firstName")}><Input value={f.first_name} onChange={(e) => set({ first_name: e.target.value })} /></Field>
          <Field label={t("emp.lastName")}><Input value={f.last_name} onChange={(e) => set({ last_name: e.target.value })} /></Field>
          <Field label={t("emp.matricule")}><Input value={f.matricule ?? ""} onChange={(e) => set({ matricule: e.target.value })} /></Field>
          <Field label={t("emp.position")}><Input value={f.position ?? ""} onChange={(e) => set({ position: e.target.value })} /></Field>
          <Field label={t("emp.cin")} hint={!f.cin ? t("emp.cin.hint") : undefined}>
            <Input value={f.cin ?? ""} onChange={(e) => set({ cin: e.target.value })} />
          </Field>
          <Field label={t("doc.cnss")} hint={cnssRefused ? t(cnssRefused) : (!f.cnss_number ? t("emp.cnss.hint") : t("emp.cnss.format"))}>
            <Input value={f.cnss_number ?? ""} onChange={(e) => set({ cnss_number: e.target.value })} placeholder="Ex. 123456789" />
          </Field>
          <Field label={t("emp.contractType")}>
            <Select value={f.contract_type} onChange={(e) => set({ contract_type: e.target.value as ContractType })}>
              {CONTRACTS.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label={t("emp.cnssExemption")} hint={t("emp.cnssExemption.hint")}>
            <Select value={f.cnss_exemption ?? "none"} onChange={(e) => set({ cnss_exemption: e.target.value as CnssExemption })}>
              <option value="none">{t("emp.cnssExemption.none")}</option>
              <option value="patronale">{t("emp.cnssExemption.patronale")}</option>
              <option value="totale">{t("emp.cnssExemption.totale")}</option>
            </Select>
          </Field>
          <Field label={t("emp.site")}><Input value={f.site ?? ""} onChange={(e) => set({ site: e.target.value })} /></Field>
          <Field label={t("doc.hireDate")}><Input type="date" value={f.hire_date} onChange={(e) => set({ hire_date: e.target.value })} /></Field>
          {f.contract_type === "CDD" && (
            <Field label={t("emp.contractEnd")}><Input type="date" value={f.contract_end ?? ""} onChange={(e) => set({ contract_end: e.target.value })} /></Field>
          )}
          <Field label={t("emp.birth")}><Input type="date" value={f.birth_date ?? ""} onChange={(e) => set({ birth_date: e.target.value })} /></Field>
          <div className="col-span-2 rounded-lg border border-border/60 bg-muted/30 p-3">
            <Field label={t("emp.baseSalary")} hint={t("emp.baseSalary.hint")}>
              <Input type="number" step="0.01" min={0} value={salaireMensuel} onChange={(e) => applyMonthly(+e.target.value)} />
            </Field>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant={regime === "SMIG" ? "primary" : "outline"} onClick={() => applyMonthly(smigMonthly)}>
                SMIG · {mad(smigMonthly)}{regime === "SMIG" ? " · société" : ""}
              </Button>
              <Button type="button" size="sm" variant={regime === "SMAG" ? "primary" : "outline"} onClick={() => applyMonthly(smagMonthly)}>
                SMAG · {mad(smagMonthly)}{regime === "SMAG" ? " · société" : ""}
              </Button>
              <span className="ml-auto text-xs text-muted-foreground">{t("emp.hourlyComputed")} : {mad(f.base_hourly_rate)}/h</span>
            </div>
          </div>
          <Field label={t("emp.hoursMonth")} hint={t("emp.hoursMonth.hint")}><Input type="number" value={f.monthly_hours} onChange={(e) => applyHours(+e.target.value)} /></Field>
          <Field label={t("emp.dependents")}><Input type="number" min={0} max={6} value={f.dependents} onChange={(e) => set({ dependents: +e.target.value })} /></Field>
          <Field label={t("emp.rib")}><Input value={f.bank_rib ?? ""} onChange={(e) => set({ bank_rib: e.target.value })} /></Field>
          <Field label="Mode de paiement du salaire" hint="Espèces → Caisse (5161) ; virement/chèque → Banque (5141) dans les écritures.">
            <Select
              value={f.payment_mode ?? ""}
              onChange={(e) => set({ payment_mode: (e.target.value || undefined) as PaymentMode | undefined })}
            >
              <option value="">Par défaut (société)</option>
              <option value="virement">Virement bancaire (5141)</option>
              <option value="cheque">Chèque (5141)</option>
              <option value="especes">Espèces — caisse (5161)</option>
            </Select>
          </Field>
          <Field label={t("emp.phone")}><Input value={f.phone ?? ""} onChange={(e) => set({ phone: e.target.value })} /></Field>
          <Field
            label={t("emp.workEmail")}
            hint={
              !f.work_email?.trim()
                ? t("emp.workEmail.hint")
                : !isValidEmail(f.work_email)
                  ? t("emp.workEmail.invalid")
                  : undefined
            }
          >
            <Input
              type="email"
              value={f.work_email ?? ""}
              placeholder="prenom.nom@pepinierebelkora.com"
              onChange={(e) => set({ work_email: e.target.value })}
            />
            {(() => {
              const ref = f.first_name.trim() && f.last_name.trim()
                ? findWorkspaceReference(f.first_name, f.last_name)
                : null;
              const sugg = suggestDomainCorrection(f.work_email);
              return (
                <>
                  {ref && normalizeEmail(f.work_email) !== ref.email && (
                    <button
                      type="button"
                      className="mt-1 text-xs text-primary hover:underline"
                      title="Référence Workspace observée (capture du 06/10/2026) — rapprochement par nom exact, jamais automatique."
                      onClick={() => set({ work_email: ref.email })}
                    >
                      {t("emp.workEmail.useRef")} : {ref.email}
                    </button>
                  )}
                  {sugg && (
                    <p className="mt-1 text-xs text-warning">
                      {t("emp.workEmail.typo")} « {sugg} » ?
                    </p>
                  )}
                </>
              );
            })()}
          </Field>
          <Field label="E-mail personnel (souvent Gmail)" hint={!f.personal_email?.trim() ? "Contact de secours — ne sert jamais à l'envoi des bulletins." : !isValidEmail(f.personal_email) ? "E-mail invalide." : undefined}>
            <Input type="email" value={f.personal_email ?? ""} placeholder="prenom.nom@gmail.com" onChange={(e) => set({ personal_email: e.target.value })} />
          </Field>
          <Field label="Contact urgence (nom + lien)"><Input value={f.emergency_contact ?? ""} placeholder="Fatima — épouse" onChange={(e) => set({ emergency_contact: e.target.value })} /></Field>
          <Field label="Tél urgence"><Input value={f.emergency_phone ?? ""} placeholder="06XXXXXXXX" onChange={(e) => set({ emergency_phone: e.target.value })} /></Field>
          <Field label="Lieu de naissance"><Input value={f.birth_place ?? ""} onChange={(e) => set({ birth_place: e.target.value })} /></Field>
          <Field label="Nationalité"><Input value={f.nationality ?? ""} placeholder="Marocaine" onChange={(e) => set({ nationality: e.target.value })} /></Field>
          <Field label="Sexe (M/F)">
            <Select value={f.gender ?? ""} onChange={(e) => set({ gender: (e.target.value || undefined) as "M" | "F" | undefined })}>
              <option value="">—</option>
              <option value="M">M</option>
              <option value="F">F</option>
            </Select>
          </Field>
          <Field label="Conjoint (nom)"><Input value={f.spouse_name ?? ""} onChange={(e) => set({ spouse_name: e.target.value })} /></Field>
          <Field label="Ville"><Input value={f.city ?? ""} onChange={(e) => set({ city: e.target.value })} /></Field>
        </div>
        {(f.dependents_detail?.length ?? 0) > 0 && (
          <div className="mt-4 rounded-lg border border-border/60 bg-muted/30 p-3">
            <p className="text-sm font-semibold">Ayants droit ({f.dependents_detail!.length}) — détail importé du formulaire FR/AR</p>
            <ul className="mt-2 space-y-1 text-sm">
              {f.dependents_detail!.map((d, i) => (
                <li key={i} className="flex flex-wrap gap-2">
                  <span className="font-medium">{d.full_name}</span>
                  <span className="text-muted-foreground">· {d.link}{d.birth_date ? ` · ${dateFr(d.birth_date)}` : ""}</span>
                  <Badge tone={d.fiscally_dependent ? "sage" : "muted"}>{d.fiscally_dependent ? "à charge" : "non à charge"}</Badge>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Sortie des effectifs — alimente le registre des mouvements et le certificat de travail
            (art. 24 : date d'entrée, date de sortie, postes occupés). Distincte du terme prévu
            d'un CDD : un CDD peut être rompu avant son terme. */}
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-lg border border-border/60 bg-muted/30 p-3">
          <Field label="Date de sortie" hint="Sortie effective des effectifs — laisser vide si le salarié est présent.">
            <Input type="date" value={f.exit_date ?? ""} onChange={(e) => set({ exit_date: e.target.value || undefined })} />
          </Field>
          <Field label="Motif de sortie" hint="Requis pour le certificat de travail et le solde de tout compte.">
            <Select
              value={f.exit_reason ?? ""}
              onChange={(e) => set({ exit_reason: (e.target.value || undefined) as DepartureReason | undefined })}
            >
              <option value="">—</option>
              {DEPARTURE_REASONS.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </Select>
          </Field>
          {(f.exit_date || f.exit_reason) && (
            <div className="col-span-2">
              <Button
                type="button" variant="outline" size="sm"
                title={t("emp.reinstate.hint")}
                onClick={() => set({ exit_date: undefined, exit_reason: undefined, is_active: true })}
              >
                <ArrowRight size={15} /> {t("emp.reinstate")}
              </Button>
            </div>
          )}
        </div>

        <label className="mt-4 flex items-center gap-2 text-sm" title={t("emp.seniorityBonus.hint")}>
          <input
            type="checkbox"
            checked={f.seniority_bonus ?? true}
            onChange={(e) => set({ seniority_bonus: e.target.checked })}
          /> {t("emp.seniorityBonus")}
        </label>
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.is_active} onChange={(e) => set({ is_active: e.target.checked })} /> {t("emp.activeCheck")}
        </label>
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!!f.hazardous_site} onChange={(e) => set({ hazardous_site: e.target.checked })} /> {t("emp.hazardCheck")}
        </label>

        {/* Pièces justificatives du dossier — CIN, contrat signé, immatriculation CNSS…
            Disponibles dès que le salarié existe : une fiche non encore enregistrée n'a pas
            d'identifiant stable auquel rattacher un fichier. */}
        {!isNew && <AttachmentsPanel employee={emp} asOf={new Date().toISOString().slice(0, 10)} />}

        {!pinConfigured && (
          <p className="mt-5 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <ShieldCheck size={16} className="mt-0.5 shrink-0" />
            <span>
              Aucun code de validation n'est défini pour {firm?.name ?? "cette société"}. La fiche salarié
              ne peut pas être enregistrée tant qu'il n'est pas configuré dans <strong>Paramètres → Code de validation</strong>.
            </span>
          </p>
        )}

        {cnssRefused && (
          <p className="mt-5 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            {t(cnssRefused)} Enregistrement impossible tant que le N° CNSS n'est pas corrigé (ou vidé).
          </p>
        )}

        <div className="mt-6 flex items-center justify-between">
          {!isNew ? (
            <Button variant="ghost" onClick={remove} className="text-destructive" disabled={!pinConfigured}><Trash2 size={15} /> {t("btn.delete")}</Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>{t("btn.cancel")}</Button>
            <Button
              onClick={save}
              disabled={!pinConfigured || !!cnssRefused}
              title={cnssRefused ? t(cnssRefused) : pinConfigured ? "Le code de validation à 4 chiffres sera demandé." : "Définir d'abord le code de validation dans Paramètres."}
            >
              {t("btn.save")}
            </Button>
          </div>
        </div>
      </div>
    </div>

    {pinFor && firm && (
      <PinPrompt
        firm={firm}
        title={pinFor === "delete" ? "Supprimer le salarié" : isNew ? "Créer le salarié" : "Modifier la fiche salarié"}
        action={pinFor === "delete" ? t("btn.delete") : t("btn.save")}
        onSuccess={pinFor === "delete" ? commitRemove : commitSave}
        onClose={() => setPinFor(null)}
      />
    )}
    </>
  );
}

/**
 * Assainissement des doublons Odoo (double/triple — ex. « Brahim Swafa »
 * ND-PEP-03/CDD vs PB-104/CDI). Auto-fusionne les groupes sans conflit au clic,
 * propose la fusion arbitrée pour les conflits faibles (matricule/site/poste,
 * sans CIN/CNSS), et signale les conflits forts (CIN/CNSS = homonymes possibles,
 * jamais fusionnés seuls). Idempotent.
 */
function DedupeCard({ firmId, canEdit }: { firmId: string; canEdit: boolean }) {
  const s = useStore();
  const [report, setReport] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const groups = useMemo(
    () => findDuplicateGroups((s.employees ?? []).filter((e) => e.firm_id === firmId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s.employees, firmId],
  );
  if (groups.length === 0) return null;
  const autoCount = groups.reduce((n, g) => n + g.mergeableIds.length, 0);
  const softCount = groups.reduce((n, g) => n + g.softConflicts.length, 0);
  const hardCount = groups.reduce((n, g) => n + g.conflicts.length, 0);

  function cleanAuto() {
    if (!confirm(`Fusionner ${autoCount} doublon(s) sans conflit (références repointées) ?`)) return;
    const r = actions.dedupeNow();
    setReport(`Assaini : ${r.merged} fusionné(s), ${r.repointed} référence(s) repointée(s), ${r.conflicts} conflit(s) à arbitrer.`);
  }
  function forceMerge(keeperId: string, dupIds: string[], label: string, field: string) {
    if (!confirm(`Fusionner « ${label} » (conflit ${field}) ? À confirmer : c'est bien LA MÊME personne. Les vides du conservé seront complétés, les bulletins/congés repointés, le doublon supprimé.`)) return;
    const r = actions.forceMergeGroup(keeperId, dupIds);
    if (r.blocked) { alert(`Fusion refusée : conflit fort (${r.blocked}) — homonymes possibles, arbitrage hors fusion.`); return; }
    setReport(`Fusionné : ${r.merged} fiche(s), ${r.repointed} référence(s) repointée(s).`);
  }

  return (
    <Card className="mb-4 border-warning/40">
      <CardContent className="pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold flex items-center gap-2">
            <AlertTriangle size={16} className="text-warning" />
            Doublons détectés : {groups.length} nom(s) en double
            <span className="font-normal text-muted-foreground">
              · {autoCount} fusionnable(s) · {softCount} à confirmer · {hardCount} conflit(s) fort(s)
            </span>
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setOpen((o) => !o)}>{open ? "Masquer" : "Voir"}</Button>
            <Button size="sm" onClick={cleanAuto} disabled={!canEdit || autoCount === 0} title={canEdit ? undefined : "Lecture seule"}>
              Assainir ({autoCount})
            </Button>
          </div>
        </div>
        {report && <p className="mt-2 text-xs text-muted-foreground">{report}</p>}
        {open && (
          <Table className="mt-3">
            <thead>
              <tr>
                <Th>Salarié</Th>
                <Th>Conservé</Th>
                <Th>Doublon(s)</Th>
                <Th>Action</Th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.key}>
                  <Td className="font-medium">{g.label}</Td>
                  <Td className="text-xs text-muted-foreground">
                    {(() => { const k = g.members.find((m) => m.id === g.keeperId); return k ? `${k.matricule ?? "—"} · ${k.contract_type} · ${k.site ?? "—"}` : "—"; })()}
                  </Td>
                  <Td className="text-xs text-muted-foreground">
                    {[...g.mergeableIds.map((id): { id: string; auto: boolean; field?: string } => ({ id, auto: true })), ...g.softConflicts.flatMap((c): { id: string; auto: boolean; field?: string }[] => c.ids.slice(1).map((id) => ({ id, auto: false, field: c.field })))].map(({ id, auto, field }) => {
                      const m = g.members.find((x) => x.id === id);
                      return <span key={id} className="block">{m ? `${m.first_name} ${m.last_name} · ${m.matricule ?? "—"} · ${m.contract_type} · ${m.site ?? "—"}` : id}{auto ? "" : ` (conflit ${field})`}</span>;
                    })}
                    {g.conflicts.length > 0 && (
                      <span className="block text-destructive">Conflit fort ({g.conflicts.map((c) => c.field).join(", ")}) : homonymes possibles — jamais fusionnés seuls.</span>
                    )}
                  </Td>
                  <Td>
                    <div className="flex flex-col gap-1">
                      {g.mergeableIds.length > 0 && (
                        <Button size="sm" variant="outline" disabled={!canEdit} onClick={() => {
                          if (!confirm(`Fusionner ${g.mergeableIds.length} doublon(s) de « ${g.label} » ?`)) return;
                          const r = actions.dedupeNow();
                          setReport(`Assaini : ${r.merged} fusionné(s), ${r.repointed} référence(s) repointée(s).`);
                        }}>Fusionner (auto)</Button>
                      )}
                      {g.softConflicts.map((c, i) => (
                        <Button key={i} size="sm" disabled={!canEdit} onClick={() => forceMerge(g.keeperId, c.ids.slice(1), g.label, c.field)}>
                          Fusionner quand même ({c.field})
                        </Button>
                      ))}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
