/**
 * Import d'un pointage (Google Sheets) — analyse profonde, pré-remplissage auto, preuve traçable.
 *
 * Accepte : PDF exporté de Sheets (couche texte lue en natif : colonnes TOT / Montant /
 * Avances / Reste ancrées sur l'en-tête, période lue sur « DATE QUINZAINE »), Excel
 * XLSX/XLS (1re feuille), CSV / TXT (séparateur , ; ou tabulation). Étapes :
 *  1) dépôt fichier → 2) analyse profonde (entité, période exacte → année/mois/
 *  quinzaine via `deriveImportPeriode`, sections, Montant − Avance = Reste contrôlé,
 *  non-salarial exclu, verdict jours par section via `classerLigne`) →
 *  3) aperçu + totaux recomputés (confrontés au TOTAL GENERAL lu) →
 *  4) confirmation (salariés créés si absents + versements + archive preuve
 *  `emargement_signee`) OU pré-remplissage ligne à ligne du formulaire
 *  « Saisir un versement » (aucun champ rempli sans verdict explicite).
 *
 * Discipline : zéro invention (TOT et Montant font foi, période recopiée de la
 * fiche), anti-doublon (versement déjà présent = ignoré et compté), étanchéité
 * non-déclarés (sans CNSS uniquement).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { Upload, X } from "@/components/icons";
import { actions, currentFirm, employeesOfFirm, uid, useStore } from "@/data/store";
import { useCanWrite } from "@/lib/auth";
import { getParams } from "@/lib/params";
import { buildPayment, deriveImportPeriode } from "@/lib/non-declares";
import { sha256Hex } from "@/lib/attachments";
import { putBinary } from "@/lib/blob-store";
import { mad } from "@/lib/format";
import { Badge, Button, Table, Td, Th } from "@/components/ui/kit";
import {
  normalizePointageRows, samePersonLoose, tauxJournalierImplicite, totalsOfRows, type PointageRow,
} from "@/lib/pointage-kenitra";
import { classerLigne } from "@/lib/jours-anomalies";
import {
  detectTrueEntity, findPaidElsewhere, resolveRowFirm, type EntityDetection,
  type RowFirmResolution,
} from "@/lib/entity-detect";

/** Nom court d'entité pour la colonne de répartition (CHAKIR / MIYA / Pépinière…). */
function shortFirmName(name: string): string {
  const up = name.toUpperCase();
  if (up.includes("CHAKIR")) return "CHAKIR";
  if (up.includes("MIYA")) return "MIYA";
  if (up.includes("PINI") || up.includes("PEP")) return "Pépinière";
  if (up.includes("AHMED")) return "Ahmed";
  return name.split(" ")[0] ?? name;
}

/** Libellé du motif d'affectation d'une ligne à son entité. */
function reasonLabel(r: RowFirmResolution): string {
  switch (r.reason) {
    case "note-fiche": return `note fiche : « ${r.source} »`;
    case "salarie-existant": return `salarié connu : ${r.source}`;
    case "repli-entite": return "nouveau : entité par défaut";
    case "ambiguite-homonyme": return "homonyme multi-entités : à trancher";
  }
}

/** Une ligne analysée, reportée telle quelle dans « Saisir un versement ». */
export interface PrefillVersement {
  firmId: string;
  /** Salarié existant (sans CNSS) apparié par nom, sinon `null` (à créer). */
  employeeId: string | null;
  employeeName: string;
  jours: number;
  brut: number;
  avance: number;
  section: string;
  cat: string;
  periode: string;
  year: number;
  month: number;
  quinzaine: "Q1" | "Q2";
}

function splitLine(line: string): string[] {
  if (line.includes("\t")) return line.split("\t");
  const semi = line.split(";").length;
  const comma = line.split(",").length;
  // CSV FR : séparateur ; (les décimales utilisent la virgule).
  if (semi >= comma) return line.split(";");
  return line.split(",");
}

export default function PointageImportDialog(
  { onClose, onPrefill }: { onClose: () => void; onPrefill?: (v: PrefillVersement) => void },
) {
  const s = useStore();
  const firm = currentFirm(s);
  const canEdit = useCanWrite();
  const fileRef = useRef<HTMLInputElement>(null);

  const [fileName, setFileName] = useState("");
  const [fileBytes, setFileBytes] = useState<ArrayBuffer | null>(null);
  const [fileMime, setFileMime] = useState("");
  // Vide par défaut : la période EXACTE doit être recopiée depuis la fiche source
  // (ex. « du 04/10/2026 au 17/10/2026 ») — aucun pré-remplissage, aucune invention.
  const [periode, setPeriode] = useState("");
  // Entité d'import : la fiche peut concerner une autre société que celle affichée
  // (ex. pointage Kénitra titré CHAKIR importé depuis MIYA) — choix explicite.
  const [targetFirmId, setTargetFirmId] = useState(firm.id);
  const [rows, setRows] = useState<PointageRow[]>([]);
  const [anomalies, setAnomalies] = useState<{ name: string; kind: string; detail: string }[]>([]);
  const [totauxFiche, setTotauxFiche] = useState<{ brut: number; avances: number; net: number } | null>(null);
  const [pdfNotes, setPdfNotes] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{
    perFirm: { id: string; name: string; added: number; reused: number; skipped: number; doublons: number; completes: number; rejetes: number; net: number }[];
    ambiguous: string[];
    rejetees: string[];
  } | null>(null);
  // Vraie entité DÉTECTÉE depuis le document (cartouche > mots-clés > lieu) :
  // l'import ne cible que cette entité — jamais la société affichée par défaut.
  const [detection, setDetection] = useState<EntityDetection | null>(null);

  /** Détecte la vraie entité et la présélectionne (modifiable à la main). */
  function runDetection(name: string, heads: string[]) {
    const d = detectTrueEntity({
      fileName: name,
      headerLines: heads,
      firms: s.firms.map((f) => ({ id: f.id, name: f.name, city: (f as { city?: string }).city })),
    });
    setDetection(d);
    if (d.firmId) setTargetFirmId(d.firmId);
  }

  const targetFirm = s.firms.find((f) => f.id === targetFirmId) ?? firm;
  // Année/mois/quinzaine DÉDUITS de la période exacte (référentiel des quinzaines
  // réelles, repli civil) — jamais la date du jour : importer la fiche 04–17/10/2026
  // rattache en 10/2026 Q1, même des mois plus tard.
  const derived = deriveImportPeriode(periode.trim() || undefined);
  useEffect(() => {
    if (!s.firms.some((f) => f.id === targetFirmId)) setTargetFirmId(firm.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firm.id]);

  const tot = totalsOfRows(rows);
  // Verdicts par section (H 125 / F 80, gotion H 135 / F 125) : un taux dans
  // [50,300] mais hors grille (bonus/HS fondus) est un FAUX-POSITIF à vérifier,
  // pas une anomalie bloquante — chaque ligne porte son explication.
  const verdicts = rows.map((r) =>
    classerLigne({ src: "import", name: r.name, cat: r.cat, section: r.section, jours: r.jours, montant: r.montantDu }),
  );
  const aVerifier = verdicts.filter((v) => v.verdict === "faux-positif");
  const enAnomalie = verdicts.filter((v) => v.verdict === "anomalie" || v.verdict === "anomalie-documentee");

  // Répartition LIGNE PAR LIGNE vers l'entité d'appartenance (fiches
  // multi-entités 18-31/10/2026 : OUVRIERS D/N.D + par miya production/gotion
  // dans UNE seule fiche). Priorité : note de la fiche visant le salarié, puis
  // salarie déjà connu (son entité fait foi, jamais déplacé), sinon entité par
  // défaut (création). Homonymie multi-entités = signalée, repli + arbitrage.
  const rowPlans: RowFirmResolution[] = useMemo(() => {
    const refs = s.firms.map((f) => ({ id: f.id, name: f.name, city: (f as { city?: string }).city }));
    return rows.map((row) => resolveRowFirm({
      rowName: row.name, notes: pdfNotes, employees: s.employees,
      firms: refs, fallbackFirmId: targetFirmId,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, pdfNotes, s.employees, s.firms, targetFirmId]);
  const planByFirm = useMemo(() => {
    const m = new Map<string, number>();
    rowPlans.forEach((p) => m.set(p.firmId, (m.get(p.firmId) ?? 0) + 1));
    return [...m.entries()].map(([id, count]) => ({
      id, count, name: s.firms.find((f) => f.id === id)?.name ?? id,
    }));
  }, [rowPlans, s.firms]);
  const ambiguousPlans = useMemo(
    () => rowPlans.filter((p) => p.reason === "ambiguite-homonyme"),
    [rowPlans],
  );

  async function onPick(file: File | undefined) {
    if (!file) return;
    setError("");
    setDone(null);
    setDetection(null);
    setTargetFirmId(firm.id);
    setFileName(file.name);
    setFileMime(file.type);
    setTotauxFiche(null);
    setPdfNotes([]);
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      setFileBytes(buf.slice(0));
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".pdf")) {
        // PDF exporté de Sheets : couche texte lue en natif (jamais d'OCR sur un
        // PDF textuel), colonnes ancrées sur l'en-tête, période lue sur la fiche.
        // Le PDF d'origine est TOUJOURS archivé comme preuve, parsé ou non.
        // L'entité est DÉTECTÉE depuis le titre/cartouche (jamais la société affichée).
        try {
          const { extractPdfPages, mapPdfPagesToPointage } = await import("@/lib/pointage-pdf");
          const pages = await extractPdfPages(buf);
          const res = await mapPdfPagesToPointage(pages);
          setRows(res.rows);
          setAnomalies(res.anomalies as never);
          setTotauxFiche(res.totauxFiche ?? null);
          setPdfNotes(res.notes);
          if (res.periodeDetectee) setPeriode(res.periodeDetectee);
          runDetection(file.name, [
            ...(pages[0]?.rows.slice(0, 10).map((r) => r.text) ?? []),
            ...res.notes,
          ]);
          if (!res.rows.length) {
            setError("Aucune ligne ouvrier reconnue dans ce PDF. Vérifiez qu'il s'agit bien d'une fiche de pointage exportée de Google Sheets (colonnes Nom, code, TOT, Montant, Avances, Reste).");
          } else if (!res.periodeDetectee) {
            setError("Lignes lues, mais sans mention « DATE QUINZAINE » : recopiez la période EXACTE depuis la fiche avant de confirmer.");
          }
        } catch {
          setRows([]);
          setError("PDF illisible dans ce navigateur (couche texte absente ou corrompue). Exportez depuis Google Sheets en CSV ou XLSX, ou saisissez à la main — le PDF reste archivé comme preuve après confirmation.");
        } finally {
          setBusy(false);
        }
        return;
      }
      let aoa: string[][] = [];
      let sheetName = "";
      if (/\.xlsx?$/.test(lower)) {
        const wb = XLSX.read(buf, { type: "array" });
        sheetName = wb.SheetNames[0] ?? "";
        const ws = wb.Sheets[sheetName];
        aoa = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false }) as string[][];
      } else {
        const text = new TextDecoder("utf-8").decode(buf);
        aoa = text.split(/\r?\n/).filter((l) => l.trim()).map(splitLine);
      }
      runDetection(file.name, [sheetName, ...aoa.slice(0, 6).map((r) => r.join(" "))]);
      const { rows: parsed, anomalies: anoms } = normalizePointageRows(aoa as string[][]);
      setRows(parsed);
      setAnomalies(anoms as never);
      if (!parsed.length) setError("Aucune ligne ouvrier reconnue. Vérifiez l'export (colonnes Nom, code, TOT, Montant, Avances, Reste).");
    } catch {
      setError("Fichier illisible. Exportez depuis Google Sheets en CSV (séparateur point-virgule) ou XLSX.");
    } finally {
      setBusy(false);
    }
  }

  /** Retrouve (sans créer) le salarié apparié à un nom, dans UNE entité donnée. */
  function findEmployeeInFirm(name: string, firmId: string): { id: string } | null {
    const normKey = (n: string) => n.trim().replace(/\s+/g, " ").toLowerCase();
    const exact = s.employees.find(
      (e) => e.firm_id === firmId && normKey(`${e.first_name} ${e.last_name}`) === normKey(name),
    );
    const loose = exact ?? s.employees.find(
      (e) => e.firm_id === firmId && samePersonLoose(`${e.first_name} ${e.last_name}`, name),
    );
    return loose ? { id: loose.id } : null;
  }

  /** Reporte UNE ligne analysée dans « Saisir un versement » (entité résolue + année/mois/quinzaine déduits). */
  function prefillRow(row: PointageRow, idx: number) {
    if (!onPrefill || !derived) return;
    const fid = rowPlans[idx]?.firmId ?? targetFirm.id;
    const hit = findEmployeeInFirm(row.name, fid);
    onPrefill({
      firmId: fid,
      employeeId: hit?.id ?? null,
      employeeName: row.name,
      jours: row.jours, brut: row.montantDu, avance: row.avance,
      section: row.section, cat: row.cat,
      periode: periode.trim(), year: derived.year, month: derived.month, quinzaine: derived.quinzaine,
    });
    onClose();
  }

  async function confirm() {
    if (!canEdit || !rows.length) return;
    // Garde-fou anti-hallucination : pas de période exacte recopiée depuis la fiche
    // source → pas d'import (un versement sans période exacte fausserait la fiche).
    if (!periode.trim()) {
      setError("Saisissez la période EXACTE telle qu'elle figure sur la fiche (ex. du 04/10/2026 au 17/10/2026) — elle sera portée telle quelle sur chaque versement.");
      return;
    }
    if (!derived) {
      setError("Période illisible (attendu « du JJ/MM/AAAA au JJ/MM/AAAA ») : recopie-la exactement depuis la fiche — aucun rattachement ne sera deviné.");
      return;
    }
    setBusy(true);
    try {
      const p = getParams(derived.year);
      const normKey = (n: string) => n.trim().replace(/\s+/g, " ").toLowerCase();
      const firmsById = new Map(s.firms.map((f) => [f.id, f]));
      const byKeyAll = new Map(
        s.employees.map((e) => [`${e.firm_id}::${normKey(`${e.first_name} ${e.last_name}`)}`, e]),
      );
      // Anti-doublon : un versement identique déjà présent (entité + salarié +
      // jours + brut + avance + période exacte) est ignoré et compté, jamais
      // dupliqué — réimporter la même fiche est donc sans effet.
      const per = periode.trim();
      const existingKeys = new Set(
        (s.nonDeclarePayments ?? []).map(
          (x) => `${x.firm_id}|${x.employee_id}|${x.jours}|${x.brut_verse}|${x.avance_deduite ?? 0}|${(x.periode ?? "").trim()}`,
        ),
      );
      type FirmStats = { added: number; reused: number; skipped: number; doublons: number; completes: number; rejetes: number; net: number };
      const statsOf = new Map<string, FirmStats>();
      const stats = (fid: string): FirmStats => {
        let st = statsOf.get(fid);
        if (!st) { st = { added: 0, reused: 0, skipped: 0, doublons: 0, completes: 0, rejetes: 0, net: 0 }; statsOf.set(fid, st); }
        return st;
      };
      const touched = new Set<string>();
      const ambiguites: string[] = [];
      const doublonNames: string[] = [];
      const rejetees: string[] = [];
      const stamp = new Date().toISOString().slice(0, 10);
      const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
      const firmNameOf = (id: string): string => s.firms.find((f) => f.id === id)?.name ?? id;
      rows.forEach((row, i) => {
        // Entité d'appartenance de CETTE ligne (note fiche > salarié connu >
        // repli) : chaque versement part dans la bonne entité, jamais tout
        // dans la société affichée.
        const plan = rowPlans[i];
        const fid = plan?.firmId ?? targetFirm.id;
        const dest = firmsById.get(fid) ?? targetFirm;
        const st = stats(dest.id);
        if (plan?.reason === "ambiguite-homonyme") {
          const cands = plan.candidats.map((c) => shortFirmName(firmNameOf(c))).join(" / ");
          if (ambiguites.length < 8) ambiguites.push(`${row.name} (homonyme ${cands} → repli ${shortFirmName(dest.name)}, à trancher)`);
        }
        // Réalité inter-entités (un humain = un seul versement par période exacte) :
        // déjà payé AILLEURS aux mêmes montants → ignoré ici, jamais re-payé.
        const ailleurs = findPaidElsewhere({
          name: row.name, periode: per, brut: row.montantDu, avance: row.avance,
          excludeFirmId: dest.id,
          payments: s.nonDeclarePayments ?? [],
          employees: s.employees,
          firmNameOf,
        });
        if (ailleurs) {
          st.doublons += 1;
          if (doublonNames.length < 8) doublonNames.push(`${row.name} (déjà payé ${ailleurs.firmName})`);
          return;
        }
        const key = `${dest.id}::${normKey(row.name)}`;
        let emp = byKeyAll.get(key);
        if (!emp) {
          // Repli : espaces parasites de la couche texte PDF (« sou fi ane
          // kadiri » = « soufiane kadiri ») — la fiche EXISTANTE (nom canonique)
          // est réutilisée, jamais un doublon « sou fi ane ».
          const hit = s.employees.find(
            (e) => e.firm_id === dest.id && samePersonLoose(`${e.first_name} ${e.last_name}`, row.name),
          );
          if (hit) emp = hit as never;
        }
        if (!emp) {
          const tokens = row.name.trim().split(/\s+/);
          emp = {
            id: uid("emp"), firm_id: dest.id,
            // Nom de famille inconnu : laissé VIDE — un placeholder casserait
            // l'appariement au prochain passage (même règle que les imports).
            first_name: tokens[0] ?? row.name, last_name: tokens.slice(1).join(" "),
            matricule: `PTG-${stamp.replaceAll("-", "").slice(2)}-${String(i + 1).padStart(3, "0")}`,
            hire_date: derived.from, contract_type: "CDD", position: "Ouvrier", site: (dest as { city?: string }).city ?? "Kénitra",
            base_hourly_rate: p.smigHourly, monthly_hours: p.legalMonthlyHours,
            dependents: 0, is_active: true,
          } as never;
          actions.upsertEmployee(emp as never);
          byKeyAll.set(key, emp);
          st.added += 1;
        } else st.reused += 1;
        if (((emp as { cnss_number?: string }).cnss_number ?? "").trim()) { st.skipped += 1; return; } // déclaré → paie normale
        const payKey = `${dest.id}|${(emp as { id: string }).id}|${row.jours}|${row.montantDu}|${row.avance}|${per}`;
        if (existingKeys.has(payKey)) { st.skipped += 1; return; } // déjà présent
        // Garde-fou net IMPOSSIBLE (fiche 18-31/10 Aziz : avance 1 500 > brut 180
        // → net −1 320 exporté tel quel sur la fiche) : avance STRICTEMENT
        // supérieure au brut = décalage de colonne ou erreur de fiche — JAMAIS
        // importé, à trancher sur la fiche source (net 0 soldé reste légitime).
        if ((row.montantDu > 0 || row.avance > 0) && row.montantDu - row.avance < 0) {
          st.rejetes += 1;
          if (rejetees.length < 8) rejetees.push(`${row.name} (${row.jours} j, brut ${row.montantDu} − avance ${row.avance} = net négatif)`);
          return;
        }
        // Complétion des jours en attente (lots caisse Q2 CHAKIR : jours 0 + note,
        // jamais devinés) : même salarié, même rattachement, jours à 0 → on
        // COMPLÈTE le versement existant avec les jours réels du pointage,
        // sans toucher aux montants versés (le versement fait foi, pas le dû
        // pointé). Évite le doublon « 0 j + X j » et fait réapparaître les
        // vrais jours dans Mouvements puis dans la fiche d'émargement.
        const empId = (emp as { id: string }).id;
        if (row.jours > 0) {
          const candidats = (s.nonDeclarePayments ?? []).filter(
            (x) => x.firm_id === dest.id && x.employee_id === empId
              && x.year === derived.year && x.month === derived.month
              && (x.quinzaine ?? derived.quinzaine) === derived.quinzaine
              && (x.jours ?? 0) === 0 && ((x.periode ?? "").trim() === "" || (x.periode ?? "").trim() === per),
          );
          // Priorité au même montant versé (même réalité), sinon premier en attente.
          const memeMontant = candidats.find(
            (x) => Math.abs((x.brut_verse ?? 0) - row.montantDu) <= 0.02
              && Math.abs((x.avance_deduite ?? 0) - row.avance) <= 0.02,
          );
          const cible = memeMontant ?? candidats[0];
          if (cible) {
            const tauxCible = tauxJournalierImplicite(row.montantDu, row.jours);
            actions.upsertNonDeclarePayment({
              ...cible,
              jours: row.jours,
              section: row.section || cible.section,
              periode: (cible.periode ?? "").trim() ? cible.periode : per,
              note: `${cible.note ?? ""} | Jours complétés depuis pointage ${per} (${row.section} — Cat. ${row.cat} — ${row.jours} j, taux ≈ ${tauxCible ?? "—"} DH/j)`.trim(),
            });
            existingKeys.add(`${dest.id}|${empId}|${row.jours}|${cible.brut_verse}|${cible.avance_deduite ?? 0}|${((cible.periode ?? "").trim() ? cible.periode! : per).trim()}`);
            touched.add(dest.id);
            st.completes += 1;
            return;
          }
        }
        const taux = tauxJournalierImplicite(row.montantDu, row.jours);
        actions.upsertNonDeclarePayment(
          buildPayment({
            id: uid("ndp"), firm_id: dest.id, employee_id: (emp as { id: string }).id,
            year: derived.year, month: derived.month,
            jours: row.jours, brut_verse: row.montantDu, avance_deduite: row.avance,
            mode: "especes", section: row.section, periode: per || undefined,
            quinzaine: derived.quinzaine,
            note: `Import pointage ${fileName || "saisie"} — ${row.section} — ${per} — Cat. ${row.cat} — ${row.jours} j → ${row.montantDu} DH (taux ≈ ${taux ?? "—"} DH/j) — ${shortFirmName(dest.name)} (${plan?.reason ?? "repli-entite"})${plan?.reason === "note-fiche" && plan.source ? ` — ${plan.source}` : ""}`,
            created_at: new Date().toISOString(), created_by: "import-pointage-kenitra",
          }),
        );
        existingKeys.add(payKey);
        touched.add(dest.id);
        st.net = r2(st.net + row.montantDu - row.avance);
      });
      // Preuve traçable : le fichier source est archivé dans CHAQUE entité
      // alimentée (année/mois DÉDUITS de la fiche, pas date du jour).
      // Sans versement (tout ignoré), repli sur l'entité par défaut (preuve conservée).
      const proofFirms = touched.size ? [...touched] : [targetFirm.id];
      if (fileBytes && fileName) {
        for (const fid of proofFirms) {
          try {
            const id = actions.addPayrollAttachment({
              firm_id: fid, year: derived.year, month: derived.month,
              kind: "emargement_signee", label: `Pointage ${periode} — ${fileName}`,
              filename: fileName, mime: fileMime || "application/octet-stream", size: fileBytes.byteLength,
              sha256: await sha256Hex(fileBytes),
            });
            await putBinary(id, new Blob([fileBytes], { type: fileMime || "application/octet-stream" }), fileName);
          } catch {
            /* preuve non bloquante : versements déjà saisis */
          }
        }
      }
      setDone({
        perFirm: [...statsOf.entries()].map(([id, v]) => ({ id, name: firmNameOf(id), ...v })),
        ambiguous: ambiguites,
        rejetees: rejetees,
      });
      if (doublonNames.length > 0 || ambiguites.length > 0 || rejetees.length > 0) {
        setAnomalies((prev) => [
          ...prev,
          ...doublonNames.map((n) => ({
            name: n, kind: "doublon_inter_entites",
            detail: "Même humain, même période exacte, mêmes montants déjà payés ailleurs : ignoré ici (un travail ne se paie pas deux fois).",
          })),
          ...ambiguites.map((n) => ({
            name: n, kind: "ambiguite_entite",
            detail: "Homonyme dans plusieurs entités : versement rattaché à l'entité par défaut — tranchez dans Salariés si besoin.",
          })),
          ...rejetees.map((n) => ({
            name: n, kind: "net_negatif_bloque",
            detail: "Net négatif (avance > brut) : décalage de colonne ou erreur de fiche — JAMAIS importé. Vérifiez sur la fiche source puis saisissez à la main.",
          })),
        ]);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-lg bg-card p-4 shadow-2xl sm:p-6 scrollbar-thin" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 flex items-start justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-display"><Upload size={18} className="text-primary" /> Importer un pointage</h2>
          <Button variant="ghost" size="icon" onClick={onClose}><X size={18} /></Button>
        </div>
        <p className="mb-4 text-sm text-muted-foreground">
          Déposez la fiche <b>PDF</b> exportée de Google Sheets (lue directement : colonnes
          ancrées, période détectée) ou un export <b>Excel (XLSX/XLS) / CSV</b>. Analyse
          en profondeur (période exacte → année/mois/quinzaine, sections, Montant − Avance = Reste,
          non-salarial exclu, verdict jours par section, doublons inter-entités ignorés),
          <b>répartition ligne par ligne vers l&apos;entité d&apos;appartenance</b> (note fiche, puis
          salarié connu — jamais déplacé), aperçu par entité, puis
          remplissage des versements <b>dans chaque entité, ou</b> report
          ligne à ligne dans « Saisir un versement » + <b>conservation de la preuve</b>
          (fichier archivé dans chaque entité alimentée). Réimporter la même fiche ne duplique rien.
        </p>

        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">Fichier (PDF / Excel / CSV / TXT){busy ? " — lecture…" : ""}</label>
            <input ref={fileRef} type="file" accept=".pdf,.csv,.txt,.xlsx,.xls" disabled={!canEdit || busy}
              onChange={(e) => void onPick(e.target.files?.[0])}
              className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">Période exacte * (recopiez la fiche, ex. du 04/10/2026 au 17/10/2026)</label>
            <input value={periode} onChange={(e) => { setPeriode(e.target.value); setError(""); }} placeholder="du 04/10/2026 au 17/10/2026 — obligatoire, aucune valeur par défaut"
              className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">
              Entité par défaut (repli pour les nouveaux salariés — les connus suivent leur entité)
            </label>
            <select value={targetFirmId} onChange={(e) => setTargetFirmId(e.target.value)} disabled={!canEdit || busy}
              className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm">
              {s.firms.map((f) => (<option key={f.id} value={f.id}>{f.name}</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">Rattachement déduit (auto, jamais deviné)</label>
            <input value={derived ? `${derived.year}-${String(derived.month).padStart(2, "0")} · ${derived.quinzaine} (dès ${derived.from})` : "— saisissez la période exacte —"} disabled
              className="w-full rounded-md border border-border bg-muted/30 px-3 py-2 text-sm" />
          </div>
        </div>
        {error && <p className="mb-3 rounded-md border border-warning/40 bg-warning/5 p-2.5 text-xs">{error}</p>}
        {detection && rows.length > 0 && (
          detection.firmId ? (
            <div className="mb-3 rounded-md border border-border/60 bg-muted/20 p-2.5 text-xs">
              Vraie entité détectée : <b>{s.firms.find((f) => f.id === detection.firmId)?.name}</b> —{" "}
              confiance <b>{detection.confidence}</b> ({detection.signaux.length} signal(aux)).
              Elle sert de <b>repli pour les nouveaux salariés</b> ; les lignes des salariés
              déjà connus suivent <b>leur entité d&apos;appartenance</b> (détail par entité ci-dessous).
              Les lignes déjà payées ailleurs (même période, mêmes montants) seront ignorées comme doublons.
              <ul className="mt-1 space-y-0.5 text-muted-foreground">
                {detection.signaux.slice(0, 4).map((sig, i) => (<li key={i}>• [{sig.level}] {sig.label}</li>))}
                {detection.signaux.length > 4 && <li>… +{detection.signaux.length - 4} autre(s)</li>}
              </ul>
            </div>
          ) : (
            <p className="mb-3 rounded-md border border-warning/40 bg-warning/5 p-2.5 text-xs">
              Entité <b>non détectée</b> (aucun signal ou signaux contradictoires
              {detection.signaux.length > 0 && <> : {detection.signaux.slice(0, 2).map((sig) => sig.label).join(" · ")}</>}).
              Les lignes connues suivent leur entité ; les nouvelles iront vers <b>{targetFirm.name}</b> (sélecteur).
            </p>
          )
        )}

        {rows.length > 0 && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <Badge tone="sage">{tot.count} ouvriers</Badge>
              {planByFirm.map((g) => (
                <Badge key={g.id} tone="sage" title={`${g.count} ligne(s) vers ${g.name}`}>
                  {shortFirmName(g.name)} : {g.count}
                </Badge>
              ))}
              {ambiguousPlans.length > 0 && (
                <Badge tone="warning" title="Homonymes dans plusieurs entités : repli sur l'entité par défaut, à trancher.">
                  {ambiguousPlans.length} homonyme(s) à trancher
                </Badge>
              )}
              <span className="text-muted-foreground">Brut <b className="num">{mad(tot.brut)}</b></span>
              <span className="text-muted-foreground">Avances <b className="num">{mad(tot.avances)}</b></span>
              <span className="text-muted-foreground">Net <b className="num font-semibold text-primary">{mad(tot.net)}</b></span>
              {totauxFiche && (
                <span className="text-muted-foreground">Total fiche : <b className="num">{mad(totauxFiche.brut)} / {mad(totauxFiche.avances)} / {mad(totauxFiche.net)}</b></span>
              )}
              {anomalies.length > 0 && <Badge tone="warning">{anomalies.length} anomalie(s)</Badge>}
              {aVerifier.length > 0 && (
                <Badge tone="warning" title="Taux dans [50,300] mais hors grille de la section (bonus/HS fondus ou taux chantier) : faux positif probable, vérifiez sur la fiche sans bloquer.">
                  {aVerifier.length} à vérifier (bonus/HS ?)
                </Badge>
              )}
              {enAnomalie.length > 0 && (
                <Badge tone="warning" title="Jours ≤ 0 / > 31 ou taux hors [50,300] : souvent une case journalière prise pour le total. Vérifiez les Jours avant de confirmer.">
                  {enAnomalie.length} anomalie(s) jours — vérifiez
                </Badge>
              )}
            </div>
            {pdfNotes.length > 0 && (
              <ul className="mb-2 space-y-1 text-[11px] text-muted-foreground">
                {pdfNotes.map((n, i) => (
                  <li key={i}>• Note fiche : {n}</li>
                ))}
              </ul>
            )}
            <div className="max-h-72 overflow-y-auto rounded-md border scrollbar-thin">
              <Table>
                <thead><tr><Th>Nom</Th><Th>Section</Th><Th>Entité</Th><Th className="text-right">Jours</Th><Th className="text-right">Brut</Th><Th className="text-right">Avance</Th><Th className="text-right">Net</Th>{onPrefill && derived && <Th>Formulaire</Th>}</tr></thead>
                <tbody>
                  {rows.slice(0, 200).map((r, i) => {
                    const v = verdicts[i];
                    const warn = v.verdict !== "ok";
                    const plan = rowPlans[i];
                    const pfirm = plan ? s.firms.find((f) => f.id === plan.firmId) : undefined;
                    const pAmb = plan?.reason === "ambiguite-homonyme";
                    return (
                      <tr key={i}>
                        <Td className="font-medium">{r.name} <span className="text-xs text-muted-foreground">· {r.cat}</span></Td>
                        <Td className="text-xs text-muted-foreground">{r.section}</Td>
                        <Td className="text-xs" title={plan ? `${reasonLabel(plan)}` : undefined}>
                          {pfirm ? shortFirmName(pfirm.name) : "—"}
                          {plan && plan.reason !== "salarie-existant" && plan.reason !== "repli-entite" && (
                            <span className="text-muted-foreground"> {plan.reason === "note-fiche" ? "• note" : " ⚠"}</span>
                          )}
                          {pAmb && <span> ⚠</span>}
                        </Td>
                        <Td className="num text-right">
                          {r.jours}
                          {warn && (
                            <span title={`${v.explication} (taux ≈ ${v.taux ?? "—"} DH/j, attendu ${v.tauxAttendu ?? "—"} pour ${r.cat}/${r.section || "sans section"})`}> ⚠</span>
                          )}
                        </Td>
                        <Td className="num text-right">{mad(r.montantDu)}</Td>
                        <Td className="num text-right">{mad(r.avance)}</Td>
                        <Td className="num text-right font-semibold" title={(r.montantDu > 0 || r.avance > 0) && r.montantDu - r.avance < 0 ? "Net négatif (avance > brut) : ligne BLOQUÉE à la confirmation — vérifiez sur la fiche source." : undefined}>
                          {mad(r.net)}
                          {(r.montantDu > 0 || r.avance > 0) && r.montantDu - r.avance < 0 && (<span> ⚠</span>)}
                        </Td>
                        {onPrefill && derived && (
                          <Td><Button size="sm" variant="outline" disabled={!canEdit} title={v.verdict === "ok" ? "Reporter cette ligne analysée dans « Saisir un versement »" : `${v.explication} — report possible après vérification sur la fiche.`} onClick={() => prefillRow(r, i)}>↗</Button></Td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
            {anomalies.length > 0 && (
              <ul className="mt-2 space-y-1 text-[11px] text-muted-foreground">
                {anomalies.slice(0, 8).map((a, i) => (
                  <li key={i}>• {a.name} — {a.detail}</li>
                ))}
                {anomalies.length > 8 && <li>… +{anomalies.length - 8} autre(s)</li>}
              </ul>
            )}
          </>
        )}

        {done ? (
          <div className="mt-4 rounded-md border border-border/60 bg-muted/20 p-3 text-sm">
            <p>
              Import terminé — répartition par entité :
            </p>
            <ul className="mt-1 space-y-0.5">
              {done.perFirm.map((g) => (
                <li key={g.id}>
                  • <b>{g.name}</b> : {g.added} créé(s), {g.reused} réutilisé(s)
                  {g.skipped > 0 && <>, {g.skipped} ignoré(s)</>}
                  {g.completes > 0 && <>, {g.completes} jour(s) complété(s)</>}
                  {g.rejetes > 0 && <>, {g.rejetes} rejeté(s) (net négatif)</>}
                  {g.doublons > 0 && <>, {g.doublons} doublon(s) ailleurs</>} — net {mad(g.net)}.
                </li>
              ))}
              {done.perFirm.length === 0 && <li>Aucun versement (tout était déjà présent).</li>}
            </ul>
            {done.ambiguous.length > 0 && (
              <p className="mt-1 text-xs text-muted-foreground">
                {done.ambiguous.length} homonyme(s) rattaché(s) au repli — tranchez dans Salariés si besoin : {done.ambiguous.slice(0, 3).join(" ; ")}
                {done.ambiguous.length > 3 && <>… (+{done.ambiguous.length - 3})</>}.
              </p>
            )}
            {done.rejetees.length > 0 && (
              <p className="mt-1 text-xs text-muted-foreground">
                {done.rejetees.length} ligne(s) rejetée(s) (net négatif, jamais importées) : {done.rejetees.slice(0, 3).join(" ; ")}
                {done.rejetees.length > 3 && <>… (+{done.rejetees.length - 3})</>}. Vérifiez sur la fiche source puis saisissez à la main.
              </p>
            )}
            <p className="mt-1">Preuve archivée dans « Preuves de paie » (chaque entité alimentée). Fermez et contrôlez dans Mouvements.</p>
          </div>
        ) : (
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>Annuler</Button>
            <Button onClick={() => void confirm()} disabled={!canEdit || !rows.length || busy}>
              <Upload size={16} /> {busy ? "Import..." : `Confirmer (${tot.count}) + archiver preuve`}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
