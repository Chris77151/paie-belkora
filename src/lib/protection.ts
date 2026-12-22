/**
 * Bouclier de surface : dissuade la copie, le clonage et l'inspection opportuniste.
 *
 * Périmètre honnête : côté navigateur, ces mesures sont des DISSUASIONS (clic droit,
 * sélection, raccourcis DevTools, glisser-déposer). Elles ne remplacent jamais une
 * protection serveur (authentification, RLS, en-têtes HTTP) : voir skill
 * `protection-app-supabase-belkora`.
 *
 * Les champs de saisie (input, textarea, select, contenteditable) et les zones
 * explicitement marquées `data-allow-copy` / `data-allow-context-menu` restent utilisables.
 */

const EXEMPT_SELECTOR = [
  "input",
  "textarea",
  "select",
  '[contenteditable="true"]',
  '[contenteditable=""]',
  "[data-allow-copy]",
  "[data-allow-context-menu]",
].join(",");

export type ProtectionBlockKind = "contextmenu" | "select" | "copy" | "shortcut" | "drag";

export interface ProtectionOptions {
  onBlocked?: (kind: ProtectionBlockKind, detail?: string) => void;
}

type ClosestLike = { closest?: (selector: string) => unknown } | null | undefined;

/** Vrai si la cible appartient à une zone où l'utilisateur doit pouvoir interagir normalement. */
export function isExemptTarget(target: EventTarget | null | undefined): boolean {
  const el = target as ClosestLike;
  if (!el || typeof el.closest !== "function") return false;
  try {
    return Boolean(el.closest(EXEMPT_SELECTOR));
  } catch {
    return false;
  }
}

export interface ShortcutLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

/**
 * Raccourcis neutralisés :
 * - F12 (DevTools)
 * - Ctrl/Meta + Maj + I / J / C (inspecteur, console, cible)
 * - Ctrl/Meta + U (code source), Ctrl/Meta + S (enregistrer la page clonée)
 */
export function isBlockedShortcut(e: ShortcutLike): boolean {
  const key = (e.key ?? "").toLowerCase();
  if (key === "f12") return true;
  if (!(e.ctrlKey || e.metaKey)) return false;
  if (e.shiftKey && (key === "i" || key === "j" || key === "c")) return true;
  if (!e.shiftKey && !e.altKey && (key === "u" || key === "s")) return true;
  return false;
}

function selectionTouchesExempt(doc: Document): boolean {
  try {
    const sel = doc.getSelection?.();
    if (!sel || sel.rangeCount === 0) return false;
    const node = sel.anchorNode;
    const el = node && node.nodeType === 1 ? (node as Element) : node?.parentElement ?? null;
    return isExemptTarget(el);
  } catch {
    return false;
  }
}

/** Installe le bouclier sur un document. Retourne la fonction de désinstallation. */
export function installProtection(doc: Document, options: ProtectionOptions = {}): () => void {
  const report = options.onBlocked ?? (() => {});

  const onContextMenu = (e: Event) => {
    if (isExemptTarget(e.target)) return;
    e.preventDefault();
    report("contextmenu");
  };

  const onSelectStart = (e: Event) => {
    if (isExemptTarget(e.target)) return;
    e.preventDefault();
    report("select");
  };

  const onDragStart = (e: Event) => {
    if (isExemptTarget(e.target)) return;
    e.preventDefault();
    report("drag");
  };

  const onCopyOrCut = (e: Event) => {
    if (isExemptTarget(e.target) || selectionTouchesExempt(doc)) return;
    e.preventDefault();
    report("copy");
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!isBlockedShortcut(e)) return;
    e.preventDefault();
    e.stopPropagation();
    report("shortcut", e.key);
  };

  doc.addEventListener("contextmenu", onContextMenu, true);
  doc.addEventListener("selectstart", onSelectStart, true);
  doc.addEventListener("dragstart", onDragStart, true);
  doc.addEventListener("copy", onCopyOrCut, true);
  doc.addEventListener("cut", onCopyOrCut, true);
  doc.addEventListener("keydown", onKeyDown, true);

  return () => {
    doc.removeEventListener("contextmenu", onContextMenu, true);
    doc.removeEventListener("selectstart", onSelectStart, true);
    doc.removeEventListener("dragstart", onDragStart, true);
    doc.removeEventListener("copy", onCopyOrCut, true);
    doc.removeEventListener("cut", onCopyOrCut, true);
    doc.removeEventListener("keydown", onKeyDown, true);
  };
}
