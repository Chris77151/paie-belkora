/**
 * Volet « Rapport consolidé groupe » — pilotage inter-sociétés, jamais déclaratif.
 *
 * - Bloc 1 (paie déclarée, mois entier) : une ligne par société, bulletins
 *   RÉELLEMENT figés ; société non validée = exclue à zéro, jamais extrapolée.
 * - Bloc 2 (versements non déclarés, mois ou quinzaine Q1/Q2) : suivi interne,
 *   SANS valeur CNSS/DAMANCOM/fiscale. Les deux blocs ne sont jamais additionnés.
 * - Périmètre sociétés restreint au rattachement du compte (un firm_admin rattaché
 *   à une société ne voit qu'elle) ; lecture seule : exports autorisés, aucune écriture ici.
 */
import { FileDown, FileSpreadsheet } from "@/components/icons";
import { useMemo, useState } from "react";

import { useStore } from "@/data/store";
import { useSession } from "@/lib/auth";
import { YearSelect } from "@/components/YearSelect";
import {
  Badge, Button, Card, CardContent, CardHeader, CardTitle,
  Kpi, PageHeader, Select, Table, Td, Th,
} from "@/components/ui/kit";
import { mad, periodLabel } from "@/lib/format";
import { quinzaineLabel } from "@/lib/non-declares";
import { useT } from "@/lib/i18n";
import {
  buildConsolidatedReport,
  type ConsolidatedFortnight,
} from "@/lib/consolidated-report";
import { exportConsolidatedPdf, exportConsolidatedXlsx } from "@/lib/consolidated-report-export";

const MONTHS = [
  "Janvier", "Février", "Mars", "Avril", "Mai", "Juin",
  "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre",
];

const FORTNIGHT_VALUES: ConsolidatedFortnight[] = ["mois", "Q1", "Q2"];

function fortnightOptionLabel(v: ConsolidatedFortnight, year: number, month: number): string {
  // Quinzaines RÉELLES du mois (référentiel, civil en repli) — jamais de 01–15 figé.
  if (v === "mois") return "Mois entier";
  return `Quinzaine ${v} — ${quinzaineLabel(year, month, v)}`;
}

export default function Consolide() {
  const s = useStore();
  const t = useT();
  const session = useSession();

  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [fortnight, setFortnight] = useState<ConsolidatedFortnight>("mois");

  // Périmètre : toutes les sociétés, sauf compte rattaché à une seule.
  const firms = useMemo(
    () => (session?.firm_id ? s.firms.filter((f) => f.id === session.firm_id) : s.firms),
    [s.firms, session?.firm_id],
  );
  const issuedOn = new Date().toISOString().slice(0, 10);
  const rep = useMemo(
    () => buildConsolidatedReport(s, firms, year, month, fortnight, issuedOn),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s, firms, year, month, fortnight],
  );
  const dt = rep.declared.total;
  const nt = rep.nonDeclares.total;

  return (
    <div>
      <PageHeader
        title={t("page.consolide.title")}
        subtitle={`${t("page.consolide.sub")} · ${periodLabel(year, month)} · ${rep.fortnightLabel}`}
      >
        <YearSelect value={year} onChange={setYear} />
        <Select value={month} onChange={(e) => setMonth(+e.target.value)} className="w-36">
          {MONTHS.map((m, i) => (
            <option key={m} value={i + 1}>{m}</option>
          ))}
        </Select>
        <Select
          value={fortnight}
          onChange={(e) => setFortnight(e.target.value as ConsolidatedFortnight)}
          className="w-52"
          title="Périmètre des versements non déclarés (la paie déclarée reste au mois entier : les bulletins sont mensuels)"
        >
          {FORTNIGHT_VALUES.map((v) => (
            <option key={v} value={v}>{fortnightOptionLabel(v, year, month)}</option>
          ))}
        </Select>
        <Button
          variant="sage"
          onClick={() => exportConsolidatedXlsx(rep)}
          title="Rapport consolidé Excel : NOTICE + synthèse déclarée + versements non déclarés"
        >
          <FileSpreadsheet size={16} /> Excel
        </Button>
        <Button
          variant="outline"
          onClick={() => void exportConsolidatedPdf(rep)}
          title="Rapport consolidé PDF : deux blocs étanches, couverture et mentions"
        >
          <FileDown size={16} /> PDF
        </Button>
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Brut déclaré groupe" value={mad(dt.brut)} sub={`${dt.firms} société(s) · ${dt.effectif} salarié(s)`} accent="sage" />
        <Kpi label="Net déclaré groupe" value={mad(dt.netAPayer)} sub="avant avances" />
        <Kpi label="Coût total employeur" value={mad(dt.coutEmployeur)} sub="brut + charges patronales" accent="gold" />
        <Kpi label="Net non déclaré" value={mad(nt.net)} sub={`${nt.versements} versement(s) · suivi interne`} />
      </div>

      <Card className="mt-4">
        <CardContent className="pt-5 text-sm">
          <strong>Couverture.</strong> {rep.coverageLine}
          {fortnight !== "mois" && (
            <> La paie déclarée reste au <strong>mois entier</strong> : les bulletins sont mensuels, les découper par quinzaine serait une invention.</>
          )}
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>
            1 — Paie déclarée (bulletins figés, mois entier) <Badge tone="sage">{dt.slips} bulletin(s)</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table wide>
            <thead>
              <tr>
                <Th>Société</Th><Th>Période</Th><Th>Effectif</Th><Th>Brut</Th>
                <Th>Exonérations</Th><Th>SBI</Th><Th>CNSS sal.</Th><Th>AMO sal.</Th>
                <Th>IR</Th><Th>Net à payer</Th><Th>Coût empl.</Th>
              </tr>
            </thead>
            <tbody>
              {rep.declared.rows.map((r) => (
                <tr key={r.firmId}>
                  <Td>{r.firmName}</Td>
                  <Td>{r.included ? (r.periodStatus ?? "") : `exclue — ${r.exclusionReason ?? ""}`}</Td>
                  <Td>{r.effectif}</Td><Td>{mad(r.brut)}</Td>
                  <Td>{mad(r.exonerations)}</Td><Td>{mad(r.sbi)}</Td>
                  <Td>{mad(r.cnssSalarie)}</Td><Td>{mad(r.amoSalarie)}</Td>
                  <Td>{mad(r.ir)}</Td><Td>{mad(r.netAPayer)}</Td>
                  <Td>{mad(r.coutEmployeur)}</Td>
                </tr>
              ))}
              <tr>
                <Td><strong>Total ({dt.firms} incluse(s))</strong></Td><Td />
                <Td><strong>{dt.effectif}</strong></Td><Td><strong>{mad(dt.brut)}</strong></Td>
                <Td><strong>{mad(dt.exonerations)}</strong></Td><Td><strong>{mad(dt.sbi)}</strong></Td>
                <Td><strong>{mad(dt.cnssSalarie)}</strong></Td><Td><strong>{mad(dt.amoSalarie)}</strong></Td>
                <Td><strong>{mad(dt.ir)}</strong></Td><Td><strong>{mad(dt.netAPayer)}</strong></Td>
                <Td><strong>{mad(dt.coutEmployeur)}</strong></Td>
              </tr>
            </tbody>
          </Table>
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>
            2 — Versements non déclarés ({rep.fortnightLabel}) <Badge tone="warning">interne, sans valeur CNSS/DAMANCOM/fiscale</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table wide>
            <thead>
              <tr>
                <Th>Société</Th><Th>Effectif payé</Th><Th>Versements</Th>
                <Th>Brut versé</Th><Th>Avances</Th><Th>Net versé</Th>
              </tr>
            </thead>
            <tbody>
              {rep.nonDeclares.rows.map((r) => (
                <tr key={r.firmId}>
                  <Td>{r.firmName}</Td><Td>{r.effectif}</Td><Td>{r.versements}</Td>
                  <Td>{mad(r.brut)}</Td><Td>{mad(r.avances)}</Td><Td>{mad(r.net)}</Td>
                </tr>
              ))}
              <tr>
                <Td><strong>Total interne</strong></Td><Td><strong>{nt.effectif}</strong></Td>
                <Td><strong>{nt.versements}</strong></Td><Td><strong>{mad(nt.brut)}</strong></Td>
                <Td><strong>{mad(nt.avances)}</strong></Td><Td><strong>{mad(nt.net)}</strong></Td>
              </tr>
            </tbody>
          </Table>
          {rep.periodesExactes && (
            <p className="mt-2 text-sm text-muted-foreground">
              Périodes exactes des fiches sources : {rep.periodesExactes}.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>
            3 — Sortis du mois ({rep.sorties.total.effectif} salarié(s)){" "}
            <Badge tone={rep.sorties.total.effectif > 0 ? "primary" : "muted"}>
              {rep.sorties.total.effectif > 0 ? "automatique : exit_date du mois" : "aucune sortie"}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {rep.sorties.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucune sortie sur le mois.</p>
          ) : (
            <Table wide>
              <thead>
                <tr>
                  <Th>Société</Th><Th>Salarié</Th><Th>Matricule</Th><Th>Sortie le</Th>
                  <Th>Motif</Th><Th>Statut</Th><Th>Perçu</Th>
                </tr>
              </thead>
              <tbody>
                {rep.sorties.rows.map((x, i) => (
                  <tr key={`${x.firmId}-${i}`}>
                    <Td>{x.firmName}</Td><Td>{x.salarie}</Td><Td>{x.matricule}</Td>
                    <Td>{x.dateSortie}</Td><Td>{x.motif}</Td>
                    <Td>
                      {x.declare
                        ? `Déclaré${x.cnss ? ` (CNSS ${x.cnss})` : ""} — STC à calculer`
                        : "Non déclaré — solde intégral"}
                    </Td>
                    <Td>{mad(x.percu)}</Td>
                  </tr>
                ))}
                <tr>
                  <Td><strong>Total ({rep.sorties.total.effectif} sorti(s))</strong></Td>
                  <Td /><Td /><Td /><Td /><Td />
                  <Td><strong>{mad(rep.sorties.total.percu)}</strong></Td>
                </tr>
              </tbody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
