import { describe, expect, it } from "vitest";
import type { Employee } from "@/data/types";
import {
  backfillWorkspaceEmails,
  emailDomain,
  findWorkspaceReference,
  isValidEmail,
  normalizeEmail,
  PEPINIERE_WORKSPACE_REFERENCE,
  suggestDomainCorrection,
} from "./email-utils";

const emp = (first_name: string, last_name: string, work_email?: string): Employee =>
  ({ first_name, last_name, work_email }) as Employee;

describe("email-utils", () => {
  it("normalise (chevrons, casse, espaces, multi-adresses)", () => {
    expect(normalizeEmail("  Med Belkora <MED@PepiniereBelkora.com> ")).toBe("med@pepinierebelkora.com");
    expect(normalizeEmail("a@b.com; c@d.com")).toBe("a@b.com");
    expect(normalizeEmail("")).toBe("");
  });

  it("valide les formes utilisables, refuse le reste", () => {
    expect(isValidEmail("assia@pepinierebelkora.com")).toBe(true);
    expect(isValidEmail("prenom.nom+paie@pepinierebelkora.com")).toBe(true);
    expect(isValidEmail("sans-arobase.com")).toBe(false);
    expect(isValidEmail("a@b")).toBe(false);
    expect(isValidEmail("a..b@c.com")).toBe(false);
    expect(isValidEmail("")).toBe(false);
  });

  it("extrait le domaine", () => {
    expect(emailDomain("Nihad@PepiniereBelkora.COM")).toBe("pepinierebelkora.com");
  });

  it("suggère une coquille de domaine, jamais une devinette", () => {
    expect(suggestDomainCorrection("med@gmial.com")).toBe("med@gmail.com");
    expect(suggestDomainCorrection("assia@pepinierebelkora.com")).toBeNull();
    expect(suggestDomainCorrection("x@domaine-inconnu-xyz.ma")).toBeNull();
  });

  it("référence Workspace : 15 comptes, rapprochement par nom exact", () => {
    expect(PEPINIERE_WORKSPACE_REFERENCE).toHaveLength(15);
    expect(findWorkspaceReference("Assia", "Elmohammadi")?.email).toBe("assia@pepinierebelkora.com");
    expect(findWorkspaceReference("Fadwa", "Semlani")).toBeNull();
    // Adresses lues sur la capture du 06/10/2026 (domaine confirmé par les 2 visibles en entier).
    expect(findWorkspaceReference("Mouad", "HAmilii")?.email).toBe("mouad.hamlili@pepinierebelkora.com");
    expect(findWorkspaceReference("My El Hassan", "Hasnai")?.email).toBe("mhasnai@pepinierebelkora.com");
    expect(findWorkspaceReference("Soukaina El", "Bouanani")?.email).toBe("soukaina.e@pepinierebelkora.com");
  });

  it("backfillWorkspaceEmails : remplit les vides, n'écrase jamais, idempotent", () => {
    const list = [
      emp("Assia", "Elmohammadi"),
      emp("Nihad", "FATOUHI", ""),
      emp("Ahmed", "Belkora", "autre@exemple.ma"), // existant : intouchable
      emp("Fadwa", "Semlani"), // hors référence : reste vide
    ];
    expect(backfillWorkspaceEmails(list)).toBe(2);
    expect(list[0].work_email).toBe("assia@pepinierebelkora.com");
    expect(list[1].work_email).toBe("nihad@pepinierebelkora.com");
    expect(list[2].work_email).toBe("autre@exemple.ma");
    expect(list[3].work_email).toBeUndefined();
    expect(backfillWorkspaceEmails(list)).toBe(0); // idempotent
  });
});
