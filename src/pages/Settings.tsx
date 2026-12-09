import {
  Save,
  ShieldX,
  Users,
  ScrollText,
  Building2,
  ImageUp,
  RotateCcw,
  Plus,
  Trash2,
  Check,
  Plug,
  UserPlus,
  KeyRound,
  ShieldAlert,
  Cloud,
  Database,
  DatabaseBackup,
  FileSpreadsheet,
  FileText,
  FileDown,
  Download,
  Copy,
  CloudOff,
  History,
  LogIn,
  LogOut,
  CircleSlash,
  CalendarDays,
  RefreshCw,
} from "@/components/icons";
import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  useStore, currentFirm, actions, uid, getState,
  subscribeSync, getSyncStatus, getSyncError, hydrateFromRemote, type SyncStatus,
} from "@/data/store";
import { buildBackupZip } from "@/lib/backup-zip";
import { isQuarterlyBackupDue, markBackupDone, quarterLabel, readBackupMeta, nextQuarterStart, type BackupMeta } from "@/lib/backup-schedule";
import {
  getSupabaseConfig, setSupabaseConfig, testConnection, SUPABASE_SQL,
  isSupabaseConfigured, type SupabaseConfig,
} from "@/lib/supabase";
import { useT } from "@/lib/i18n";
import { odooTestConnection, odooListCompanies, odooFetchLeaveBalances, matchOdooLeaves, parseAccountMap, formatAccountMap } from "@/lib/odoo";
import { hashPassword, useSession, ROLE_LABELS } from "@/lib/auth";
import type { AppUser, OdooConfig } from "@/data/types";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Button,
  Badge,
  Field,
  Input,
  Select,
  Table,
  Th,
  Td,
  PageHeader,
} from "@/components/ui/kit";
import { mad, pct, dateTimeFr } from "@/lib/format";
import type { TKey } from "@/lib/i18n";
import type { LoginEvent, LoginFailReason } from "@/data/types";
import { paletteForFirm, dominantColorFromImage, DEFAULT_PALETTE } from "@/lib/brand-color";
import { getParams, AVAILABLE_YEARS } from "@/lib/params";
import { firmDescriptor, firmLegalLine } from "@/lib/firm-legal";
import { hashPin, isValidPin } from "@/lib/pin";
import { cnssRefusalKey } from "@/lib/cnss-utils";
import { MIYA_RH_LATEX_TEMPLATE } from "@/data/seed";
import type { AppRole, Employee, Firm, Regime } from "@/data/types";

const ROLES: { role: AppRole; label: string; desc: string; tone: Parameters<typeof Badge>[0]["tone"] }[] = [
  { role: "super_admin", label: "Super administrateur", desc: "Accès total, gestion des sociétés et des utilisateurs.", tone: "destructive" },
  { role: "firm_admin", label: "Administrateur société", desc: "Paramétrage complet d'une société et de ses salariés.", tone: "primary" },
  { role: "gestionnaire_paie", label: "Gestionnaire de paie", desc: "Saisie, calcul et validation des bulletins et déclarations.", tone: "sage" },
  { role: "lecture_seule", label: "Lecture seule", desc: "Consultation des données sans modification.", tone: "muted" },
];

const TEMPLATE_PLACEHOLDER = `Template LaTeX des documents RH (attestations, contrats…). Vide = gabarit par défaut. N'affecte PAS le bulletin de paie.
Tokens disponibles :
{{firm.name}}  {{firm.ice}}  {{firm.if_fiscal}}  {{firm.rc}}  {{firm.cnss_affiliation}}  {{firm.address}}  {{firm.city}}
{{employee.first_name}}  {{employee.last_name}}  {{employee.cin}}  {{employee.cnss_number}}  {{employee.position}}  {{employee.hire_date}}
{{doc.title}}  {{doc.body}}  {{doc.faitA}}
{{signatory.name}}  {{signatory.role}}  {{date}}`;

export default function Settings() {
  const s = useStore();
  const t = useT();
  const firm = currentFirm(s);

  const [draft, setDraft] = useState<Firm>(firm);
  // Texte libre de l'éditeur de correspondance des comptes (évite d'effacer une saisie partielle).
  const [accountMapText, setAccountMapText] = useState<string>(() => formatAccountMap(firm.odoo_account_map));
  const [trackedId, setTrackedId] = useState<string>(firm.id);
  if (trackedId !== firm.id) {
    setTrackedId(firm.id);
    setDraft(firm);
    setAccountMapText(formatAccountMap(firm.odoo_account_map));
  }

  const [paramYear, setParamYear] = useState<number>(AVAILABLE_YEARS[0]);
  const p = getParams(paramYear);

  const patch = <K extends keyof Firm>(k: K, v: Firm[K]) =>
    setDraft((d) => ({ ...d, [k]: v }) as Firm);

  const logoInput = useRef<HTMLInputElement>(null);

  // N° d'affiliation CNSS : format réel exigé (7 chiffres) — un contenu non
  // conforme REFUSE l'enregistrement (le champ ne laisse rien passer d'invalide).
  const [firmMsg, setFirmMsg] = useState<string | null>(null);
  const affRefused = cnssRefusalKey("affiliation", draft.cnss_affiliation);
  function saveFirm() {
    const refused = cnssRefusalKey("affiliation", draft.cnss_affiliation);
    if (refused) { setFirmMsg(t(refused)); return; }
    setFirmMsg(null);
    actions.upsertFirm(draft);
  }

  // Template LaTeX RH — sauvegarde avec retour visuel explicite (le bouton « Enregistrer » ne
  // donnait aucune confirmation, d'où l'impression qu'il ne « fonctionnait pas »).
  const [latexSaved, setLatexSaved] = useState(false);
  function saveRhTemplate() {
    actions.upsertFirm(draft);
    setLatexSaved(true);
  }
  const isMiyaFirm = /miya\s+belkora/i.test(draft.name ?? "");

  // Code de validation (paie & écritures comptables) — stocké HASHÉ sur la société.
  const [pin1, setPin1] = useState("");
  const [pin2, setPin2] = useState("");
  const [pinMsg, setPinMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const hasPin = !!draft.validation_pin_hash;

  async function savePin() {
    if (!isValidPin(pin1)) { setPinMsg({ ok: false, text: "Le code doit comporter exactement 4 chiffres." }); return; }
    if (pin1 !== pin2) { setPinMsg({ ok: false, text: "Les deux codes ne correspondent pas." }); return; }
    const hash = await hashPin(pin1, firm.id);
    const next: Firm = { ...draft, validation_pin_hash: hash };
    setDraft(next);
    actions.upsertFirm(next);
    setPin1(""); setPin2(""); setPinMsg({ ok: true, text: `Code enregistré pour « ${firm.name} ». Il sera exigé pour valider la paie et les écritures.` });
  }

  /**
   * Applique le même code à TOUTES les sociétés existantes. Chaque empreinte est salée par l'id de
   * SA société (le même code produit une empreinte différente par société), puis reste modifiable
   * individuellement. Rend le verrou opérationnel d'un coup pour Miya, Ahmed, etc.
   */
  async function applyPinToAll() {
    if (!isValidPin(pin1)) { setPinMsg({ ok: false, text: "Le code doit comporter exactement 4 chiffres." }); return; }
    if (pin1 !== pin2) { setPinMsg({ ok: false, text: "Les deux codes ne correspondent pas." }); return; }
    for (const f of s.firms) {
      const h = await hashPin(pin1, f.id);
      actions.upsertFirm({ ...f, validation_pin_hash: h });
    }
    const curHash = await hashPin(pin1, firm.id);
    setDraft((d) => ({ ...d, validation_pin_hash: curHash }));
    setPin1(""); setPin2("");
    setPinMsg({ ok: true, text: `Code appliqué à ${s.firms.length} société(s). Chaque société peut le modifier individuellement dans ses Paramètres.` });
  }

  function clearPin() {
    if (!confirm("Supprimer le code de validation ? La paie et les écritures pourront alors être validées sans code.")) return;
    const next: Firm = { ...draft, validation_pin_hash: undefined };
    setDraft(next);
    actions.upsertFirm(next);
    setPin1(""); setPin2(""); setPinMsg({ ok: true, text: "Code supprimé." });
  }

  // Congés du bulletin — BONNE PRATIQUE : source LOI (décompte app, art. 231-232).
  // L'import Odoo reste disponible à titre CONSULTATIF (comparaison), mais ne pilote plus le bulletin.
  // Migration auto : toute société encore sur « odoo » repasse à « app » à l'ouverture des Paramètres.
  const leaveSource = "app" as const;
  function setLeaveSource(_src: "app" | "odoo") {
    const next: Firm = { ...draft, payslip_leave_source: "app" };
    setDraft(next);
    actions.upsertFirm(next);
  }
  useEffect(() => {
    if ((draft.payslip_leave_source ?? "app") !== "app" || (firm.payslip_leave_source ?? "app") !== "app") {
      const next: Firm = { ...draft, payslip_leave_source: "app" };
      setDraft(next);
      actions.upsertFirm(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firm.id]);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [leaveMsg, setLeaveMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function importOdooLeaves() {
    setLeaveMsg(null);
    if (!s.odoo?.url || !s.odoo.apiKey?.trim()) { setLeaveMsg({ ok: false, text: "Configurez d'abord la connexion Odoo (ci-dessous)." }); return; }
    if (!firm.odoo_company_id) { setLeaveMsg({ ok: false, text: "Renseignez l'« ID société Odoo » (section Connexion Odoo)." }); return; }
    setLeaveBusy(true);
    try {
      const { balances, leaveRecordsRead } = await odooFetchLeaveBalances(s.odoo, firm.odoo_company_id);
      const emps = s.employees.filter((e) => e.firm_id === firm.id);
      // Reconnaissance DÉTERMINISTE : _odoo_id → matricule → CIN → CNSS → nom (aucune invention).
      const { matches, unmatched } = matchOdooLeaves(emps, balances);
      const empById = new Map(emps.map((e) => [e.id, e]));
      const now = new Date().toISOString().slice(0, 10);
      for (const m of matches) {
        const e = empById.get(m.employee_id);
        if (!e) continue;
        // On mémorise aussi le lien Odoo (_odoo_id) découvert → imports suivants directs.
        actions.upsertEmployee({
          ...e,
          _odoo_id: m.odoo_id,
          odoo_leave: { allocated: m.balance.allocated, taken: m.balance.taken, remaining: m.balance.remaining, fetched_at: now },
        });
      }
      const byMethod = matches.reduce<Record<string, number>>((acc, m) => ((acc[m.method] = (acc[m.method] ?? 0) + 1), acc), {});
      const detail = Object.entries(byMethod).map(([k, v]) => `${v} par ${k}`).join(", ");
      // Diagnostic congés : combien de congés validés (hr.leave) ont été lus, et total « pris » importé.
      const takenTotal = matches.reduce((s2, m) => s2 + m.balance.taken, 0);
      const leaveDiag =
        leaveRecordsRead == null
          ? " ⚠ Congés « pris » : hr.leave illisible (droits/version) → repli sur les compteurs Odoo."
          : ` Congés validés lus : ${leaveRecordsRead} · total « pris » importé : ${takenTotal.toFixed(2).replace(/\.00$/, "")} j.` +
            (leaveRecordsRead === 0 ? " (aucun congé à l'état « Validé/Approuvé » n'a été trouvé.)" : "");
      if (matches.length > 0) {
        const warnNom = byMethod["nom"] ? ` — dont ${byMethod["nom"]} par nom (à vérifier)` : "";
        const rest = unmatched.length ? ` · ${unmatched.length} non apparié(s)` : "";
        setLeaveMsg({ ok: true, text: `${matches.length} salarié(s) appariés (${detail})${warnNom} et mis à jour${rest}.${leaveDiag}` });
      } else {
        setLeaveMsg({
          ok: false,
          text: `Aucun salarié apparié sur ${balances.length} fiche(s) Odoo lue(s). Vérifiez que les salariés de l'app ont un matricule, une CIN, un N° CNSS ou un nom correspondant à Odoo (ou importez-les depuis la page Salariés).${leaveDiag}`,
        });
      }
    } catch (e) {
      setLeaveMsg({ ok: false, text: `Congés Odoo : ${(e as Error).message}` });
    } finally {
      setLeaveBusy(false);
    }
  }

  function onLogoFile(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      window.alert("Veuillez choisir un fichier image (PNG, JPG, SVG…).");
      return;
    }
    if (file.size > 1_500_000) {
      window.alert("Logo trop volumineux (max 1,5 Mo). Réduisez l'image avant l'import.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const next = { ...draft, logo_path: dataUrl };
      setDraft(next);
      actions.upsertFirm(next); // persistance immédiate (affiché aussi dans le bulletin)
    };
    reader.readAsDataURL(file);
  }

  function resetLogo() {
    const next = { ...draft, logo_path: "/logo-miya.png" };
    setDraft(next);
    actions.upsertFirm(next);
  }

  function resetDemo() {
    if (!window.confirm("Réinitialiser toutes les données de démonstration ?")) return;
    if (!window.confirm("Cette action est irréversible. Confirmer définitivement ?")) return;
    actions.reset();
  }

  return (
    <div>
      <PageHeader title={t("page.settings.title")} subtitle={t("page.settings.sub")} />

      <FirmsCard />
      <CloudSyncCard />
      <BackupCard />
      <OdooCard />

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>
            <span className="inline-flex items-center gap-2">
              <Building2 size={16} className="text-primary" />
              {t("set.firm.title")}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-5 flex flex-wrap items-center gap-4">
            <img
              src={draft.logo_path || "/logo-miya.png"}
              alt="Logo société"
              className="h-16 w-28 rounded-md border object-contain bg-background p-1.5"
            />
            <div className="flex-1 min-w-[180px]">
              <p className="text-sm font-medium">{draft.name}</p>
              <p className="text-xs text-muted-foreground">{t("set.firm.regime")} {draft.regime}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {t("set.firm.logoNote")}
              </p>
            </div>
            <div className="flex gap-2">
              <input
                ref={logoInput}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => onLogoFile(e.target.files?.[0])}
              />
              <Button variant="outline" onClick={() => logoInput.current?.click()}>
                <ImageUp size={16} />
                {t("set.firm.changeLogo")}
              </Button>
              <Button variant="ghost" onClick={resetLogo} title="Rétablir le logo Miya par défaut">
                <RotateCcw size={16} />
              </Button>
            </div>
          </div>

          <BrandColorField draft={draft} patch={patch} />

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("set.firm.raison")}>
              <Input value={draft.name} onChange={(e) => patch("name", e.target.value)} />
            </Field>
            <Field label={t("set.firm.legalForm")} hint={t("set.firm.legalForm.hint")}>
              <Input value={draft.legal_form ?? ""} onChange={(e) => patch("legal_form", e.target.value)} placeholder="Ex. SARL AU" />
            </Field>
            <Field label={t("set.firm.capital")} hint={t("set.firm.capital.hint")}>
              <Input
                type="number"
                value={draft.share_capital ?? ""}
                onChange={(e) => patch("share_capital", e.target.value ? Number(e.target.value) : undefined)}
                placeholder="Ex. 100000"
              />
            </Field>
            <Field label={t("set.firm.regime")}>
              <Select
                value={draft.regime}
                onChange={(e) => patch("regime", e.target.value as Regime)}
              >
                <option value="SMIG">SMIG (général)</option>
                <option value="SMAG">SMAG (agricole)</option>
              </Select>
            </Field>
            <Field label="ICE" hint={t("set.firm.ice.hint")}>
              <Input value={draft.ice ?? ""} onChange={(e) => patch("ice", e.target.value)} />
            </Field>
            <Field label={t("set.firm.if")}>
              <Input
                value={draft.if_fiscal ?? ""}
                onChange={(e) => patch("if_fiscal", e.target.value)}
              />
            </Field>
            <Field label={t("set.firm.patente")}>
              <Input value={draft.patente ?? ""} onChange={(e) => patch("patente", e.target.value)} />
            </Field>
            <Field label={t("set.firm.rc")}>
              <Input value={draft.rc ?? ""} onChange={(e) => patch("rc", e.target.value)} placeholder="Ex. 45231" />
            </Field>
            <Field label={t("set.firm.rcCity")}>
              <Input value={draft.rc_city ?? ""} onChange={(e) => patch("rc_city", e.target.value)} placeholder="Ex. Marrakech" />
            </Field>
            <Field label={t("set.firm.cnss")} hint={affRefused ? t(affRefused) : t("set.firm.cnss.format")}>
              <Input
                value={draft.cnss_affiliation ?? ""}
                onChange={(e) => patch("cnss_affiliation", e.target.value)}
                placeholder="Ex. 9829609"
              />
            </Field>
            <Field label={t("emp.phone")}>
              <Input value={draft.phone ?? ""} onChange={(e) => patch("phone", e.target.value)} placeholder="+212 5 …" />
            </Field>
            <Field label={t("set.firm.email")}>
              <Input type="email" value={draft.email ?? ""} onChange={(e) => patch("email", e.target.value)} placeholder="contact@…" />
            </Field>
            <Field label={t("set.firm.city")}>
              <Input value={draft.city ?? ""} onChange={(e) => patch("city", e.target.value)} />
            </Field>
            <Field label={t("set.firm.address")}>
              <Input
                value={draft.address ?? ""}
                onChange={(e) => patch("address", e.target.value)}
              />
            </Field>
            <Field label={t("set.firm.signatory")} hint={t("set.firm.signatory.hint")}>
              <Input value={draft.signatory_name ?? ""} onChange={(e) => patch("signatory_name", e.target.value)} placeholder="Ex. Miya BELKORA" />
            </Field>
            <Field label={t("set.firm.signatoryRole")} hint={t("set.firm.signatoryRole.hint")}>
              <Input value={draft.signatory_role ?? ""} onChange={(e) => patch("signatory_role", e.target.value)} placeholder="Ex. Gérante" />
            </Field>
            <Field label={t("set.firm.odooId")} hint={t("set.firm.odooId.hint")}>
              <Input
                type="number"
                value={draft.odoo_company_id ?? ""}
                onChange={(e) => patch("odoo_company_id", e.target.value ? Number(e.target.value) : undefined)}
              />
            </Field>
          </div>

          <div className="mt-4">
            <Field
              label="Correspondance des comptes app → Odoo (envoi des écritures de paie)"
              hint="Une paire « codeApp = codeOdoo » par ligne, UNIQUEMENT si le plan Odoo n'utilise pas les mêmes codes (ex. 5141 = 51410000). Vide = mêmes codes. Sert au bouton « Envoyer vers Odoo » du volet Écritures."
            >
              <textarea
                className="w-full h-28 rounded-md border border-input bg-background p-3 text-sm font-mono"
                value={accountMapText}
                placeholder={"5141 = 51410000\n5161 = 51610000\n4441 = 44410000"}
                onChange={(e) => {
                  setAccountMapText(e.target.value);
                  const m = parseAccountMap(e.target.value);
                  patch("odoo_account_map", Object.keys(m).length ? m : undefined);
                }}
              />
            </Field>
          </div>

          {/* Aperçu des mentions légales telles qu'elles figureront sur les documents */}
          <div className="mt-5 rounded-md border bg-muted/40 p-4">
            <div className="text-xs font-medium text-muted-foreground">Aperçu des mentions légales (documents)</div>
            <div className="mt-1.5 text-sm font-semibold">
              {draft.name.toUpperCase()}
              {firmDescriptor(draft) && <span className="font-normal text-muted-foreground"> — {firmDescriptor(draft)}</span>}
            </div>
            {firmLegalLine(draft, { includeAddress: true }) ? (
              <div className="mt-1 text-xs text-muted-foreground">{firmLegalLine(draft, { includeAddress: true })}</div>
            ) : (
              <div className="mt-1 text-xs text-warning">Aucune mention légale renseignée — les documents afficheront un en-tête incomplet.</div>
            )}
          </div>

          {firmMsg && (
            <p className="mt-4 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              {firmMsg} Enregistrement impossible tant que le N° d'affiliation n'est pas corrigé (ou vidé).
            </p>
          )}

          <div className="mt-5">
            <Button onClick={saveFirm}>
              <Save size={16} />
              Enregistrer
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>
            <span className="inline-flex items-center gap-2">
              <KeyRound size={16} className="text-primary" />
              Code de validation (paie &amp; écritures comptables)
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-4 text-sm text-muted-foreground">
            Code à <b>4 chiffres</b> exigé pour <b>valider la paie</b> d'une période et <b>verrouiller les écritures
            comptables</b>. Garde-fou anti-erreur (double consentement) — le code est stocké <b>haché</b>, jamais en clair.
            {" "}Le code est <b>propre à chaque société</b> : « Définir » l'enregistre pour <b>{draft.name}</b>,
            « Appliquer à toutes les sociétés » l'active d'un coup pour toutes (Miya, Ahmed…), chacune restant
            modifiable ensuite.
            {" "}Statut pour {draft.name} :{" "}
            {hasPin ? <Badge tone="success">Code défini</Badge> : <Badge tone="warning">Aucun code — validation libre</Badge>}
          </p>
          <div className="grid gap-4 sm:grid-cols-2 max-w-lg">
            <Field label={hasPin ? "Nouveau code (4 chiffres)" : "Code (4 chiffres)"}>
              <Input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pin1}
                placeholder="••••"
                onChange={(e) => { setPinMsg(null); setPin1(e.target.value.replace(/\D/g, "").slice(0, 4)); }}
              />
            </Field>
            <Field label="Confirmer le code">
              <Input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pin2}
                placeholder="••••"
                onChange={(e) => { setPinMsg(null); setPin2(e.target.value.replace(/\D/g, "").slice(0, 4)); }}
              />
            </Field>
          </div>
          {pinMsg && (
            <p className={`mt-2 text-sm ${pinMsg.ok ? "text-success" : "text-destructive"}`}>{pinMsg.text}</p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => void savePin()} disabled={pin1.length !== 4 || pin2.length !== 4}>
              <Save size={16} /> {hasPin ? `Modifier pour ${draft.name}` : `Définir pour ${draft.name}`}
            </Button>
            {s.firms.length > 1 && (
              <Button variant="sage" onClick={() => void applyPinToAll()} disabled={pin1.length !== 4 || pin2.length !== 4}>
                <KeyRound size={16} /> Appliquer à toutes les sociétés ({s.firms.length})
              </Button>
            )}
            {hasPin && (
              <Button variant="outline" onClick={clearPin}>
                <ShieldX size={16} /> Supprimer le code
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>
            <span className="inline-flex items-center gap-2">
              <CalendarDays size={16} className="text-sage" />
              Congés sur le bulletin de paie
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-muted-foreground">
            Source des congés : <b>la loi — décompte de l'application (art. 231-232)</b>, automatiquement
            actualisé chaque mois. L'import Odoo ci-dessous reste <b>consultatif</b> (comparaison) et ne
            pilote plus le bulletin (bonne pratique MD).
          </p>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="radio" name="leaveSrc" checked={leaveSource === "app"} onChange={() => setLeaveSource("app")} />
              Décompte de l'application <span className="text-muted-foreground">(art. 231-232) — source officielle</span>
            </label>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => void importOdooLeaves()} disabled={leaveBusy}>
              {leaveBusy ? <Loader2 size={15} className="animate-spin" /> : <Plug size={15} />} Importer les soldes de congés (Odoo)
            </Button>
            {leaveMsg && <span className={`text-xs ${leaveMsg.ok ? "text-success" : "text-destructive"}`}>{leaveMsg.text}</span>}
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Odoo lu (<code className="font-mono">hr.employee</code>) : jours alloués / pris / restants
            (<code className="font-mono">allocation_count</code>, <code className="font-mono">allocation_used_count</code>,
            <code className="font-mono"> remaining_leaves</code>, détectés selon la version). <b>Reconnaissance
            automatique</b> des salariés par clés stables — <b>lien Odoo, matricule, CIN, N° CNSS puis nom</b>
            (aucune invention ; le lien <code className="font-mono">_odoo_id</code> est mémorisé pour la suite). Les
            salariés non appariés sont signalés, jamais devinés. Une fois importés, les soldes figurent sur le bulletin
            en synthèse (acquis / pris / solde).
          </p>
        </CardContent>
      </Card>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>{t("set.regul.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-4 max-w-[160px]">
            <Field label={t("set.regul.year")}>
              <Select value={paramYear} onChange={(e) => setParamYear(Number(e.target.value))}>
                {AVAILABLE_YEARS.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Table>
            <thead>
              <tr>
                <Th>{t("set.regul.col.param")}</Th>
                <Th className="text-right">{t("set.regul.col.value")}</Th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <Td>{t("set.regul.smig")}</Td>
                <Td className="text-right num">{mad(p.smigHourly)}</Td>
              </tr>
              <tr>
                <Td>{t("set.regul.base")}</Td>
                <Td className="text-right num">{p.legalMonthlyHours} h</Td>
              </tr>
              <tr>
                <Td>{t("set.regul.cnssEmp")} {mad(p.cnssCeiling)})</Td>
                <Td className="text-right num">{pct(p.cnssEmployeeRate)}</Td>
              </tr>
              <tr>
                <Td>{t("set.regul.amoEmp")}</Td>
                <Td className="text-right num">{pct(p.amoEmployeeRate)}</Td>
              </tr>
              <tr>
                <Td>{t("set.regul.cnssPat")}</Td>
                <Td className="text-right num">{pct(p.cnssEmployerRate)}</Td>
              </tr>
              <tr>
                <Td>{t("set.regul.af")}</Td>
                <Td className="text-right num">{pct(p.familyAllocRate)}</Td>
              </tr>
              <tr>
                <Td>{t("set.regul.amoPat")}</Td>
                <Td className="text-right num">{pct(p.amoEmployerRate)}</Td>
              </tr>
              <tr>
                <Td>{t("set.regul.tfp")}</Td>
                <Td className="text-right num">{pct(p.tfpRate)}</Td>
              </tr>
              <tr>
                <Td>{t("set.regul.fraisPro")} {mad(p.fraisProHighCapAnnual)})</Td>
                <Td className="text-right num">
                  {pct(p.fraisProLowRate)} / {pct(p.fraisProHighRate)}
                </Td>
              </tr>
              <tr>
                <Td>{t("set.regul.family")} {p.familyDeductionMaxPersons} {t("set.regul.persons")}</Td>
                <Td className="text-right num">{mad(p.familyDeductionMonthly)} {t("set.regul.perPerson")}</Td>
              </tr>
            </tbody>
          </Table>
          <p className="mt-3 text-xs text-muted-foreground">
            {t("set.regul.note1")}{" "}
            <code className="font-mono">payroll_params</code>{t("set.regul.note2")}
          </p>
        </CardContent>
      </Card>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>
            <span className="inline-flex items-center gap-2">
              <ScrollText size={16} className="text-sage" />
              {t("set.latex.title")}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <textarea
            className="w-full h-40 rounded-md border border-input bg-background p-3 text-sm font-mono"
            value={draft.rh_template_latex ?? ""}
            placeholder={TEMPLATE_PLACEHOLDER}
            onChange={(e) => { patch("rh_template_latex", e.target.value); setLatexSaved(false); }}
          />
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button onClick={saveRhTemplate}>
              <Save size={16} />
              Enregistrer
            </Button>
            {isMiyaFirm && (
              <Button
                variant="outline"
                onClick={() => { patch("rh_template_latex", MIYA_RH_LATEX_TEMPLATE); setLatexSaved(false); }}
              >
                <RotateCcw size={16} />
                Charger le modèle Miya (mbd-style)
              </Button>
            )}
            {draft.rh_template_latex && (
              <Button
                variant="ghost"
                onClick={() => { patch("rh_template_latex", ""); setLatexSaved(false); }}
              >
                <Trash2 size={16} />
                Vider (gabarit par défaut)
              </Button>
            )}
            {latexSaved && (
              <span className="inline-flex items-center gap-1.5 text-sm font-medium text-success">
                <Check size={16} /> Modèle enregistré
              </span>
            )}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Ce template pilote l'export <span className="font-medium">LaTeX (.tex)</span> des documents RH
            (bouton « LaTeX » de chaque volet Documents). Il est <span className="font-medium">sans aucun impact</span> sur le
            bulletin de paie. Champ vide = gabarit LaTeX par défaut aux couleurs de la société.
          </p>
        </CardContent>
      </Card>

      <UsersCard />
      <LoginAuditCard />

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>
            <span className="inline-flex items-center gap-2">
              <Users size={16} className="text-primary" />
              {t("set.roles.title")}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <thead>
              <tr>
                <Th>{t("set.roles.col.role")}</Th>
                <Th>{t("set.roles.col.label")}</Th>
                <Th>{t("set.roles.col.desc")}</Th>
              </tr>
            </thead>
            <tbody>
              {ROLES.map((r) => (
                <tr key={r.role}>
                  <Td>
                    <Badge tone={r.tone}>{r.role}</Badge>
                  </Td>
                  <Td>{r.label}</Td>
                  <Td className="text-muted-foreground">{r.desc}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </CardContent>
      </Card>

      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle>
            <span className="inline-flex items-center gap-2 text-destructive">
              <ShieldX size={16} />
              {t("set.danger.title")}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-4 text-sm text-muted-foreground">
            {t("set.reset.note")}
          </p>
          <Button variant="destructive" onClick={resetDemo}>
            <ShieldX size={16} />
            {t("set.reset.btn")}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

/* ---------------- Gestion des utilisateurs (auth) ---------------- */
function UsersCard() {
  const t = useT();
  const s = useStore();
  const session = useSession();
  const isSuperAdmin = session?.role === "super_admin";
  const users = s.users ?? [];

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ username: "", full_name: "", role: "gestionnaire_paie" as AppRole, firm_id: "" as string, password: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const setF = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  if (!isSuperAdmin) {
    return (
      <Card className="mb-6">
        <CardHeader>
          <CardTitle>
            <span className="inline-flex items-center gap-2">
              <Users size={16} className="text-primary" />
              {t("set.users.title")}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <ShieldAlert size={16} className="mt-0.5 shrink-0 text-warning" />
            Seul le super administrateur peut créer et gérer les comptes de connexion.
          </p>
        </CardContent>
      </Card>
    );
  }

  async function create() {
    setMsg(null);
    const username = form.username.trim();
    if (!username) return setMsg({ ok: false, text: "Identifiant requis." });
    if (form.password.length < 6) return setMsg({ ok: false, text: "Mot de passe : 6 caractères minimum." });
    if (users.some((u) => u.username.trim().toLowerCase() === username.toLowerCase()))
      return setMsg({ ok: false, text: "Cet identifiant existe déjà." });
    setBusy(true);
    try {
      const password_hash = await hashPassword(form.password);
      const now = new Date().toISOString();
      const user: AppUser = {
        id: uid("user"),
        username,
        full_name: form.full_name.trim() || undefined,
        role: form.role,
        firm_id: form.firm_id || null,
        password_hash,
        is_active: true,
        created_at: now,
      };
      actions.addUser(user);
      setMsg({ ok: true, text: `Compte « ${username} » créé.` });
      setForm({ username: "", full_name: "", role: "gestionnaire_paie", firm_id: "", password: "" });
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(u: AppUser) {
    const pw = window.prompt(`Nouveau mot de passe pour « ${u.username} » (6 caractères min.) :`);
    if (pw == null) return;
    if (pw.length < 6) { window.alert("Mot de passe trop court (6 caractères minimum)."); return; }
    const password_hash = await hashPassword(pw);
    actions.updateUser({ ...u, password_hash });
    window.alert("Mot de passe réinitialisé.");
  }

  function toggleActive(u: AppUser) {
    actions.updateUser({ ...u, is_active: !u.is_active });
  }

  function remove(u: AppUser) {
    if (window.confirm(`Supprimer le compte « ${u.username} » ? Irréversible.`)) actions.removeUser(u.id);
  }

  const firmName = (id?: string | null) => (id ? s.firms.find((f) => f.id === id)?.name ?? "—" : "Toutes");

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>
          <span className="inline-flex items-center gap-2">
            <Users size={16} className="text-primary" />
            {t("set.users.title")} ({users.length})
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Table wide>
          <thead>
            <tr>
              <Th>{t("set.users.col.login")}</Th><Th>{t("set.users.col.name")}</Th><Th>{t("set.roles.col.role")}</Th><Th>{t("set.users.col.firm")}</Th><Th>{t("set.users.col.state")}</Th><Th></Th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className={u.id === session?.id ? "bg-accent/40" : ""}>
                <Td className="font-medium">
                  {u.username}
                  {u.is_super && <Badge tone="destructive" className="ml-2">super</Badge>}
                  {u.id === session?.id && <span className="ml-2 text-[11px] text-muted-foreground">(vous)</span>}
                </Td>
                <Td className="text-muted-foreground">{u.full_name ?? "—"}</Td>
                <Td><Badge tone="sage">{ROLE_LABELS[u.role]}</Badge></Td>
                <Td className="text-muted-foreground">{firmName(u.firm_id)}</Td>
                <Td>
                  {u.is_active
                    ? <Badge tone="success">actif</Badge>
                    : <Badge tone="muted">désactivé</Badge>}
                </Td>
                <Td className="text-right">
                  <div className="flex justify-end gap-1">
                    <Button size="icon" variant="ghost" title={t("set.users.resetPw")} onClick={() => resetPassword(u)}>
                      <KeyRound size={15} />
                    </Button>
                    {!u.is_super && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => toggleActive(u)}>
                          {u.is_active ? "Désactiver" : "Activer"}
                        </Button>
                        <Button size="icon" variant="ghost" className="text-destructive" title="Supprimer" onClick={() => remove(u)}>
                          <Trash2 size={15} />
                        </Button>
                      </>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>

        {open ? (
          <div className="mt-4 rounded-md border bg-muted/40 p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("set.users.login")}>
                <Input value={form.username} onChange={(e) => setF({ username: e.target.value })} placeholder="prenom.nom@pepinierebelkora.com" spellCheck={false} />
              </Field>
              <Field label={t("set.users.fullName")}>
                <Input value={form.full_name} onChange={(e) => setF({ full_name: e.target.value })} placeholder="Prénom NOM" />
              </Field>
              <Field label={t("set.roles.col.role")}>
                <Select value={form.role} onChange={(e) => setF({ role: e.target.value as AppRole })}>
                  {ROLES.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
                </Select>
              </Field>
              <Field label={t("set.users.firm")} hint={t("set.users.firm.hint")}>
                <Select value={form.firm_id} onChange={(e) => setF({ firm_id: e.target.value })}>
                  <option value="">{t("set.users.allFirms")}</option>
                  {s.firms.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </Select>
              </Field>
              <Field label={t("set.users.password")} hint={t("set.users.password.hint")}>
                <Input type="password" value={form.password} onChange={(e) => setF({ password: e.target.value })} placeholder="••••••••" autoComplete="new-password" />
              </Field>
            </div>
            {msg && <p className={`mt-3 text-sm ${msg.ok ? "text-success" : "text-destructive"}`}>{msg.text}</p>}
            <div className="mt-4 flex gap-2">
              <Button onClick={create} disabled={busy}>
                {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Créer le compte
              </Button>
              <Button variant="ghost" onClick={() => { setOpen(false); setMsg(null); }}>Annuler</Button>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex items-center gap-3">
            <Button variant="outline" onClick={() => setOpen(true)}><UserPlus size={16} /> Nouvel utilisateur</Button>
            {msg?.ok && <span className="text-sm text-success">{msg.text}</span>}
          </div>
        )}

        <p className="mt-4 text-[11px] text-muted-foreground">
          Authentification locale (ce navigateur). Les mots de passe ne sont jamais stockés en clair
          (empreinte SHA-256). Le super administrateur ne peut être ni supprimé ni désactivé.
        </p>
      </CardContent>
    </Card>
  );
}

/* ---------------- Journal des connexions (audit d'accès) ---------------- */
const LOGIN_REASON_KEY: Record<LoginFailReason, TKey> = {
  empty: "set.login.reason.empty",
  unknown_user: "set.login.reason.unknown_user",
  disabled: "set.login.reason.disabled",
  bad_password: "set.login.reason.bad_password",
};

function LoginAuditCard() {
  const t = useT();
  const s = useStore();
  const session = useSession();
  const isSuperAdmin = session?.role === "super_admin";
  const [filter, setFilter] = useState<"all" | "success" | "failed" | "logout">("all");

  // Volet sensible : la traçabilité des accès est réservée au super administrateur.
  if (!isSuperAdmin) {
    return (
      <Card className="mb-6">
        <CardHeader>
          <CardTitle>
            <span className="inline-flex items-center gap-2">
              <History size={16} className="text-primary" />
              {t("set.login.title")}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <ShieldAlert size={16} className="mt-0.5 shrink-0 text-warning" />
            {t("set.login.superOnly")}
          </p>
        </CardContent>
      </Card>
    );
  }

  const all = s.loginEvents ?? [];
  // Plus récent en tête (le journal est stocké dans l'ordre chronologique).
  const rows: LoginEvent[] = [...all]
    .reverse()
    .filter((e) => filter === "all" || e.outcome === filter);

  const firmName = (id?: string | null) =>
    id ? s.firms.find((f) => f.id === id)?.name ?? "—" : t("set.users.allFirms");

  function clearLog() {
    if (window.confirm("Vider le journal des connexions ? Cette action est irréversible.")) {
      actions.clearLoginEvents();
    }
  }

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>
          <span className="inline-flex items-center gap-2">
            <History size={16} className="text-primary" />
            {t("set.login.title")} ({all.length})
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-4 text-[13px] text-muted-foreground">{t("set.login.hint")}</p>

        <div className="mb-4 flex flex-wrap items-center gap-3">
          <span className="text-xs text-muted-foreground">
            {all.length} {t("set.login.count")}
          </span>
          <Select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="ml-auto w-full sm:w-44">
            <option value="all">{t("set.login.filter.all")}</option>
            <option value="success">{t("set.login.filter.success")}</option>
            <option value="failed">{t("set.login.filter.failed")}</option>
            <option value="logout">{t("set.login.filter.logout")}</option>
          </Select>
          {all.length > 0 && (
            <Button variant="outline" size="sm" className="text-destructive" onClick={clearLog}>
              <Trash2 size={15} /> {t("set.login.clear")}
            </Button>
          )}
        </div>

        <Table>
          <thead>
            <tr>
              <Th>{t("set.login.col.date")}</Th>
              <Th>{t("set.login.col.user")}</Th>
              <Th>{t("set.roles.col.role")}</Th>
              <Th>{t("set.users.col.firm")}</Th>
              <Th>{t("set.login.col.outcome")}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} className="hover:bg-muted/40">
                <Td className="num text-xs whitespace-nowrap">{dateTimeFr(e.at)}</Td>
                <Td>
                  <div className="font-medium">{e.username || "—"}</div>
                  {e.full_name && <div className="text-xs text-muted-foreground">{e.full_name}</div>}
                  {!e.user_id && (
                    <div className="text-[11px] text-muted-foreground italic">{t("set.login.unknownAccount")}</div>
                  )}
                </Td>
                <Td className="text-muted-foreground">{e.role ? ROLE_LABELS[e.role] : "—"}</Td>
                <Td className="text-muted-foreground">{firmName(e.firm_id)}</Td>
                <Td>
                  {e.outcome === "success" ? (
                    <Badge tone="success">
                      <span className="inline-flex items-center gap-1"><LogIn size={12} /> {t("set.login.outcome.success")}</span>
                    </Badge>
                  ) : e.outcome === "logout" ? (
                    <Badge tone="muted">
                      <span className="inline-flex items-center gap-1"><LogOut size={12} /> {t("set.login.outcome.logout")}</span>
                    </Badge>
                  ) : (
                    <span className="inline-flex items-center gap-1.5">
                      <Badge tone="destructive">
                        <span className="inline-flex items-center gap-1"><CircleSlash size={12} /> {t("set.login.outcome.failed")}</span>
                      </Badge>
                      {e.reason && (
                        <span className="text-[11px] text-muted-foreground">{t(LOGIN_REASON_KEY[e.reason])}</span>
                      )}
                    </span>
                  )}
                </Td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <Td colSpan={5} className="py-8 text-center text-muted-foreground">
                  {t("set.login.empty")}
                </Td>
              </tr>
            )}
          </tbody>
        </Table>
      </CardContent>
    </Card>
  );
}

/* ---------------- Gestion des sociétés ---------------- */
function FirmsCard() {
  const t = useT();
  const s = useStore();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [regime, setRegime] = useState<"SMIG" | "SMAG">("SMIG");

  function create() {
    if (!name.trim()) return;
    const id = uid("firm");
    actions.upsertFirm({ id, name: name.trim(), regime, logo_path: "/logo-miya.png" });
    actions.setCurrentFirm(id);
    setName("");
    setCreating(false);
  }

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>
          <span className="inline-flex items-center gap-2">
            <Building2 size={16} className="text-primary" />
            {t("set.firms.title")} ({s.firms.length})
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <thead>
            <tr>
              <Th>{t("set.users.col.firm")}</Th><Th>Régime</Th><Th>ICE</Th><Th>Odoo</Th><Th></Th>
            </tr>
          </thead>
          <tbody>
            {s.firms.map((f) => (
              <tr key={f.id} className={f.id === s.currentFirmId ? "bg-accent/40" : ""}>
                <Td className="font-medium">{f.name}</Td>
                <Td><Badge tone="sage">{f.regime}</Badge></Td>
                <Td className="text-muted-foreground num">{f.ice ?? "—"}</Td>
                <Td className="text-muted-foreground num">{f.odoo_company_id ?? "—"}</Td>
                <Td className="text-right">
                  <div className="flex justify-end gap-1">
                    {f.id !== s.currentFirmId && (
                      <Button size="sm" variant="outline" onClick={() => actions.setCurrentFirm(f.id)}>Activer</Button>
                    )}
                    {s.firms.length > 1 && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="text-destructive"
                        title={t("set.firms.deleteTitle")}
                        onClick={() => {
                          if (window.confirm(`Supprimer « ${f.name} » et tous ses salariés ? Irréversible.`)) actions.removeFirm(f.id);
                        }}
                      >
                        <Trash2 size={15} />
                      </Button>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>

        {creating ? (
          <div className="mt-4 flex flex-wrap items-end gap-3 rounded-md border bg-muted/40 p-4">
            <Field label={t("set.firm.raison")}>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nouvelle société SARL" className="w-full sm:w-64" />
            </Field>
            <Field label={t("set.firm.regime")}>
              <Select value={regime} onChange={(e) => setRegime(e.target.value as "SMIG" | "SMAG")} className="w-full sm:w-40">
                <option value="SMIG">SMIG (général)</option>
                <option value="SMAG">SMAG (agricole)</option>
              </Select>
            </Field>
            <Button onClick={create}><Check size={16} /> {t("set.firms.createBtn")}</Button>
            <Button variant="ghost" onClick={() => setCreating(false)}>Annuler</Button>
          </div>
        ) : (
          <div className="mt-4">
            <Button variant="outline" onClick={() => setCreating(true)}><Plus size={16} /> {t("set.firms.create")}</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/* ---------------- Connexion Odoo ---------------- */
function OdooCard() {
  const t = useT();
  const s = useStore();
  const [cfg, setCfg] = useState<OdooConfig>(s.odoo ?? { url: "/odoo", db: "pepiniere-belkora", username: "", apiKey: "" });
  const [status, setStatus] = useState<{ ok?: boolean; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof OdooConfig, v: string) => setCfg((c) => ({ ...c, [k]: v }));

  // Mapping société ↔ Odoo : liste res.company et affecte le company_id à la société active.
  const firm = currentFirm(s);
  const [companies, setCompanies] = useState<{ id: number; name: string }[] | null>(null);
  const [loadingCos, setLoadingCos] = useState(false);

  async function loadCompanies() {
    setLoadingCos(true);
    setStatus(null);
    try {
      const list = await odooListCompanies(cfg);
      setCompanies(list);
      actions.setOdooConfig(cfg);
    } catch (e) {
      setStatus({ ok: false, msg: `Sociétés Odoo : ${(e as Error).message}. Vérifiez l'URL/CORS et la clé API.` });
    } finally {
      setLoadingCos(false);
    }
  }

  async function test() {
    setBusy(true);
    setStatus(null);
    try {
      const r = await odooTestConnection(cfg);
      setStatus({ ok: true, msg: `Connecté — Odoo ${r.version}, uid ${r.uid}.` });
      actions.setOdooConfig(cfg);
    } catch (e) {
      setStatus({ ok: false, msg: `Échec : ${(e as Error).message}. Vérifiez l'URL/CORS (proxy) et la clé API.` });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>
          <span className="inline-flex items-center gap-2">
            <Plug size={16} className="text-sage" />
            {t("set.odoo.title")}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="URL Odoo" hint='En dev, garder "/odoo" (proxy CORS). Une URL directe https:// ne marche que si Odoo renvoie les en-têtes CORS.'>
            <Input value={cfg.url} onChange={(e) => set("url", e.target.value)} placeholder="/odoo" />
          </Field>
          <Field label={t("set.odoo.db")}>
            <Input value={cfg.db} onChange={(e) => set("db", e.target.value)} placeholder="pepiniere-belkora" />
          </Field>
          <Field label={t("set.odoo.login")} hint={t("set.odoo.login.hint")}>
            <Input value={cfg.username} onChange={(e) => set("username", e.target.value)} placeholder="prenom.nom@pepinierebelkora.com" />
          </Field>
          <Field label={t("set.odoo.apiKey")} hint="À générer dans Odoo : avatar → Préférences → « Sécurité du compte » → « Nouvelle clé API ». Collez-la ici.">
            <Input type="password" value={cfg.apiKey} onChange={(e) => set("apiKey", e.target.value)} placeholder="clé API Odoo" />
          </Field>
        </div>
        {(!cfg.username?.trim() || !cfg.apiKey?.trim()) && (
          <p className="mt-3 flex items-start gap-1.5 text-xs text-warning">
            <Plug size={13} className="mt-0.5 shrink-0" />
            Identifiant ou clé API manquant : les fonctions Odoo (import, synchronisation, audit RIB)
            resteront bloquées tant que ces champs ne sont pas renseignés et testés.
          </p>
        )}
        <div className="mt-4 flex items-center gap-3">
          <Button onClick={test} disabled={busy || !cfg.url || !cfg.db}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Plug size={16} />} Tester &amp; enregistrer
          </Button>
          <Button variant="outline" onClick={() => actions.setOdooConfig(cfg)}><Save size={16} /> Enregistrer</Button>
          {status && (
            <span className={status.ok ? "text-sm text-success" : "text-sm text-destructive"}>{status.msg}</span>
          )}
        </div>

        <div className="mt-5 rounded-md border bg-muted/30 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-medium">
              ID société Odoo de « {firm.name} » :{" "}
              {firm.odoo_company_id != null ? (
                <Badge tone="sage">company_id {firm.odoo_company_id}</Badge>
              ) : (
                <Badge tone="destructive">non renseigné</Badge>
              )}
            </p>
            <Button variant="outline" size="sm" onClick={loadCompanies} disabled={loadingCos || !cfg.url || !cfg.db}>
              {loadingCos ? <Loader2 size={15} className="animate-spin" /> : <Building2 size={15} />} Lister les sociétés Odoo
            </Button>
          </div>
          {companies &&
            (companies.length === 0 ? (
              <p className="mt-3 text-xs text-muted-foreground">Aucune société renvoyée par Odoo.</p>
            ) : (
              <div className="mt-3">
                <Table>
                  <thead>
                    <tr>
                      <Th>ID</Th><Th>Société Odoo</Th><Th></Th>
                    </tr>
                  </thead>
                  <tbody>
                    {companies.map((c) => (
                      <tr key={c.id}>
                        <Td className="num">{c.id}</Td>
                        <Td>{c.name}</Td>
                        <Td className="text-right">
                          {firm.odoo_company_id === c.id ? (
                            <Badge tone="sage">affectée</Badge>
                          ) : (
                            <Button size="sm" variant="outline" onClick={() => actions.upsertFirm({ ...firm, odoo_company_id: c.id })}>
                              Affecter
                            </Button>
                          )}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            ))}
          <p className="mt-2 text-[11px] text-muted-foreground">
            Corrige l'erreur « Renseignez l'ID société Odoo » : choisissez la société Odoo correspondante,
            son <code className="font-mono">company_id</code> est enregistré sur la société active.
          </p>
        </div>

        <p className="mt-3 text-xs text-muted-foreground">
          L'import se lance depuis la page <b>Salariés</b> (bouton « Importer depuis Odoo »), filtré par le
          <code className="font-mono"> company_id</code> Odoo de la société active. Mapping : name, salaire
          (<code className="font-mono">wage</code> mensuel → taux horaire sur 191 h), CIN (identification_id),
          matricule (registration_number), CNSS (l10n_ma_cnss_number), poste, situation, personnes à charge,
          département. Salariés sans <code className="font-mono">wage</code> renseigné (ouvriers cash) → repli SMIG.
        </p>
      </CardContent>
    </Card>
  );
}

/* ================================================================= Persistance cloud (Supabase) ================================================================= */

function useSyncStatus(): { status: SyncStatus; error: string } {
  const [, force] = useState(0);
  useEffect(() => subscribeSync(() => force((n) => n + 1)), []);
  return { status: getSyncStatus(), error: getSyncError() };
}

const SYNC_LABEL: Record<SyncStatus, string> = {
  off: "Non configuré (local uniquement)",
  syncing: "Synchronisation…",
  saved: "Synchronisé",
  error: "Erreur de synchronisation",
};

function CloudSyncCard() {
  const t = useT();
  const session = useSession();
  const isSuperAdmin = session?.role === "super_admin";
  const existing = getSupabaseConfig();
  const [url, setUrl] = useState(existing?.url ?? "");
  const [anonKey, setAnonKey] = useState(existing?.anonKey ?? "");
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; error?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const { status, error } = useSyncStatus();
  const configured = isSupabaseConfigured();

  // Volet sensible : la persistance cloud (URL + clé, portée de TOUTES les données) est
  // réservée au super administrateur. Les autres rôles voient un simple avis, sans les champs.
  if (!isSuperAdmin) {
    return (
      <Card className="mb-6">
        <CardHeader>
          <CardTitle>
            <span className="inline-flex items-center gap-2">
              <Cloud size={16} className="text-primary" />
              {t("set.cloud.title")}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <ShieldAlert size={16} className="mt-0.5 shrink-0 text-warning" />
            Seul le super administrateur peut configurer la persistance cloud (Supabase).
          </p>
        </CardContent>
      </Card>
    );
  }

  async function handleTest() {
    setTesting(true);
    setResult(null);
    const res = await testConnection({ url: url.trim(), anonKey: anonKey.trim() });
    setResult(res);
    setTesting(false);
  }

  async function handleSave() {
    setSupabaseConfig({ url: url.trim(), anonKey: anonKey.trim() });
    await hydrateFromRemote(); // adopte le cloud partagé (ou l'initialise avec l'état local)
    setResult({ ok: true });
  }

  // Relance manuelle : après un échec réseau au démarrage, le statut restait en
  // erreur jusqu'au rechargement — ce bouton resynchronise sans recharger la page.
  async function handleRetry() {
    setTesting(true);
    try {
      await hydrateFromRemote();
    } finally {
      setTesting(false);
    }
  }

  function handleDisable() {
    if (!window.confirm("Désactiver la synchronisation cloud ? Les données restent en local sur cet appareil.")) return;
    setSupabaseConfig(null);
    setUrl("");
    setAnonKey("");
    setResult(null);
  }

  async function copySql() {
    try {
      await navigator.clipboard.writeText(SUPABASE_SQL);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  }

  const tone = status === "saved" ? "sage" : status === "error" ? "destructive" : status === "syncing" ? "warning" : "muted";

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>
          <span className="inline-flex items-center gap-2">
            <Cloud size={16} className="text-primary" />
            {t("set.cloud.title")}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">État :</span>
          <Badge tone={tone as "sage" | "destructive" | "warning" | "muted"}>
            {configured ? (
              <span className="inline-flex items-center gap-1.5">
                {status === "syncing" ? <Loader2 size={12} className="animate-spin" /> : <Database size={12} />}
                {SYNC_LABEL[status]}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5"><CloudOff size={12} /> {SYNC_LABEL.off}</span>
            )}
          </Badge>
          {status === "error" && error && <span className="text-xs text-destructive">{error}</span>}
          {status === "error" && (
            <Button variant="outline" size="sm" onClick={() => void handleRetry()} disabled={testing} title="Relancer la synchronisation sans recharger la page">
              {testing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Réessayer
            </Button>
          )}
        </div>
        {status === "error" && (
          <p className="text-xs text-muted-foreground">
            Pistes dans l'ordre : (1) URL exacte du projet (Project Settings → API, sans chemin ajouté) ;
            (2) projet existant et non <b>en pause</b> (la pause auto suit l'inactivité des projets gratuits — dashboard Supabase → Restore) ;
            (3) clé <b>anon public</b> en cours de validité ; (4) connexion internet. Le bouton « Tester la connexion » ci-dessous donne le détail étape par étape.
          </p>
        )}

        <p className="text-[13px] text-muted-foreground">
          Sans cloud, les données vivent uniquement dans ce navigateur (perdues si le cache est vidé ou sur un
          autre appareil). Avec Supabase, elles sont <b className="text-foreground">sauvegardées en permanence</b> et
          partagées entre tous les postes. L'app reste fonctionnelle hors-ligne : le cloud se synchronise dès qu'il est joignable.
        </p>

        <div className="rounded-md border bg-muted/40 p-3 text-[13px] space-y-2">
          <p className="font-medium text-foreground">Mise en place (une seule fois)</p>
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>Créez un projet gratuit sur <span className="font-mono">supabase.com</span>.</li>
            <li>Dans <b>SQL Editor</b>, exécutez le script ci-dessous (crée la table + la sécurité RLS).</li>
            <li>Dans <b>Project Settings → API</b>, copiez l'<b>URL</b> du projet et la clé <b>anon public</b>, collez-les ci-dessous, puis « Tester » et « Activer ».</li>
          </ol>
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-muted-foreground">Script SQL à exécuter dans Supabase :</span>
            <Button variant="outline" onClick={copySql} className="h-8 px-2.5 text-xs">
              {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copié" : "Copier le SQL"}
            </Button>
          </div>
          <pre className="max-h-40 overflow-auto rounded bg-background p-2 text-[11px] leading-snug font-mono">{SUPABASE_SQL}</pre>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t("set.cloud.url")}>
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://xxxxx.supabase.co" />
          </Field>
          <Field label={t("set.cloud.anon")} hint={t("set.cloud.anon.hint")}>
            <Input value={anonKey} onChange={(e) => setAnonKey(e.target.value)} placeholder="eyJhbGciOi…" />
          </Field>
        </div>

        {result && (
          <div className={`flex items-start gap-2 rounded-md border p-2.5 text-[13px] ${result.ok ? "border-sage/40 text-foreground" : "border-destructive/40 text-destructive"}`}>
            {result.ok ? <Check size={15} className="mt-0.5 shrink-0 text-sage" /> : <ShieldAlert size={15} className="mt-0.5 shrink-0" />}
            <span>{result.ok ? "Connexion valide — synchronisation active." : result.error}</span>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={handleTest} disabled={testing || !url.trim() || !anonKey.trim()}>
            {testing ? <Loader2 size={16} className="animate-spin" /> : <Plug size={16} />} Tester la connexion
          </Button>
          <Button onClick={handleSave} disabled={!url.trim() || !anonKey.trim()}>
            <Save size={16} /> {t("set.cloud.activate")}
          </Button>
          {configured && (
            <Button variant="outline" onClick={handleDisable}>
              <CloudOff size={16} /> {t("set.cloud.disable")}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/* ================================================================= Couleur de marque (bulletins) ================================================================= */

function BrandColorField({
  draft,
  patch,
}: {
  draft: Firm;
  patch: <K extends keyof Firm>(k: K, v: Firm[K]) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const current = draft.brand_color || DEFAULT_PALETTE.limeHex;
  const pal = paletteForFirm(draft.brand_color);

  async function extractFromLogo() {
    setBusy(true);
    setMsg(null);
    const hex = await dominantColorFromImage(draft.logo_path || "/logo-miya.png");
    setBusy(false);
    if (hex) patch("brand_color", hex);
    else setMsg(t("set.brand.noColor"));
  }

  const swatches: [string, string][] = [
    ["lime", pal.limeHex],
    ["olive", pal.oliveHex],
    ["sage", pal.sageHex],
    ["tint", pal.tintHex],
    ["ink", pal.inkHex],
  ];

  return (
    <div className="mb-5 rounded-lg border border-border/60 bg-muted/20 p-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="text-sm font-medium">{t("set.brand.title")}</span>
        <input
          type="color"
          value={current}
          onChange={(e) => patch("brand_color", e.target.value)}
          className="h-8 w-12 cursor-pointer rounded border border-input bg-background p-0.5"
          aria-label={t("set.brand.title")}
        />
        <Input
          value={draft.brand_color ?? ""}
          onChange={(e) => patch("brand_color", e.target.value ? e.target.value : undefined)}
          placeholder={DEFAULT_PALETTE.limeHex}
          className="w-32 font-mono"
        />
        <Button variant="outline" onClick={extractFromLogo} disabled={busy}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <ImageUp size={15} />} {t("set.brand.extract")}
        </Button>
        <Button variant="ghost" onClick={() => patch("brand_color", undefined)}>
          <RotateCcw size={15} /> {t("set.brand.reset")}
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{t("set.brand.hint")}</p>
      {msg && <p className="mt-1 text-xs text-warning">{msg}</p>}
      <div className="mt-2.5 flex flex-wrap items-center gap-3">
        <span className="text-xs text-muted-foreground">{t("set.brand.preview")}</span>
        <div className="flex gap-1.5">
          {swatches.map(([k, hex]) => (
            <span key={k} title={hex} className="h-6 w-6 rounded border border-border/60" style={{ background: hex }} />
          ))}
        </div>
        <span className="rounded px-2.5 py-1 text-xs font-semibold text-white shadow-sm" style={{ background: pal.limeHex }}>
          NET
        </span>
        <span
          className="rounded px-2.5 py-1 text-xs font-semibold text-white"
          style={{ background: pal.oliveHex }}
        >
          En-tête
        </span>
      </div>
    </div>
  );
}

/* ================================================================= Sauvegarde ZIP (volet Administration) ================================================================= */

/**
 * Sauvegarde complète de la base locale dans un ZIP organisé en sous-dossiers
 * (PDF + Excel + JSON + binaires locaux).
 *
 * - Réservée aux administrateurs (la page Paramètres l'est déjà via ROUTE_ACCESS ;
 *   l'inclusion des comptes reste réservée au super administrateur).
 * - Périmètre : toutes les sociétés OU la société active (utile pour un export ciblé).
 * - Formats : PDF (lecture/visa), Excel (contrôle), JSON (restauration) + binaires
 *   IndexedDB présents sur ce poste (best-effort, absents listés dans le manifest).
 */
function BackupCard() {
  const s = useStore();
  const session = useSession();
  const firm = currentFirm(s);
  const isSuperAdmin = session?.role === "super_admin";
  const [scope, setScope] = useState<"all" | "firm">("all");
  const [withPdf, setWithPdf] = useState(true);
  const [withExcel, setWithExcel] = useState(true);
  const [withJson, setWithJson] = useState(true);
  const [withBinaries, setWithBinaries] = useState(true);
  const [withUsers, setWithUsers] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [meta, setMeta] = useState<BackupMeta>({});
  const [due, setDue] = useState(false);

  useEffect(() => {
    const m = readBackupMeta();
    setMeta(m);
    setDue(isQuarterlyBackupDue(m.last_at, new Date()));
  }, []);

  async function run(origin: "auto" | "volonte") {
    setMsg(null);
    if (!withPdf && !withExcel && !withJson) {
      setMsg({ ok: false, text: "Cochez au moins un format (PDF, Excel ou JSON)." });
      return;
    }
    setBusy(true);
    try {
      const scopeFirmId = scope === "firm" ? firm.id : null;
      const { blob, filename, manifest } = await buildBackupZip(getState(), {
        scopeFirmId,
        includePdf: withPdf,
        includeExcel: withExcel,
        includeJson: withJson,
        includeBinaries: withBinaries,
        includeUsers: withUsers && isSuperAdmin,
        includeRaw: true,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      const sizeMo = (blob.size / 1_048_576).toFixed(2);
      const m = markBackupDone(origin, new Date());
      setMeta(m);
      setDue(false);
      setMsg({
        ok: true,
        text: `Sauvegarde ${origin === "auto" ? "trimestrielle" : "à volonté"} ${filename} téléchargée (${sizeMo} Mo, ${manifest.files.length} fichiers, trimestre ${m.last_quarter}). ${manifest.missingBinaries.length ? `${manifest.missingBinaries.length} binaire(s) absent(s) de ce poste (voir manifest).` : "Binaires locaux inclus."}`,
      });
    } catch (e) {
      setMsg({ ok: false, text: `Échec de la sauvegarde : ${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  }

  const nextDue = nextQuarterStart(new Date()).toLocaleDateString("fr-FR");
  const currentQ = quarterLabel(new Date());
  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>
          <span className="inline-flex items-center gap-2">
            <DatabaseBackup size={16} className="text-primary" />
            Sauvegarde réelle (ZIP) — trimestrielle auto + à volonté
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className={`mb-3 rounded-md border px-3 py-2 text-[13px] ${due ? "border-amber-500 bg-amber-50 text-amber-900" : "border-green-600 bg-green-50 text-green-900"}`}>
          {meta.last_at ? (
            <>Dernière sauvegarde : <b>{new Date(meta.last_at).toLocaleString("fr-FR")}</b> (trimestre {meta.last_quarter}, origine {meta.last_origin === "auto" ? "trimestrielle" : "à volonté"}).</>
          ) : (
            <>Aucune sauvegarde ZIP enregistrée sur ce poste.</>
          )}{" "}
          {due ? (
            <>Trimestre courant <b>{currentQ}</b> non sauvegardé — <b>sauvegarde trimestrielle DUE</b>. Prochaine échéance : {nextDue}.</>
          ) : (
            <>Trimestre courant <b>{currentQ}</b> couvert. Prochaine échéance : {nextDue}.</>
          )}
        </div>
        <p className="mb-3 text-[13px] text-muted-foreground">
          Exporte les <b className="text-foreground">vraies données pertinentes</b> dans un <b className="text-foreground">ZIP</b> :{" "}
          sociétés (ICE/IF/RC/effectif), salariés (contrat, exonération ANAPEC, taux, sortie+motif),{" "}
          <b>bulletins valorisés</b> (Brut → SBI → CNSS/AMO → IR → Net → coût employeur, montants figés),{" "}
          avances/acomptes, accidents, clôtures + <b>lignes d'écritures</b> (débit=crédit), journal + demandes 48 h,{" "}
          pièces + émargements, versements non-déclarés (interne), risques. Chaque dossier en{" "}
          <span className="inline-flex items-center gap-1"><FileText size={13} /> PDF</span>,{" "}
          <span className="inline-flex items-center gap-1"><FileSpreadsheet size={13} /> Excel</span> et{" "}
          <span className="inline-flex items-center gap-1"><FileDown size={13} /> JSON</span>.
          Le dossier <code className="font-mono">99_Brut/AppState.json</code> permet la restauration.
          Les pièces jointes ne sont embarquées que si elles sont <b>présentes sur ce poste</b> (IndexedDB local).
          Rythme : <b>1 fois par trimestre</b> (T1–T4) + <b>à volonté</b> avant clôture/migration.
        </p>
        <div className="mb-3 flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" name="bk-scope" checked={scope === "all"} onChange={() => setScope("all")} />
            Toutes les sociétés ({s.firms.length})
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="bk-scope" checked={scope === "firm"} onChange={() => setScope("firm")} />
            Société active : <b>{firm.name}</b>
          </label>
        </div>
        <div className="mb-4 flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={withPdf} onChange={(e) => setWithPdf(e.target.checked)} /> PDF
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={withExcel} onChange={(e) => setWithExcel(e.target.checked)} /> Excel
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={withJson} onChange={(e) => setWithJson(e.target.checked)} /> JSON
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={withBinaries} onChange={(e) => setWithBinaries(e.target.checked)} /> Pièces binaires locales
          </label>
          {isSuperAdmin && (
            <label className="flex items-center gap-1.5" title="Hashes SHA-256 uniquement, jamais de mot de passe en clair">
              <input type="checkbox" checked={withUsers} onChange={(e) => setWithUsers(e.target.checked)} /> Comptes utilisateurs
            </label>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void run("auto")} disabled={busy} title="Sauvegarde du trimestre courant (rythme trimestriel)">
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
            {busy ? "Construction du ZIP…" : `Sauvegarde trimestrielle (${currentQ})`}
          </Button>
          <Button variant="outline" onClick={() => void run("volonte")} disabled={busy} title="Sauvegarde immédiate à volonté (avant clôture, migration, dépôt sensible)">
            {busy ? <Loader2 size={16} className="animate-spin" /> : <History size={16} />}
            {busy ? "Construction du ZIP…" : "Sauvegarde à volonté"}
          </Button>
          {msg && <span className={`text-xs ${msg.ok ? "text-success" : "text-destructive"}`}>{msg.text}</span>}
        </div>
        {!isSuperAdmin && (
          <p className="mt-2 text-[11px] text-muted-foreground">
            Comptes utilisateurs exclus (réservé au super administrateur). RIB et salaires inclus : archive sensible, à conserver en lieu sûr.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
