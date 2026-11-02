import { useMemo, useState } from "react";
import { FileDown, Printer, ShieldCheck, Copy, CheckCircle2, AlertTriangle, X, Users, UserRound, DownloadCloud } from "@/components/icons";
import { currentFirm, employeesOfFirm, useStore } from "@/data/store";
import { useT } from "@/lib/i18n";
import {
  Badge, Button, Card, CardContent, Field, PageHeader, Select, Table, Td, Th,
} from "@/components/ui/kit";
import {
  buildCndpPacks,
  buildConsentJobs,
  consentMissing,
  exportCndpConsentPdf,
  exportCndpGroupPdf,
  exportCndpPdf,
  exportCndpWorkbook,
  exportCndpZip,
  previewCndpConsentHtml,
  sitesForFirm,
  type CndpConsentKind,
  type CndpPack,
} from "@/lib/cndp-consent";

const KIND_META: Record<CndpConsentKind, { fr: string; ar: string }> = {
  pointage: { fr: "Consentement — pointage du salarié", ar: "تتبع الحضور" },
  videosurveillance: { fr: "Attestation — vidéosurveillance", ar: "المراقبة بالفيديو" },
};

/** Texte simple expliquant l’action attendue pour chaque fiche à déposer. */
const PACK_ACTION: Record<CndpPack["key"], string> = {
  "rh-paie": "À déposer sur cndp.ma : formulaire F112 (déclaration du fichier du personnel).",
  pointage: "À déposer sur cndp.ma : formulaire F112 (déclaration du pointage, sans biométrie).",
  videosurveillance: "À déposer sur cndp.ma : formulaire F211 (autorisation préalable, caméras).",
  transfert: "Seulement si vos données sortent du Maroc : formulaire F118. Sinon, ignorez cette fiche.",
};

const FORM_TONE: Record<CndpPack["form"], Parameters<typeof Badge>[0]["tone"]> = {
  F112: "sage",
  F211: "warning",
  F118: "primary",
};

export default function Cndp() {
  const s = useStore();
  const t = useT();
  const firm = currentFirm(s);
  const employees = employeesOfFirm(s, firm.id);
  const sites = useMemo(() => sitesForFirm(firm, employees), [firm, employees]);
  const [cloudAbroad, setCloudAbroad] = useState(false);
  const packs = useMemo(() => buildCndpPacks(firm, sites, { transfertActif: cloudAbroad }), [firm, employees, sites, cloudAbroad]);

  const [site, setSite] = useState("all");
  const [kind, setKind] = useState<CndpConsentKind>("pointage");
  const [empId, setEmpId] = useState("");
  const [fiche, setFiche] = useState<CndpPack | null>(null);
  const [copied, setCopied] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<null | "pdf" | "zip">(null);

  const siteLabel = site === "all" ? (sites.join(" ; ") || "—") : site;
  const employee = employees.find((e) => e.id === empId);
  const siteEmployees = employees.filter((e) => site === "all" || (e.site ?? "") === site);
  const { jobs: lotJobs, skipped } = useMemo(
    () => buildConsentJobs(kind, siteEmployees.filter((e) => selected.length === 0 || selected.includes(e.id))),
    [kind, siteEmployees, selected],
  );

  async function copyFiche(p: CndpPack) {
    const text = [
      `${p.form} — ${p.titleFr} / ${p.titleAr}`,
      `${p.procedureFr}`,
      "",
      `Qualification : ${p.qualificationFr}`,
      "",
      ...p.fiche,
      "",
      "Checklist :",
      ...p.checklistFr.map((c) => `— ${c}`),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      alert("Copie impossible dans ce navigateur : sélectionnez le texte manuellement.");
    }
  }

  function toggle(id: string, on: boolean) {
    setSelected((prev) => (on ? [...prev, id] : prev.filter((x) => x !== id)));
  }
  function toggleAll(on: boolean) {
    setSelected(on ? siteEmployees.map((e) => e.id) : []);
  }

  async function runGroup() {
    if (lotJobs.length === 0) { alert("Sélectionnez au moins un salarié."); return; }
    setBusy("pdf");
    try {
      await exportCndpGroupPdf(firm, site === "all" ? "" : site, kind, lotJobs);
    } finally { setBusy(null); }
  }
  async function runZip() {
    if (lotJobs.length === 0) { alert("Sélectionnez au moins un salarié."); return; }
    setBusy("zip");
    try {
      await exportCndpZip(firm, site === "all" ? "" : site, kind, lotJobs);
    } finally { setBusy(null); }
  }

  return (
    <div>
      <PageHeader title={t("page.cndp.title")} subtitle={`${t("page.cndp.sub")} · ${firm.name}`} />

      {/* Comprendre en 1 minute — langage simple, jargon relégué dans les fiches */}
      <Card className="mb-4">
        <CardContent className="pt-5 text-sm">
          <p className="font-semibold">Comprendre en 1 minute</p>
          <ul className="mt-2 list-disc space-y-1 pl-6 text-muted-foreground">
            <li>La loi vous oblige à <b>informer vos salariés</b> quand vous pointez leurs heures ou les filmez, et à <b>déclarer vos fichiers</b> à la CNDP (cndp.ma).</li>
            <li>Ici, 2 choses seulement : <b>① faire signer</b> un papier à chaque salarié, puis <b>② déposer les fiches</b> de l’entreprise sur cndp.ma.</li>
            <li>Un papier signé se garde <b>5 ans</b> avec le dossier du personnel.</li>
          </ul>
          <p className="mt-2 text-xs text-muted-foreground" dir="rtl" lang="ar">باختصار: أخبروا أجراءكم، واجعلوهم يوقّعون، ثم صرّحوا لدى اللجنة الوطنية. تُحفظ الأوراق الموقّعةة خمس سنوات.</p>
        </CardContent>
      </Card>

      {/* Bloc 1 — À déposer sur cndp.ma (entreprise, rien à signer) */}
      <Card className="mb-4">
        <CardContent className="pt-5">
          <p className="flex items-center gap-2 font-semibold">
            <ShieldCheck size={16} className="text-sage" /> ① À déposer sur cndp.ma — fiches de l’entreprise (rien à signer ici)
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Ces fiches se recopient dans le formulaire du site cndp.ma. Les papiers à faire signer
            sont dans le bloc ② ci-dessous.
          </p>
          <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-md border border-border/60 bg-muted/20 p-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={cloudAbroad}
              onChange={(e) => setCloudAbroad(e.target.checked)}
            />
            <span>
              Mes données sont hébergées hors du Maroc (logiciel ou serveur à l’étranger).
              <span className="block text-xs text-muted-foreground">Cocher seulement dans ce cas : cela ajoute la fiche « transfert hors Maroc » (F118). Sinon, ignorez-la.</span>
            </span>
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void exportCndpPdf(firm, packs, sites)}>
              <FileDown size={16} /> Dossier entité PDF
            </Button>
            <Button variant="outline" onClick={() => exportCndpWorkbook(firm, packs, sites)}>
              <FileDown size={16} /> Dossier entité Excel
            </Button>
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {(cloudAbroad ? packs : packs.filter((p) => p.key !== "transfert")).map((p) => (
              <div key={p.key} className="rounded-md border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold">{p.titleFr}</p>
                    <p className="text-xs text-muted-foreground" dir="rtl" lang="ar">{p.titleAr}</p>
                  </div>
                  <Badge tone={FORM_TONE[p.form]}>{p.form}</Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{PACK_ACTION[p.key]}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setFiche(p)}>Voir ce qu’il faut saisir</Button>
                  <Button size="sm" variant="outline" onClick={() => void copyFiche(p)}>
                    {copied ? <CheckCircle2 size={14} /> : <Copy size={14} />} Copier pour cndp.ma
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Bloc 2 — Consentements pré-remplis par salarié */}
      <Card className="mb-4">
        <CardContent className="pt-5">
          <p className="flex items-center gap-2 font-semibold">
            <Users size={16} className="text-primary" /> ② À faire signer — un papier par salarié (déjà rempli)
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Par défaut, <b>tout le site</b> est pris. Cochez des noms pour restreindre la liste, puis
            imprimez : <b>1 salarié</b> (aperçu ou PDF), <b>tout le lot en 1 PDF</b>, ou <b>1 PDF par salarié (ZIP)</b>.
          </p>
          <div className="mt-3 flex flex-wrap gap-3 items-end">
            <Field label="Formulaire">
              <Select value={kind} onChange={(e) => setKind(e.target.value as CndpConsentKind)} className="w-full sm:w-64">
                {(Object.keys(KIND_META) as CndpConsentKind[]).map((k) => (
                  <option key={k} value={k}>{KIND_META[k].fr} — {KIND_META[k].ar}</option>
                ))}
              </Select>
            </Field>
            <Field label="Site de travail">
              <Select value={site} onChange={(e) => { setSite(e.target.value); setEmpId(""); setSelected([]); }} className="w-full sm:w-56">
                <option value="all">Tous les sites{ sites.length ? ` (${sites.length})` : ""}</option>
                {sites.map((x) => <option key={x} value={x}>{x}</option>)}
              </Select>
            </Field>
            <Field label="Salarié (aperçu / PDF individuel)">
              <Select value={empId} onChange={(e) => setEmpId(e.target.value)} className="w-full sm:w-64">
                <option value="">Choisir un salarié…</option>
                {siteEmployees.map((e) => (
                  <option key={e.id} value={e.id}>{e.first_name} {e.last_name}{e.matricule ? ` · ${e.matricule}` : ""}</option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="sage" disabled={!employee} onClick={() => employee && previewCndpConsentHtml(firm, site === "all" ? (employee.site ?? "") : site, kind, employee)}>
              <Printer size={16} /> Aperçu FR/AR
            </Button>
            <Button variant="outline" disabled={!employee} onClick={() => employee && void exportCndpConsentPdf(firm, site === "all" ? (employee.site ?? "") : site, kind, employee)}>
              <UserRound size={16} /> PDF individuel
            </Button>
            <Button variant="outline" onClick={runGroup} disabled={busy !== null || lotJobs.length === 0}>
              <FileDown size={16} /> {busy === "pdf" ? "Génération…" : `PDF groupe (${lotJobs.length})`}
            </Button>
            <Button variant="outline" onClick={runZip} disabled={busy !== null || lotJobs.length === 0}>
              <DownloadCloud size={16} /> {busy === "zip" ? "Compression…" : `ZIP (${lotJobs.length} PDF + sommaire)`}
            </Button>
          </div>

          <div className="mt-4 max-h-72 overflow-y-auto rounded-md border scrollbar-thin">
            <Table>
              <thead className="sticky top-0 bg-card">
                <tr>
                  <Th><input type="checkbox" checked={siteEmployees.length > 0 && selected.length === siteEmployees.length} onChange={(e) => toggleAll(e.target.checked)} aria-label="Tout sélectionner" /></Th>
                  <Th>Salarié</Th><Th>Matricule</Th><Th>Site</Th><Th>À compléter à la main</Th>
                </tr>
              </thead>
              <tbody>
                {siteEmployees.map((e) => {
                  const miss = consentMissing(e);
                  return (
                    <tr key={e.id} className="align-top hover:bg-muted/40">
                      <Td><input type="checkbox" checked={selected.includes(e.id)} onChange={(ev) => toggle(e.id, ev.target.checked)} aria-label={`${e.first_name} ${e.last_name}`} /></Td>
                      <Td className="font-medium">{e.first_name} {e.last_name}</Td>
                      <Td className="text-muted-foreground">{e.matricule ?? "—"}</Td>
                      <Td className="text-muted-foreground">{e.site ?? "—"}</Td>
                      <Td className="text-xs">{miss.length ? <span className="text-warning">{miss.join(" ; ")}</span> : <span className="text-muted-foreground">complet</span>}</Td>
                    </tr>
                  );
                })}
                {siteEmployees.length === 0 && (
                  <tr><Td className="py-6 text-center text-muted-foreground">Aucun salarié sur ce périmètre.</Td></tr>
                )}
              </tbody>
            </Table>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Lot : {lotJobs.length} papier(s) à signer{skipped > 0 ? ` · ${skipped} ligne(s) sans nom ignorée(s)` : ""} ·
            ce qui manque reste en pointillés, à écrire à la main (rien n’est inventé).
          </p>
        </CardContent>
      </Card>

      {/* Bloc 3 — Rappels avant dépôt */}
      <Card className="border-warning/40">
        <CardContent className="pt-5 text-sm">
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle size={16} className="text-warning" /> ③ Avant tout dépôt sur cndp.ma
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-6 text-muted-foreground">
            <li>Une entité = une déclaration : ce dossier ne couvre que « {firm.name} ». Recommencez-le pour chaque autre entité.</li>
            <li>Empreinte digitale, reconnaissance faciale, photo d’identité gardée dans un fichier, serveur à l’étranger : demandez d’abord l’avis d’un juriste.</li>
            <li>Panneaux vidéo posés avant la mise en service, écrasement à trente (30) jours paramétré et prouvable, responsable du visionnage nommément désigné.</li>
            <li>Consentements de pointage signés par site, conservés cinq (5) ans avec le dossier du personnel.</li>
            <li>Textes de référence : loi n° 09-08 consolidée et délibérations en vigueur sur cndp.ma (les numéros d’articles et les normes évoluent).</li>
          </ul>
        </CardContent>
      </Card>

      {fiche && (
        <div className="fixed inset-0 z-50 flex justify-center overflow-y-auto bg-foreground/40 p-4" onClick={() => setFiche(null)}>
          <div className="my-8 h-fit w-full max-w-3xl rounded-lg bg-card p-4 shadow-2xl sm:p-6" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-start justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-display">
                  <ShieldCheck size={18} className="text-sage" /> {fiche.form} — {fiche.titleFr}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">À recopier dans le formulaire {fiche.form} du site cndp.ma · {firm.name} · {siteLabel}</p>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setFiche(null)}><X size={16} /></Button>
            </div>
            <div className="max-h-[55vh] overflow-y-auto rounded-md border scrollbar-thin">
              <Table>
                <thead className="sticky top-0 bg-card">
                  <tr><Th>Rubrique</Th><Th>Valeur à saisir sur cndp.ma</Th></tr>
                </thead>
                <tbody>
                  {fiche.fiche.map((l, i) => {
                    const j = l.indexOf(":");
                    return (
                      <tr key={i} className="align-top">
                        <Td className="font-medium text-xs">{j > 0 ? l.slice(0, j).trim() : "Note"}</Td>
                        <Td className="text-xs">{j > 0 ? l.slice(j + 1).trim() : l}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
            <div className="mt-3 rounded-md bg-muted/30 p-3 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Checklist avant dépôt</p>
              <ul className="mt-1 list-disc pl-5">
                {fiche.checklistFr.map((c, i) => <li key={i}>{c}</li>)}
              </ul>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setFiche(null)}>Fermer</Button>
              <Button variant="sage" onClick={() => void copyFiche(fiche)}>
                <Copy size={15} /> Copier pour cndp.ma
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
