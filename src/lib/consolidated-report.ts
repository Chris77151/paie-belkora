/**
 * Rapport consolidé de paie du GROUPE (toutes sociétés) — moteur PUR, testé.
 *
 * Deux blocs ÉTANCHES, jamais additionnés entre eux (les additionner mélangerait
 * une paie déclarée opposable avec un suivi interne — c'est l'ambiguïté à ne
 * jamais produire) :
 *  - PAIE DÉCLARÉE (mensuelle) : bulletins RÉELLEMENT figés (`result != null`
 *    sur une période validée/déclarée/payée — même convention que le livre de
 *    paie et l'état IR 9421). Une société sans période validée figure quand même,
 *    marquée « exclue », à zéro — jamais extrapolée, jamais masquée.
 *  - VERSEMENTS NON DÉCLARÉS (mois ou quinzaine Q1/Q2 réelles) : réutilise
 *    `paymentsOfNonDeclares` + `totalsOf` + `versementDansQuinzaine`
 *    (référentiel `QUINZAINES_REELLES`) — aucune logique dupliquée.
 *  - SORTIS DU MOIS (toutes sociétés) : `buildSorties` par société — identité,
 *    entité, date, motif, statut et perçu, sans ambiguïté ; sortie automatique
 *    dès que `exit_date` + `exit_reason` sont posés (jamais devinés).
 *
 * La paie déclarée est MENSUELLE par construction (les bulletins sont mensuels) :
 * en périmètre « Q1 »/« Q2 », elle reste affichée au mois entier avec la mention
 * explicite — la découper serait une invention. Seul le bloc non déclaré se
 * filtre par quinzaine (les versements portent un rattachement Q1/Q2 ou une
 * période exacte). PURE : lit l'état, n'écrit rien, horloge en paramètre.
 */
import type { AppState, Firm, PeriodStatus } from "@/data/types";
import { round2 } from "./payroll-engine";
import {
  exactPeriodeLabel,
  paymentsOfNonDeclares,
  quinzaineLabel,
  totalsOf,
  versementDansQuinzaine,
} from "./non-declares";
import { buildSorties, type ReportSortie } from "./non-declares-report";

export const CONSOLIDATED_VERSION = "CONSOLIDE-v2026.01";

/** Périmètre du rapport : mois entier ou quinzaine réelle Q1/Q2 du mois (référentiel, civil en repli). */
export type ConsolidatedFortnight = "mois" | "Q1" | "Q2";

const INCLUDED_STATUSES: PeriodStatus[] = ["validated", "declared", "paid"];

const STATUS_RANK: Record<PeriodStatus, number> = {
  draft: 0,
  validated: 1,
  declared: 2,
  paid: 3,
};

/** Une ligne « paie déclarée » = une société sur le mois (incluse ou exclue). */
export interface ConsolidatedDeclaredRow {
  firmId: string;
  firmName: string;
  regime: string;
  /** Statut de la période du mois (`null` = aucune période). */
  periodStatus: PeriodStatus | null;
  /** Bulletins figés pris en compte. */
  slips: number;
  /** Salariés distincts payés (bulletins figés). */
  effectif: number;
  brut: number;
  /** Part exonérée = brut − SBI (dérivé du bulletin figé, comme l'état IR). */
  exonerations: number;
  sbi: number;
  cnssSalarie: number;
  amoSalarie: number;
  ir: number;
  netAPayer: number;
  /** Avances retenues sur les bulletins (net réellement décaissé = net − avances). */
  avances: number;
  netFinal: number;
  cnssPatronal: number;
  amoPatronal: number;
  af: number;
  tfp: number;
  coutEmployeur: number;
  /** `false` = société exclue du total (période absente ou non validée). */
  included: boolean;
  /** Motif d'exclusion en clair (`null` si incluse). */
  exclusionReason: string | null;
}

export interface ConsolidatedDeclaredTotals {
  firms: number;
  slips: number;
  effectif: number;
  brut: number;
  exonerations: number;
  sbi: number;
  cnssSalarie: number;
  amoSalarie: number;
  ir: number;
  netAPayer: number;
  avances: number;
  netFinal: number;
  cnssPatronal: number;
  amoPatronal: number;
  af: number;
  tfp: number;
  coutEmployeur: number;
}

/** Une ligne « non déclaré » = une société sur le périmètre (mois ou quinzaine). */
export interface ConsolidatedNonDeclareRow {
  firmId: string;
  firmName: string;
  /** Salariés distincts payés DANS le périmètre (pas l'effectif ND total du mois). */
  effectif: number;
  versements: number;
  brut: number;
  avances: number;
  net: number;
}

export interface ConsolidatedNonDeclareTotals {
  firms: number;
  effectif: number;
  versements: number;
  brut: number;
  avances: number;
  net: number;
}

/** Une sortie du mois, rattachée à son entité (précision = anti-ambiguïté). */
export interface ConsolidatedSortie extends ReportSortie {
  firmId: string;
  firmName: string;
}

export interface ConsolidatedSortiesTotals {
  /** Sociétés ayant au moins un sorti sur le mois. */
  firms: number;
  effectif: number;
  percu: number;
}

export interface ConsolidatedReport {
  version: string;
  /** Date d'établissement (ISO « AAAA-MM-JJ », passée en paramètre — jamais l'horloge). */
  issuedOn: string;
  year: number;
  month: number;
  fortnight: ConsolidatedFortnight;
  /** Libellé du périmètre non déclaré (« Mois entier » ou « du 01/… au 15/… »). */
  fortnightLabel: string;
  /** Périodes exactes des fiches sources du périmètre (reprises telles quelles). */
  periodesExactes: string;
  declared: {
    rows: ConsolidatedDeclaredRow[];
    total: ConsolidatedDeclaredTotals;
  };
  nonDeclares: {
    rows: ConsolidatedNonDeclareRow[];
    total: ConsolidatedNonDeclareTotals;
  };
  /** Sortis du mois, toutes sociétés (licenciés, démissionnés, fins de mission). */
  sorties: {
    rows: ConsolidatedSortie[];
    total: ConsolidatedSortiesTotals;
  };
  /** Ligne de couverture honnête : qui est dedans, qui est dehors et pourquoi. */
  coverageLine: string;
}

const zeroDeclaredTotals = (): ConsolidatedDeclaredTotals => ({
  firms: 0, slips: 0, effectif: 0, brut: 0, exonerations: 0, sbi: 0,
  cnssSalarie: 0, amoSalarie: 0, ir: 0, netAPayer: 0, avances: 0, netFinal: 0,
  cnssPatronal: 0, amoPatronal: 0, af: 0, tfp: 0, coutEmployeur: 0,
});

/**
 * Construit le rapport consolidé du groupe pour (année, mois, périmètre).
 * `firms` = sociétés du périmètre (déjà filtrées selon l'habilitation).
 */
export function buildConsolidatedReport(
  s: AppState,
  firms: Firm[],
  year: number,
  month: number,
  fortnight: ConsolidatedFortnight,
  issuedOn: string,
): ConsolidatedReport {
  const ordered = [...firms].sort((a, b) =>
    a.name.localeCompare(b.name, "fr"),
  );

  /* ---------------- paie déclarée (mois entier, bulletins figés) ---------------- */
  const declaredRows: ConsolidatedDeclaredRow[] = ordered.map((f) => {
    const periods = (s.periods ?? []).filter(
      (p) => p.firm_id === f.id && p.year === year && p.month === month,
    );
    const status: PeriodStatus | null = periods.length
      ? periods.reduce((a, b) => (STATUS_RANK[b.status] > STATUS_RANK[a.status] ? b : a)).status
      : null;
    const included = status != null && INCLUDED_STATUSES.includes(status);
    const periodIds = new Set(periods.map((p) => p.id));
    const slips = included
      ? (s.payslips ?? []).filter((sl) => periodIds.has(sl.period_id) && sl.result != null)
      : [];

    const base = {
      firmId: f.id,
      firmName: f.name,
      regime: f.regime,
      periodStatus: status,
      slips: slips.length,
      included,
      exclusionReason: null as string | null,
    };
    if (!included) {
      return {
        ...base,
        effectif: 0, brut: 0, exonerations: 0, sbi: 0, cnssSalarie: 0, amoSalarie: 0,
        ir: 0, netAPayer: 0, avances: 0, netFinal: 0, cnssPatronal: 0, amoPatronal: 0,
        af: 0, tfp: 0, coutEmployeur: 0,
        exclusionReason:
          status == null
            ? "aucune période sur le mois — exclue, jamais extrapolée"
            : "période en brouillon (non validée) — exclue, jamais extrapolée",
      };
    }

    const who = new Set<string>();
    let brut = 0, exo = 0, sbi = 0, cnssS = 0, amoS = 0, ir = 0, net = 0, av = 0;
    let cnssP = 0, amoP = 0, af = 0, tfp = 0, cout = 0;
    for (const sl of slips) {
      const r = sl.result!; // figé à la validation — jamais recalculé ici
      who.add(sl.employee_id);
      brut += r.salaireBrut;
      exo += Math.max(0, r.salaireBrut - r.sbi);
      sbi += r.sbi;
      cnssS += r.cnssSalarie;
      amoS += r.amoSalarie;
      ir += r.ir;
      net += r.netAPayer;
      av += Math.max(0, sl.input.advances ?? 0);
      cnssP += r.cnssPatronal;
      amoP += r.amoPatronal;
      af += r.af;
      tfp += r.tfp;
      cout += r.coutTotalEmployeur;
    }
    const r2 = round2;
    return {
      ...base,
      effectif: who.size,
      brut: r2(brut), exonerations: r2(exo), sbi: r2(sbi),
      cnssSalarie: r2(cnssS), amoSalarie: r2(amoS), ir: r2(ir),
      netAPayer: r2(net), avances: r2(av),
      netFinal: r2(net - av),
      cnssPatronal: r2(cnssP), amoPatronal: r2(amoP), af: r2(af), tfp: r2(tfp),
      coutEmployeur: r2(cout),
    };
  });

  const dt = zeroDeclaredTotals();
  for (const r of declaredRows) {
    if (!r.included) continue;
    dt.firms += 1;
    dt.slips += r.slips;
    dt.effectif += r.effectif;
    dt.brut = round2(dt.brut + r.brut);
    dt.exonerations = round2(dt.exonerations + r.exonerations);
    dt.sbi = round2(dt.sbi + r.sbi);
    dt.cnssSalarie = round2(dt.cnssSalarie + r.cnssSalarie);
    dt.amoSalarie = round2(dt.amoSalarie + r.amoSalarie);
    dt.ir = round2(dt.ir + r.ir);
    dt.netAPayer = round2(dt.netAPayer + r.netAPayer);
    dt.avances = round2(dt.avances + r.avances);
    dt.netFinal = round2(dt.netFinal + r.netFinal);
    dt.cnssPatronal = round2(dt.cnssPatronal + r.cnssPatronal);
    dt.amoPatronal = round2(dt.amoPatronal + r.amoPatronal);
    dt.af = round2(dt.af + r.af);
    dt.tfp = round2(dt.tfp + r.tfp);
    dt.coutEmployeur = round2(dt.coutEmployeur + r.coutEmployeur);
  }

  /* ---------------- versements non déclarés (mois ou quinzaine) ---------------- */
  const ndRows: ConsolidatedNonDeclareRow[] = ordered.map((f) => {
    let pays = paymentsOfNonDeclares(s, f.id, year, month);
    if (fortnight !== "mois") {
      pays = pays.filter((p) => versementDansQuinzaine(p, year, month, fortnight));
    }
    const t = totalsOf(pays);
    return {
      firmId: f.id,
      firmName: f.name,
      effectif: new Set(pays.map((p) => p.employee_id)).size,
      versements: t.count,
      brut: t.brut,
      avances: t.avances,
      net: t.net,
    };
  });
  const nt: ConsolidatedNonDeclareTotals = {
    firms: ndRows.filter((r) => r.versements > 0).length,
    effectif: ndRows.reduce((a, r) => a + r.effectif, 0),
    versements: ndRows.reduce((a, r) => a + r.versements, 0),
    brut: round2(ndRows.reduce((a, r) => a + r.brut, 0)),
    avances: round2(ndRows.reduce((a, r) => a + r.avances, 0)),
    net: round2(ndRows.reduce((a, r) => a + r.net, 0)),
  };
  const scopedPayments = ordered.flatMap((f) => {
    let pays = paymentsOfNonDeclares(s, f.id, year, month);
    if (fortnight !== "mois") pays = pays.filter((p) => versementDansQuinzaine(p, year, month, fortnight));
    return pays;
  });

  const mm = String(month).padStart(2, "0");
  const fortnightLabel = fortnight === "mois" ? `Mois entier — ${mm}/${year}` : quinzaineLabel(year, month, fortnight);
  const excluded = declaredRows.filter((r) => !r.included);

  /* ---------------- sortis du mois, toutes sociétés ---------------- */
  const sortieRows: ConsolidatedSortie[] = ordered.flatMap((f) =>
    buildSorties(s, f.id, year, month).map((x) => ({ ...x, firmId: f.id, firmName: f.name })),
  );
  const st: ConsolidatedSortiesTotals = {
    firms: new Set(sortieRows.map((r) => r.firmId)).size,
    effectif: sortieRows.length,
    percu: round2(sortieRows.reduce((a, r) => a + r.percu, 0)),
  };

  const coverageLine =
    `Paie déclarée (mois entier, bulletins figés) : ${dt.firms} société(s) incluse(s)` +
    (excluded.length ? ` — exclue(s) : ${excluded.map((r) => `${r.firmName} (${r.exclusionReason})`).join(" ; ")}` : " — aucune exclue") +
    `. Versements non déclarés (${fortnightLabel}) : suivi interne, SANS valeur CNSS / DAMANCOM / fiscale.` +
    ` Sortis du mois : ${st.effectif} salarié(s) dans ${st.firms} société(s).`;

  return {
    version: CONSOLIDATED_VERSION,
    issuedOn,
    year,
    month,
    fortnight,
    fortnightLabel,
    periodesExactes: exactPeriodeLabel(scopedPayments),
    declared: { rows: declaredRows, total: dt },
    nonDeclares: { rows: ndRows, total: nt },
    sorties: { rows: sortieRows, total: st },
    coverageLine,
  };
}

/** Nom de fichier normalisé (ASCII) : Consolide_Groupe_AAAA-MM[_Q1].<ext> */
export function consolidatedFileName(year: number, month: number, fortnight: ConsolidatedFortnight, ext: string): string {
  const q = fortnight === "mois" ? "" : `_${fortnight}`;
  return `Consolide_Groupe_${year}-${String(month).padStart(2, "0")}${q}.${ext}`;
}
