import { describe, expect, it, vi } from "vitest";
import { installProtection, isBlockedShortcut, isExemptTarget } from "./protection";

describe("protection — raccourcis", () => {
  it("bloque F12 (DevTools)", () => {
    expect(isBlockedShortcut({ key: "F12" })).toBe(true);
  });

  it("bloque l'inspection et la console (Ctrl/Meta + Maj + I/J/C)", () => {
    expect(isBlockedShortcut({ key: "i", ctrlKey: true, shiftKey: true })).toBe(true);
    expect(isBlockedShortcut({ key: "J", ctrlKey: true, shiftKey: true })).toBe(true);
    expect(isBlockedShortcut({ key: "c", metaKey: true, shiftKey: true })).toBe(true);
  });

  it("bloque le code source (Ctrl+U) et l'enregistrement de la page (Ctrl+S)", () => {
    expect(isBlockedShortcut({ key: "u", ctrlKey: true })).toBe(true);
    expect(isBlockedShortcut({ key: "s", metaKey: true })).toBe(true);
  });

  it("laisse passer la saisie normale et Ctrl+C simple (copie gérée à part)", () => {
    expect(isBlockedShortcut({ key: "c", ctrlKey: true })).toBe(false);
    expect(isBlockedShortcut({ key: "v", ctrlKey: true })).toBe(false);
    expect(isBlockedShortcut({ key: "a" })).toBe(false);
    expect(isBlockedShortcut({ key: "Tab" })).toBe(false);
  });
});

describe("protection — cibles exemptées", () => {
  const fakeEl = (selector: string | null) => ({
    closest: (s: string) => (selector && selector.split(",").some((x) => s.includes(x.trim())) ? {} : null),
  });

  it("exempte les champs de saisie", () => {
    expect(isExemptTarget({ closest: () => ({}) } as unknown as EventTarget)).toBe(true);
  });

  it("n'exempte pas un élément ordinaire ni une cible nulle", () => {
    expect(isExemptTarget({ closest: () => null } as unknown as EventTarget)).toBe(false);
    expect(isExemptTarget(null)).toBe(false);
    expect(isExemptTarget(fakeEl(null) as unknown as EventTarget)).toBe(false);
  });
});

describe("protection — installation", () => {
  function makeDoc() {
    const handlers = new Map<string, EventListener>();
    const doc = {
      addEventListener: vi.fn((type: string, fn: EventListener) => handlers.set(type, fn)),
      removeEventListener: vi.fn((type: string) => handlers.delete(type)),
      getSelection: () => null,
    };
    return { doc: doc as unknown as Document, handlers };
  }

  it("empêche le clic droit hors champ et le signale", () => {
    const { doc, handlers } = makeDoc();
    const onBlocked = vi.fn();
    const off = installProtection(doc, { onBlocked });
    const ev = { target: { closest: () => null }, preventDefault: vi.fn() } as unknown as Event;
    handlers.get("contextmenu")!(ev);
    expect((ev.preventDefault as unknown as ReturnType<typeof vi.fn>)).toHaveBeenCalled();
    expect(onBlocked).toHaveBeenCalledWith("contextmenu");
    off();
    expect((doc.removeEventListener as unknown as ReturnType<typeof vi.fn>)).toHaveBeenCalled();
  });

  it("laisse le clic droit dans un champ de saisie", () => {
    const { doc, handlers } = makeDoc();
    installProtection(doc);
    const ev = { target: { closest: () => ({}) }, preventDefault: vi.fn() } as unknown as Event;
    handlers.get("contextmenu")!(ev);
    expect((ev.preventDefault as unknown as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
  });
});
