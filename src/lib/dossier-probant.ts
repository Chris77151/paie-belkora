/**
 * Dossier probant — annexes en pièces jointes PDF d'origine (skill
 * `annexes-preuves-pdf-joint`).
 *
 * Constat : un tableau « Réf / Période / Fichier tel quel / SHA tronqué »
 * n'est pas une preuve — on ne peut ni ouvrir ni vérifier l'original.
 * `jsPDF@2.5.2` ne sait pas embarquer des EmbeddedFiles : la livraison
 * probante est donc un ZIP : rapport PDF + `annexes/*.pdf` byte-identiques
 * + `ANNEXE-INDEX.xlsx` + `LISEZ-MOI.txt`.
 *
 * - L'original fait foi, jamais sa recopie (pas de recompression).
 * - Chaque pièce est vérifiée (nom exact, taille, SHA-256 complet) avant
 *   empaquetage ; un écart bloque la pièce avec motif, jamais silencieusement.
 * - Une pièce manquante (binaire absent de ce poste) est marquée MANQUANT,
 *   jamais remplacée par un fichier vide.
 */
import JSZip from "jszip";
import * as XLSX from "xlsx";
import type { Firm, PayrollAttachment } from "@/data/types";
import { sha256Hex } from "./attachments";
import { buildMonthlyReportPdf, buildMonthlyWorkbook, type MonthlyReport } from "./non-declares-report";
import { getBinary } from "./blob-store";
import type { PreuveAnnexe } from "./report-preuves";

export interface DossierPreuveManquante {
  ref: string;
  fichier: string;
  reason: string;
}

export interface DossierFichierPret {
  preuve: PreuveAnnexe;
  /** Nom dans le ZIP : `01-REF__fichier.pdf` (ordre du registre). */
  nomZip: string;
  bytes: ArrayBuffer;
  shaReel: string;
  tailleReelle: number;
}

/** Normalise un fragment de nom de fichier ZIP (contenu intact). */
export function sanitizeZipPart(s: string): string {
  return (s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 80) || "preuve";
}

/** Nom d'annexe dans le ZIP : ordre + ref + nom d'origine (traçable les deux sens). */
export function annexZipName(index: number, preuve: PreuveAnnexe): string {
  const base = (preuve.fichier.split("/").pop() || preuve.fichier).replace(
    /\s*\(archive locale[^)]*\)\s*/,
    "",
  );
  const safeRef = sanitizeZipPart(preuve.ref).slice(0, 40) || "preuve";
  const safeBase = sanitizeZipPart(base).slice(0, 60) || "fichier.pdf";
  const nom = safeBase.toLowerCase().endsWith(".pdf") ? safeBase : `${safeBase}.pdf`;
  return `${String(index + 1).padStart(2, "0")}-${safeRef}__${nom}`;
}

/** Ligne d'index : le hash est COMPLET (64 hex), jamais tronqué. */
export function preuveIndexRow(p: PreuveAnnexe, nomZip: string): Record<string, string | number> {
  return {
    Reference: p.ref,
    PeriodeExacte: p.periodeExacte || "—",
    FichierOriginal: p.fichier,
    FichierDansZip: `annexes/${nomZip}`,
    Detail: p.label,
    EmpreinteSHA256: p.sha256,
    TailleOctets: p.taille,
    Origine: p.origine,
  };
}

export const ANNEXE_INDEX_HEADERS = [
  "Reference",
  "PeriodeExacte",
  "FichierOriginal",
  "FichierDansZip",
  "Detail",
  "EmpreinteSHA256",
  "TailleOctets",
  "Origine",
] as const;

/** Retrouve l'id IndexedDB d'un scan d'archive depuis son libellé d'annexe. */
export function archiveIdForPreuve(
  list: PayrollAttachment[] | undefined,
  preuve: PreuveAnnexe,
): string | null {
  if (preuve.origine !== "archive") return null;
  const hit = (list ?? []).find(
    (a) => `${a.filename} (archive locale — voir Preuves de paie)` === preuve.fichier,
  );
  return hit ? hit.id : null;
}

/**
 * Collecte les octets d'origine de chaque preuve + vérification SHA-256 /
 * taille. PUR côté décision (les lecteurs sont injectés pour les tests).
 * - `fetchPublic(path)` : `public/preuves/...` → ArrayBuffer.
 * - `readArchive(id)` : IndexedDB → ArrayBuffer (null si absent du poste).
 */
export async function collectAnnexeBytes(
  preuves: PreuveAnnexe[],
  opts: {
    attachments?: PayrollAttachment[];
    fetchPublic?: (path: string) => Promise<ArrayBuffer>;
    readArchive?: (id: string) => Promise<ArrayBuffer | null>;
  } = {},
): Promise<{ fichiers: DossierFichierPret[]; manquants: DossierPreuveManquante[] }> {
  const fetchPublic =
    opts.fetchPublic ??
    (async (path: string) => {
      const base = (import.meta.env.BASE_URL as string) || "/";
      const url = `${base}${path}`.replace(/\/+/g, "/");
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} sur ${url}`);
      return await res.arrayBuffer();
    });
  const readArchive =
    opts.readArchive ??
    (async (id: string) => {
      const found = await getBinary(id);
      if (!found) return null;
      return await found.blob.arrayBuffer();
    });

  const fichiers: DossierFichierPret[] = [];
  const manquants: DossierPreuveManquante[] = [];
  for (let i = 0; i < preuves.length; i += 1) {
    const p = preuves[i];
    const nomZip = annexZipName(i, p);
    try {
      let bytes: ArrayBuffer | null = null;
      if (p.origine === "référentiel") {
        bytes = await fetchPublic(p.fichier);
      } else {
        const id = archiveIdForPreuve(opts.attachments, p);
        if (!id) {
          manquants.push({ ref: p.ref, fichier: p.fichier, reason: "archive non rattachée sur ce poste" });
          continue;
        }
        bytes = await readArchive(id);
        if (!bytes) {
          manquants.push({ ref: p.ref, fichier: p.fichier, reason: "MANQUANT SUR CE POSTE (binaire IndexedDB absent — voir Preuves de paie du poste d'origine)" });
          continue;
        }
      }
      const shaReel = await sha256Hex(bytes.slice(0));
      const tailleReelle = bytes.byteLength;
      if (p.sha256 && shaReel.toLowerCase() !== p.sha256.toLowerCase()) {
        manquants.push({ ref: p.ref, fichier: p.fichier, reason: `NON CONFORME : SHA attendu ${p.sha256}, réel ${shaReel} — pièce écartée` });
        continue;
      }
      if (p.taille > 0 && tailleReelle !== p.taille) {
        manquants.push({ ref: p.ref, fichier: p.fichier, reason: `NON CONFORME : taille attendue ${p.taille} o, réelle ${tailleReelle} o — pièce écartée` });
        continue;
      }
      fichiers.push({ preuve: p, nomZip, bytes, shaReel, tailleReelle });
    } catch (e) {
      manquants.push({ ref: p.ref, fichier: p.fichier, reason: `illisible : ${(e as Error).message}` });
    }
  }
  return { fichiers, manquants };
}

/** Contenu LISEZ-MOI.txt du dossier probant (traçabilité + conservation). */
export function buildLisezMoi(args: {
  firmName: string;
  year: number;
  month: number;
  fichiers: DossierFichierPret[];
  manquants: DossierPreuveManquante[];
}): string {
  const mm = String(args.month).padStart(2, "0");
  const lignes = [
    `DOSSIER PROBANT — ${args.firmName} — ${mm}/${args.year}`,
    `Édité le ${new Date().toISOString().slice(0, 10)} — originaux byte-identiques, jamais recompressés.`,
    ``,
    `Contenu :`,
    `- RAPPORT.pdf : rapport mensuel (index des preuves en annexe, sans valeur probante seul).`,
    `- annexes/*.pdf : originaux joints, noms ${"01-REF__fichier.pdf"} dans l'ordre du registre.`,
    `- ANNEXE-INDEX.xlsx : Réf | Période exacte | Fichier original | Fichier dans ZIP | SHA-256 complet | Taille | Origine.`,
    ``,
    `Vérification : chaque annexe a été contrôlée (nom exact, taille, SHA-256 complet).`,
    args.manquants.length
      ? `ATTENTION — ${args.manquants.length} pièce(s) manquante(s) ou écartée(s) :`
      : `Aucune pièce manquante.`,
    ...args.manquants.map((m) => `- MANQUANT : ${m.ref} — ${m.fichier} — ${m.reason}`),
    ``,
    `Fichiers fournis avec l'application (dossier /preuves) + scans déposés dans Preuves de paie — à conserver avec ce rapport, 10 ans (art. 22 Code de commerce).`,
  ];
  return lignes.join("\n");
}

/** Nom de base du ZIP : DossierProbant_ENTite_AAAA-MM. */
export function dossierBaseName(firmName: string, year: number, month: number): string {
  const safe = firmName.replace(/[^A-Za-z0-9]+/g, "_").slice(0, 24) || "Societe";
  return `DossierProbant_${safe}_${year}-${String(month).padStart(2, "0")}`;
}

/**
 * Assemble le ZIP probant (rapports déjà produits + annexes vérifiées).
 * Les octets des rapports sont fournis par l'appelant (PDF/Excel déjà générés,
 * jamais régénérés ici).
 */
export async function buildDossierProbantZip(args: {
  zipBase: string;
  rapports: { nom: string; bytes: ArrayBuffer | Uint8Array }[];
  fichiers: DossierFichierPret[];
  manquants: DossierPreuveManquante[];
  indexRows: Record<string, string | number>[];
  lisezMoi: string;
}): Promise<{ blob: Blob; filename: string }> {
  const zip = new JSZip();
  for (const r of args.rapports) zip.file(r.nom, r.bytes);
  for (const f of args.fichiers) zip.file(`annexes/${f.nomZip}`, f.bytes);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(args.indexRows), "Index");
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet(args.manquants.map((m) => [m.ref, m.fichier, m.reason]), { header: ["Reference", "Fichier", "Motif"] } as never),
    "Manquants",
  );
  const indexBytes: ArrayBuffer = XLSX.write(wb, { type: "array", bookType: "xlsx" });
  zip.file("ANNEXE-INDEX.xlsx", indexBytes);
  zip.file("LISEZ-MOI.txt", args.lisezMoi);
  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
  return { blob, filename: `${args.zipBase}.zip` };
}

/**
 * Exporte le dossier probant mensuel : rapport PDF + Excel + annexes PDF
 * d'origine vérifiées. Le rapport seul ne vaut pas preuve : le ZIP joint
 * les originaux byte-identiques, jamais recompressés.
 */
export async function exportDossierProbantMensuel(
  rep: MonthlyReport,
  firm: Firm,
  attachments?: PayrollAttachment[],
): Promise<{ filename: string; piecesJointes: number; manquants: DossierPreuveManquante[] }> {
  const pdf = await buildMonthlyReportPdf(rep, firm);
  const pdfBytes = pdf.output("arraybuffer") as ArrayBuffer;
  const wb = buildMonthlyWorkbook(rep);
  const xlsxBytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  const { fichiers, manquants } = await collectAnnexeBytes(rep.preuves, { attachments });
  const zipBase = dossierBaseName(rep.firmName, rep.year, rep.month);
  const mm = String(rep.month).padStart(2, "0");
  const indexRows = fichiers.map((f) => preuveIndexRow(f.preuve, f.nomZip));
  const lisezMoi = buildLisezMoi({ firmName: rep.firmName, year: rep.year, month: rep.month, fichiers, manquants });
  const { blob, filename } = await buildDossierProbantZip({
    zipBase,
    rapports: [
      { nom: `RAPPORT_ND_${mm}-${rep.year}.pdf`, bytes: pdfBytes },
      { nom: `Rapport_ND_${mm}-${rep.year}.xlsx`, bytes: xlsxBytes },
    ],
    fichiers,
    manquants,
    indexRows,
    lisezMoi,
  });
  downloadBlob(blob, filename);
  return { filename, piecesJointes: fichiers.length, manquants };
}

/** Télécharge un blob navigateur (ancre temporaire, révocation différée). */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
