import {
  Paperclip,
  Trash2,
  FileDown,
  Eye,
  AlertTriangle,
} from "@/components/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Loader2,
} from "lucide-react";
import { actions, useStore } from "@/data/store";
import { useCanWrite } from "@/lib/auth";
import { Badge, Button, Field, Input, Select } from "@/components/ui/kit";
import {
  ACCEPT_ATTR,
  ATTACHMENT_KINDS,
  attachmentKindLabel,
  completeness,
  formatBytes,
  rejectReason,
  sha256Hex,
} from "@/lib/attachments";
import { deleteBinary, downloadBinary, getBinary, localBinaryIds, openBinary, putBinary } from "@/lib/blob-store";
import { dateFr } from "@/lib/format";
import type { Attachment, AttachmentKind, Employee } from "@/data/types";
import { jsPDF } from "jspdf";

/** Plafond d'embarquement du fichier DANS la fiche (base64) : couvre une CIN scannée (695 Ko). */
const EMBED_MAX_BYTES = 2_500_000;

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error ?? new Error("Lecture du fichier impossible."));
    r.readAsDataURL(file);
  });
}

/**
 * Pièces justificatives du dossier d'un salarié : dépôt, consultation, retrait, et complétude
 * du dossier au regard de la situation réelle du salarié (contrat, RIB, sortie…).
 *
 * Extraction SANS VERROU : le fichier déposé (PDF ou image ≤ 2,5 Mo) est embarqué DANS sa fiche
 * et suit donc la synchronisation entre postes — chaque poste peut l'extraire TEL QUEL via le
 * bouton Exporter, sans badge ni restriction. Au-delà, le binaire reste local / cloud Storage.
 */
export function AttachmentsPanel({ employee, asOf }: { employee: Employee; asOf: string }) {
  const s = useStore();
  const canEdit = useCanWrite();
  const fileRef = useRef<HTMLInputElement>(null);

  const [kind, setKind] = useState<AttachmentKind>("cin");
  const [label, setLabel] = useState("");
  const [issuedOn, setIssuedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [localIds, setLocalIds] = useState<Set<string>>(() => new Set());

  const items = useMemo(
    () => (s.attachments ?? []).filter((a) => a.employee_id === employee.id).sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at)),
    [s.attachments, employee.id],
  );

  useEffect(() => {
    let alive = true;
    void (async () => {
      const ids = await localBinaryIds();
      for (const a of items) {
        // Sens 1 — copie embarquée → cache local : l'aperçu (Œil) fonctionne partout.
        if (!ids.has(a.id) && a.dataUrl) {
          try {
            const res = await fetch(a.dataUrl);
            const blob = await res.blob();
            await putBinary(a.id, blob, a.filename);
            ids.add(a.id);
          } catch {
            /* cache optionnel : l'export utilisera directement la copie embarquée */
          }
          continue;
        }
        // Sens 2 — RATTRAPAGE DES ANCIENNES PIÈCES : binaire retrouvé (local ou cloud)
        // → copie embarquée dans la fiche, qui suit la synchro et rend l'extraction
        // TELLE QUELLE possible depuis n'importe quel poste, sans re-dépôt manuel.
        if (!a.dataUrl) {
          try {
            const found = await getBinary(a.id);
            if (found && found.blob.size <= EMBED_MAX_BYTES) {
              const dataUrl = await readAsDataUrl(found.blob);
              actions.setAttachmentDataUrl(a.id, dataUrl);
              ids.add(a.id);
            }
          } catch {
            /* pièce non récupérable ici : un autre poste la rattrapera */
          }
        }
      }
      if (alive) setLocalIds(new Set(ids));
    })();
    return () => {
      alive = false;
    };
  }, [items.length]);

  const status = useMemo(() => completeness(employee, items, asOf), [employee, items, asOf]);

  async function onPick(file: File | undefined) {
    if (!file) return;
    setError("");
    const reason = rejectReason(file.type, file.size);
    if (reason) {
      setError(reason);
      return;
    }
    setBusy(true);
    try {
      const bytes = await file.arrayBuffer();
      // Copie embarquée TEL QUEL dans la fiche (≤ 2,5 Mo) : extraction possible depuis tout poste.
      const dataUrl = file.size <= EMBED_MAX_BYTES ? await readAsDataUrl(file) : undefined;
      const id = actions.addAttachment({
        firm_id: employee.firm_id,
        employee_id: employee.id,
        kind,
        label: label.trim() || undefined,
        filename: file.name,
        mime: file.type,
        size: file.size,
        sha256: await sha256Hex(bytes),
        dataUrl,
        issued_on: issuedOn || undefined,
        expires_on: expiresOn || undefined,
      });
      // Le binaire prend pour clé l'id de sa fiche : la correspondance ne peut pas dériver.
      await putBinary(id, file, file.name);
      setLocalIds((prev) => new Set(prev).add(id));
      setLabel("");
      setIssuedOn("");
      setExpiresOn("");
    } catch {
      setError("Le fichier n'a pas pu être enregistré sur ce poste (navigation privée ou espace insuffisant).");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove(a: Attachment) {
    if (!confirm(`Retirer la pièce « ${attachmentKindLabel(a.kind)} — ${a.filename} » du dossier ?`)) return;
    await deleteBinary(a.id);
    actions.removeAttachment(a.id);
  }

  /** Télécharge la copie embarquée TELLE QUELLE (fonctionne depuis n'importe quel poste). */
  async function downloadEmbedded(a: Attachment): Promise<boolean> {
    if (!a.dataUrl) return false;
    try {
      const res = await fetch(a.dataUrl);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = a.filename || "document.pdf";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      // Met en cache pour l'aperçu (Œil).
      try {
        await putBinary(a.id, blob, a.filename);
        setLocalIds((prev) => new Set(prev).add(a.id));
      } catch {
        /* ignore */
      }
      return true;
    } catch {
      return false;
    }
  }

  /** Exporte la pièce TELLE QUELLE : binaire local, cloud, puis copie embarquée — sans verrou. */
  async function handleExport(a: Attachment) {
    setError("");
    if (await downloadBinary(a.id, a.filename)) {
      setLocalIds((prev) => new Set(prev).add(a.id));
      return;
    }
    if (await downloadEmbedded(a)) return;
    // Binaire absent de ce poste et du cloud : on exporte quand même un PDF (fiche probante).
    try {
      const doc = new jsPDF({ unit: "mm", format: "a4" });
      doc.setFont("times", "bold");
      doc.setFontSize(15);
      doc.text("FICHE DE PIECE JUSTIFICATIVE", 22, 22);
      doc.setDrawColor(44, 95, 45);
      doc.line(22, 25, 188, 25);
      doc.setFont("times", "normal");
      doc.setFontSize(11);
      const lines = [
        `Salarie : ${employee.first_name ?? ""} ${(employee.last_name ?? "").toUpperCase()} (matricule ${employee.matricule ?? "—"})`,
        `Nature : ${attachmentKindLabel(a.kind)}`,
        `Fichier d'origine : ${a.filename} · ${formatBytes(a.size)} · ${a.mime}`,
        a.label ? `Precision : ${a.label}` : "",
        a.issued_on ? `Date de la piece : ${a.issued_on}` : "",
        a.expires_on ? `Expire le : ${a.expires_on}` : "",
        `Deposee le : ${(a.uploaded_at ?? "").slice(0, 10)}${a.uploaded_by ? ` par ${a.uploaded_by}` : ""}`,
        `Empreinte SHA-256 : ${a.sha256}`,
      ].filter(Boolean) as string[];
      let y = 36;
      for (const ln of doc.splitTextToSize(lines.join("\n"), 166)) {
        if (y > 275) { doc.addPage(); y = 20; }
        doc.text(ln as string, 22, y);
        y += 7;
      }
      doc.setFontSize(9);
      doc.text("Binaire non joint (fichier > 2,5 Mo depose sans cloud).", 22, y + 4);
      doc.text("Redéposez le fichier ou configurez le bucket Supabase Storage « pieces ».", 22, y + 9);
      doc.save(`fiche-${a.kind}-${a.filename.replace(/\.[^.]+$/, "")}.pdf`);
    } catch {
      setError("Export impossible : binaire absent de ce poste. Ouvrez le dossier sur le poste de dépôt ou configurez Supabase Storage.");
    }
  }

  /** Exporte en chaîne toutes les pièces TELLES QUELLES (local, cloud, puis copie embarquée). */
  async function handleExportAll() {
    setError("");
    let exported = 0;
    let missing = 0;
    for (const a of items) {
      if (await downloadBinary(a.id, a.filename)) {
        exported += 1;
        setLocalIds((prev) => new Set(prev).add(a.id));
      } else if (await downloadEmbedded(a)) {
        exported += 1;
      } else missing += 1;
      await new Promise((r) => setTimeout(r, 250));
    }
    if (exported === 0) {
      setError(
        missing > 0
          ? "Aucun fichier récupérable (pièces > 2,5 Mo déposées sans cloud). Redéposez ou configurez le bucket « pieces »."
          : "Aucune pièce à exporter.",
      );
    }
  }

  return (
    <div className="mt-5 rounded-lg border border-border/60 bg-muted/20 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="inline-flex items-center gap-2 text-sm font-medium">
          <Paperclip size={15} className="text-primary" /> Pièces justificatives
        </h3>
        <div className="flex items-center gap-2">
          {items.length > 0 && (
            <Button variant="ghost" title="Exporter tous les PDF accessibles sur ce poste" onClick={() => void handleExportAll()}>
              <FileDown size={15} /> Exporter tout
            </Button>
          )}
          <Badge tone={status.missing.length === 0 ? "success" : status.pct >= 50 ? "warning" : "destructive"}>
            Dossier {status.pct} % · {status.present.length}/{status.expected.length}
          </Badge>
        </div>
      </div>

      {status.missing.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          <AlertTriangle size={12} className="mr-1 inline text-warning" />
          Attendu pour ce salarié : {status.missing.map(attachmentKindLabel).join(", ")}.
        </p>
      )}

      {/* Dépôt */}
      {canEdit && (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Nature de la pièce" hint={ATTACHMENT_KINDS.find((k) => k.key === kind)?.hint}>
            <Select value={kind} onChange={(e) => setKind(e.target.value as AttachmentKind)}>
              {ATTACHMENT_KINDS.map((k) => (
                <option key={k.key} value={k.key}>{k.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Précision (facultatif)">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="ex. recto-verso, avenant n° 2" />
          </Field>
          <Field label="Date de la pièce (facultatif)">
            <Input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
          </Field>
          <Field label="Expire le (facultatif)" hint="Aptitude médicale, titre de séjour, assurance.">
            <Input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
          </Field>
          <div className="sm:col-span-2">
            <input
              ref={fileRef}
              type="file"
              accept={ACCEPT_ATTR}
              className="hidden"
              onChange={(e) => void onPick(e.target.files?.[0])}
            />
            <Button variant="sage" className="w-full" disabled={busy} onClick={() => fileRef.current?.click()}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Paperclip size={15} />}
              Déposer un fichier (PDF ou image)
            </Button>
            {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
          </div>
        </div>
      )}

      {/* Liste */}
      <ul className="mt-4 space-y-2">
        {items.length === 0 && <li className="text-sm text-muted-foreground">Aucune pièce déposée pour ce salarié.</li>}
        {items.map((a) => {
          const here = localIds.has(a.id);
          const expired = !!a.expires_on && a.expires_on < asOf;
          const viewable = here || !!a.dataUrl;
          return (
            <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border/60 bg-card px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{attachmentKindLabel(a.kind)}</span>
                  {expired && <Badge tone="destructive">expirée le {dateFr(a.expires_on!)}</Badge>}
                </div>
                <p className="truncate text-xs text-muted-foreground" title={`Empreinte SHA-256 : ${a.sha256}`}>
                  {a.filename} · {formatBytes(a.size)}
                  {a.label ? ` · ${a.label}` : ""}
                  {a.issued_on ? ` · pièce du ${dateFr(a.issued_on)}` : ""}
                  {` · déposée le ${dateFr(a.uploaded_at.slice(0, 10))}`}
                  {a.uploaded_by ? ` par ${a.uploaded_by}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-1">
                {viewable && (
                  <Button variant="ghost" size="icon" title="Ouvrir" onClick={() => void (async () => {
                    const found = await getBinary(a.id);
                    if (found) void openBinary(a.id);
                    else void downloadEmbedded(a);
                  })()}><Eye size={15} /></Button>
                )}
                <Button variant="ghost" size="icon" title="Exporter le PDF tel quel, depuis n'importe quel poste" onClick={() => void handleExport(a)}><FileDown size={15} /></Button>
              </div>
              {canEdit && (
                <Button variant="ghost" size="icon" className="text-destructive" title="Retirer" onClick={() => void remove(a)}>
                  <Trash2 size={15} />
                </Button>
              )}
            </li>
          );
        })}
      </ul>

      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
        Bouton <FileDown size={11} className="inline" /> = extraire la pièce TELLE QUELLE (PDF ou image d'origine),
        depuis n'importe quel poste et sans restriction. Les anciennes pièces sont rattachées
        automatiquement à l'ouverture du dossier. Empreinte SHA-256 calculée au dépôt.
      </p>
    </div>
  );
}
