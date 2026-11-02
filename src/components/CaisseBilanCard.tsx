/**
 * Bilan de caisse d'une entité × mois : d'où vient l'argent (mises à disposition
 * scannées + journal constaté), où il est allé (versé détaillé par salarié +
 * versés agrégés déclarés), ce qu'il reste (reliquat + écarts à justifier) —
 * puis sorties du personnel (STC si déclaré, action écrite sinon).
 *
 * AUCUNE invention : montants inconnus = [À COMPLÉTER] exclus des totaux,
 * versements agrégés jamais re-saisis par salarié (anti-double-compte).
 */
import { useMemo, useState } from "react";
import { AlertTriangle, Plus, Trash2, Wallet } from "@/components/icons";
import { actions, uid, useStore } from "@/data/store";
import { useCanWrite, useSession } from "@/lib/auth";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Field, Input, Select, Table, Td, Th } from "@/components/ui/kit";
import { mad } from "@/lib/format";
import type { CashMoveKind, CashMovement, Employee } from "@/data/types";
import { cashMovementsOf, bilanCaisse, ecartsOctobre2026, groupEcarts } from "@/lib/caisse-bilan";
import { ecartsDecharge0417 } from "@/lib/import-decharge-04-17-oct";
import { misesADispositionTotal, payrollAttachmentsOf } from "@/lib/payroll-attachments";
import { isNonDeclare, paymentsOfNonDeclares, totalsOf } from "@/lib/non-declares";
import { computeStc, DEPARTURE_REASONS, estimateAccruedLeave, type EmployeeCategory } from "@/lib/stc-engine";

const KIND_LABEL: Record<CashMoveKind, string> = {
  alimentation: "Alimentation",
  complement: "Complément",
  remboursement: "Remboursement",
  versement_agrege: "Versé agrégé (détail à importer)",
  transfert_wafacash: "Transfert Wafacash",
  frais_wafacash: "Frais Wafacash (charge)",
  transfert_cashplus: "Transfert Cash Plus",
  frais_cashplus: "Frais Cash Plus (charge)",
  reliquat: "Reliquat",
  autre: "Autre",
};

export function CaisseBilanCard({ firmId, year, month }: { firmId: string; year: number; month: number }) {
  const s = useStore();
  const session = useSession();
  const canEdit = useCanWrite();
  const firm = s.firms.find((f) => f.id === firmId);

  const mouvements = useMemo(() => cashMovementsOf(s.cashMovements, firmId, year, month), [s.cashMovements, firmId, year, month]);
  const misesScannees = useMemo(
    () => misesADispositionTotal(s.payrollAttachments?.filter((a) => a.kind === "mise_a_disposition"), firmId, year, month),
    [s.payrollAttachments, firmId, year, month],
  );
  const versements = useMemo(() => paymentsOfNonDeclares(s, firmId, year, month), [s, firmId, year, month]);
  const bilan = useMemo(
    () => bilanCaisse({ firmId, year, month, misesScannees, mouvements, versements }),
    [firmId, year, month, misesScannees, mouvements, versements],
  );
  const docEcarts = year === 2026 && month === 10 ? [...ecartsOctobre2026(), ...ecartsDecharge0417()] : [];

  // --- saisie d'un mouvement ---
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [sens, setSens] = useState<"in" | "out">("in");
  const [kind, setKind] = useState<CashMovement["kind"]>("alimentation");
  const [montant, setMontant] = useState("");
  const [acteur, setActeur] = useState("");
  const [mode, setMode] = useState<NonNullable<CashMovement["mode"]>>("especes");
  const [site, setSite] = useState("");
  const [note, setNote] = useState("");

  function onAdd() {
    if (!canEdit) return;
    const m = montant.trim() === "" ? null : Math.max(0, Number(montant.replace(",", ".")) || 0);
    actions.upsertCashMovement({
      id: uid("cm"), firm_id: firmId, year, month, date,
      sens, kind, montant: m,
      acteur: acteur.trim() || undefined, mode,
      site: site.trim() || undefined, note: note.trim() || undefined,
      created_at: new Date().toISOString(), created_by: session?.username,
    });
    setMontant(""); setActeur(""); setSite(""); setNote("");
  }

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>
          <span className="inline-flex items-center gap-2"><Wallet size={16} /> Bilan de caisse — {firm?.name} · {String(month).padStart(2, "0")}/{year}</span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-md border border-border/60 bg-muted/20 p-3">
            <div className="text-[11px] text-muted-foreground">Mis à disposition</div>
            <div className="num text-lg font-semibold">{mad(bilan.mises)}</div>
            <div className="text-[11px] text-muted-foreground">scanné {mad(bilan.misesScannees)} · constaté {mad(bilan.misesConstatees)}</div>
          </div>
          <div className="rounded-md border border-border/60 bg-muted/20 p-3">
            <div className="text-[11px] text-muted-foreground">Versé détaillé ({bilan.verseDetailleCount})</div>
            <div className="num text-lg font-semibold">{mad(bilan.verseDetaille)}</div>
            <div className="text-[11px] text-muted-foreground">par salarié, net</div>
          </div>
          <div className="rounded-md border border-border/60 bg-muted/20 p-3">
            <div className="text-[11px] text-muted-foreground">Versés agrégés ({bilan.verseAgregesCount})</div>
            <div className="num text-lg font-semibold">{mad(bilan.verseAgreges)}</div>
            <div className="text-[11px] text-muted-foreground">déclarés, détail à importer</div>
          </div>
          <div className="rounded-md border border-border/60 bg-muted/20 p-3">
            <div className="text-[11px] text-muted-foreground">Reliquat (mises − versé)</div>
            <div className="num text-lg font-semibold">{mad(bilan.reliquat)}</div>
            <div className="mt-1"><Badge tone={bilan.equilibre ? "success" : "warning"}>{bilan.equilibre ? "Équilibré" : "Écart à justifier"}</Badge></div>
          </div>
        </div>

        {!bilan.aMatiere && (
          <p className="mt-3 text-sm text-muted-foreground">Aucun mouvement ni versement sur cette période.</p>
        )}

        {docEcarts.length > 0 && (
          <div className="mt-4 space-y-3">
            <p className="text-sm font-semibold">Écarts et points de vigilance — dossier octobre 2026</p>
            {groupEcarts(docEcarts).map((g) => (
              <div key={g.key}>
                <p className="mb-1 text-xs font-semibold text-muted-foreground">
                  {g.label} <Badge tone={g.key === "a_traiter" ? "warning" : g.key === "en_attente" ? "primary" : "muted"}>{g.items.length}</Badge>
                </p>
                <div className="space-y-2">
                  {g.items.map((e, i) => (
                    <div key={i} className="flex flex-wrap items-start gap-2 rounded-md border border-border/60 bg-card px-3 py-2">
                      <AlertTriangle size={14} className={`mt-0.5 shrink-0 ${e.ton === "ok" ? "text-success" : e.ton === "info" ? "text-primary" : "text-warning"}`} />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">{e.label}</p>
                        <p className="text-xs text-muted-foreground">{e.detail}</p>
                        <p className="text-xs"><span className="font-semibold">À faire : </span>{e.action}</p>
                      </div>
                      {e.montant != null && <span className="num text-sm font-semibold">{mad(e.montant)}</span>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-4 max-h-72 overflow-y-auto rounded-md border scrollbar-thin">
          <Table>
            <thead className="sticky top-0 bg-card">
              <tr><Th>Date</Th><Th>Sens</Th><Th>Nature</Th><Th className="text-right">Montant</Th><Th>Acteur</Th><Th>Note</Th><Th /></tr>
            </thead>
            <tbody>
              {mouvements.map((m) => (
                <tr key={m.id} className="align-top hover:bg-muted/40">
                  <Td className="whitespace-nowrap num">{m.date}</Td>
                  <Td><Badge tone={m.sens === "in" ? "success" : "muted"}>{m.sens === "in" ? "Entrée" : "Sortie"}</Badge></Td>
                  <Td className="text-xs">{KIND_LABEL[m.kind]}</Td>
                  <Td className="num text-right font-semibold">{m.montant == null ? <span className="text-warning">[À COMPLÉTER]</span> : mad(m.montant)}</Td>
                  <Td className="text-xs">{m.acteur ?? "—"}{m.mode ? ` · ${m.mode}` : ""}{m.site ? ` · ${m.site}` : ""}</Td>
                  <Td className="text-xs text-muted-foreground">{m.note ?? "—"}</Td>
                  <Td>{canEdit && (<Button size="sm" variant="ghost" onClick={() => { if (confirm(`Retirer ce mouvement (${KIND_LABEL[m.kind]}${m.montant != null ? ` · ${mad(m.montant)}` : ""}) ?`)) actions.removeCashMovement(m.id); }} title="Retirer"><Trash2 size={14} /></Button>)}</Td>
                </tr>
              ))}
              {mouvements.length === 0 && (<tr><Td colSpan={7} className="py-6 text-center text-muted-foreground">Aucun mouvement saisi — le journal ci-dessous alimente ce tableau.</Td></tr>)}
            </tbody>
          </Table>
        </div>

        {canEdit && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="Sens">
              <Select value={sens} onChange={(e) => setSens(e.target.value as typeof sens)}>
                <option value="in">Entrée (fonds reçus)</option>
                <option value="out">Sortie (fonds versés)</option>
              </Select>
            </Field>
            <Field label="Nature">
              <Select value={kind} onChange={(e) => setKind(e.target.value as CashMovement["kind"])}>
                {(Object.keys(KIND_LABEL) as CashMovement["kind"][]).map((k) => (<option key={k} value={k}>{KIND_LABEL[k]}</option>))}
              </Select>
            </Field>
            <Field label="Montant (DH) — vide = à compléter"><Input type="number" min={0} value={montant} onChange={(e) => setMontant(e.target.value)} placeholder="Vide = [À COMPLÉTER]" /></Field>
            <Field label="Acteur"><Input value={acteur} onChange={(e) => setActeur(e.target.value)} placeholder="Khalifa, Youssef, Nihad…" /></Field>
            <Field label="Mode">
              <Select value={mode} onChange={(e) => setMode(e.target.value as NonNullable<CashMovement["mode"]>)}>
                <option value="especes">Espèces</option>
                <option value="virement">Virement</option>
                <option value="cheque">Chèque</option>
                <option value="wafacash">Wafacash</option>
                <option value="cashplus">Cash Plus</option>
              </Select>
            </Field>
            <Field label="Site"><Input value={site} onChange={(e) => setSite(e.target.value)} placeholder="Optionnel" /></Field>
            <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optionnel" /></Field>
          </div>
        )}
        {canEdit && (
          <div className="mt-3">
            <Button onClick={onAdd}><Plus size={16} /> Ajouter le mouvement</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Motif de sortie lisible (même nomenclature que le STC). */
function motifLabel(reason: Employee["exit_reason"] | undefined): string {
  const found = DEPARTURE_REASONS.find((r) => r.value === reason);
  return found ? found.label : (reason ?? "—");
}

/** Sorties du personnel : STC chiffré si le salarié est déclaré, action écrite sinon. */
export function SortiesStcCard({ firmId, year, month }: { firmId: string; year: number; month: number }) {
  const s = useStore();
  const prefix = `${year}-${String(month).padStart(2, "0")}`;
  const sortis = useMemo(
    () => s.employees.filter((e) => e.firm_id === firmId && (e.exit_date ?? "").startsWith(prefix)),
    [s.employees, firmId, prefix],
  );
  if (!sortis.length) return null;
  return (
    <Card className="mb-6">
      <CardHeader><CardTitle>Sorties du personnel — {String(month).padStart(2, "0")}/{year} ({sortis.length})</CardTitle></CardHeader>
      <CardContent>
        <div className="space-y-3">
          {sortis.map((e) => (
            <SortieRow key={e.id} emp={e} />
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function SortieRow({ emp }: { emp: Employee }) {
  const s = useStore();
  const declare = !isNonDeclare(emp);
  const [open, setOpen] = useState(false);
  const percu = useMemo(
    () => (s.nonDeclarePayments ?? []).filter((p) => p.employee_id === emp.id).reduce((t, p) => t + p.net_verse, 0),
    [s.nonDeclarePayments, emp.id],
  );
  return (
    <div className="rounded-md border border-border/60 bg-muted/20 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{emp.first_name} {emp.last_name}</span>
        <Badge tone="muted">sorti(e) le {emp.exit_date}</Badge>
        <Badge tone="warning">{motifLabel(emp.exit_reason)}</Badge>
        <Badge tone={declare ? "success" : "muted"}>{declare ? `Déclaré (CNSS ${emp.cnss_number})` : "Non déclaré"}</Badge>
        {!declare && percu > 0 && <span className="num text-sm">perçu : {mad(percu)}</span>}
        <Button size="sm" variant="outline" onClick={() => setOpen(!open)}>{open ? "Masquer" : declare ? "Calculer le STC" : "Voir l’action à faire"}</Button>
      </div>
      {open && (declare ? <StcDetail emp={emp} /> : <ActionNonDeclare emp={emp} percu={percu} />)}
    </div>
  );
}

/** STC vivant d'un salarié déclaré sorti : hypothèses affichées, rien n'est figé sans validation. */
function StcDetail({ emp }: { emp: Employee }) {
  const refGross = Math.round((emp.base_hourly_rate * emp.monthly_hours + Number.EPSILON) * 100) / 100;
  const [jours, setJours] = useState("26");
  const [conges, setConges] = useState("");
  const [categorie, setCategorie] = useState<EmployeeCategory>("non_cadre");
  const [preavis, setPreavis] = useState(false);

  const result = useMemo(() => {
    if (!emp.exit_date || !(refGross > 0)) return null;
    try {
      return computeStc({
        year: Number(emp.exit_date.slice(0, 4)),
        reason: emp.exit_reason ?? "licenciement",
        category: categorie,
        monthlyGrossRef: refGross,
        hireDate: emp.hire_date,
        endDate: emp.exit_date,
        daysWorkedLastMonth: Math.max(0, Number(jours) || 0),
        workingDaysLastMonth: 26,
        accruedLeaveDays: conges.trim() === "" ? null : Number(conges.replace(",", ".")),
        preavisDispensed: preavis,
        dependents: emp.dependents ?? 0,
      });
    } catch {
      return null;
    }
  }, [emp, refGross, jours, conges, categorie, preavis]);

  return (
    <div className="mt-3 rounded-md border border-border/60 bg-card p-3">
      <p className="text-xs text-muted-foreground">
        Base : brut mensuel de référence {mad(refGross)} (taux × heures du dossier) · catégorie « {categorie === "cadre" ? "cadre" : "non-cadre"} » (modifiable) ·
        congés : estimation automatique sauf saisie. Hypothèses à valider avant tout versement.
      </p>
      <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Jours travaillés (mois de sortie)"><Input type="number" min={0} max={31} value={jours} onChange={(e) => setJours(e.target.value)} /></Field>
        <Field label="Congés non pris (jours, vide = estimé)"><Input type="number" min={0} value={conges} onChange={(e) => setConges(e.target.value)} placeholder="Auto" /></Field>
        <Field label="Catégorie">
          <Select value={categorie} onChange={(e) => setCategorie(e.target.value as EmployeeCategory)}>
            <option value="non_cadre">Non-cadre</option>
            <option value="cadre">Cadre</option>
          </Select>
        </Field>
        <Field label="Préavis">
          <Select value={preavis ? "oui" : "non"} onChange={(e) => setPreavis(e.target.value === "oui")}>
            <option value="non">Travaillé (pas d'indemnité)</option>
            <option value="oui">Dispensé (indemnité due)</option>
          </Select>
        </Field>
      </div>
      {result ? (
        <div className="mt-2">
          <Table>
            <thead><tr><Th>Poste</Th><Th>Base légale</Th><Th className="text-right">Brut</Th></tr></thead>
            <tbody>
              {result.lines.map((l) => (
                <tr key={l.key}><Td>{l.label}<div className="text-[11px] text-muted-foreground">{l.detail}</div></Td><Td className="text-xs">{l.article}</Td><Td className="num text-right">{mad(l.gross)}</Td></tr>
              ))}
            </tbody>
          </Table>
          <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <span>Brut : <strong className="num">{mad(result.grossTotal)}</strong></span>
            <span>Exonéré : <strong className="num">{mad(result.exonereTotal)}</strong></span>
            <span>CNSS sal. : <strong className="num">{mad(result.cnssSalarie)}</strong></span>
            <span>AMO sal. : <strong className="num">{mad(result.amoSalarie)}</strong></span>
            <span>IR : <strong className="num">{mad(result.ir)}</strong></span>
            <span className="text-base">NET à verser : <strong className="num">{mad(result.netAPayer)}</strong></span>
          </div>
          {result.notes.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
              {result.notes.map((n, i) => <li key={i}>{n}</li>)}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            Estimation indicative — faire valider par l’expert-comptable (IR/écritures) et, pour un licenciement,
            par le conseil juridique. Le reçu se génère au volet Documents (solde de tout compte).
          </p>
        </div>
      ) : (
        <p className="mt-2 text-sm text-destructive">Données insuffisantes pour calculer (brut de référence ou dates manquants).</p>
      )}
    </div>
  );
}

/** Conduite à tenir pour un salarié NON déclaré qui quitte l'entreprise. */
function ActionNonDeclare({ emp, percu }: { emp: Employee; percu: number }) {
  return (
    <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
      <li>Solde déjà remis en espèces le {emp.exit_date ?? "—"} ({percu > 0 ? mad(percu) : "montant à vérifier"}) — <strong>aucun STC social/fiscal</strong> : pas de CNSS, AMO ni IR sur un non-déclaré.</li>
      <li>Ne pas reclasser en paie normale sans immatriculation CNSS préalable (volet Salariés → N° CNSS).</li>
      <li>Remettre une attestation de fin de mission (dates + solde versé) et conserver la preuve de paiement (fiche d’émargement signée).</li>
      <li>En cas de litige ou de requalification : transmettre au conseil juridique avant tout nouveau versement.</li>
    </ul>
  );
}
