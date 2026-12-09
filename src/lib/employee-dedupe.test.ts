import { describe, expect, it } from "vitest";
import type { AppState, Employee } from "@/data/types";
import {
  duplicateNameKey,
  employeeScore,
  employeesConflict,
  employeesStrongConflict,
  findDuplicateGroups,
  forceMergeEmployees,
  mergeDuplicateEmployees,
  ndMatchKey,
} from "./employee-dedupe";

const emp = (o: Partial<Employee> & { id: string }): Employee =>
  ({ firm_id: "f1", first_name: "A", last_name: "B", hire_date: "2024-01-01", contract_type: "CDI", base_hourly_rate: 20, monthly_hours: 191, dependents: 0, is_active: true, ...o }) as Employee;

const state = (employees: Employee[], extra: Partial<AppState> = {}): AppState =>
  ({ firms: [], employees, periods: [], payslips: [], leaves: [], currentFirmId: "f1", ...extra }) as unknown as AppState;

describe("employee-dedupe — repérage", () => {
  it("clé insensible casse/accents/ordre", () => {
    expect(duplicateNameKey("Ahmed", "Belkora")).toBe(duplicateNameKey("ahmed", "BELKORA"));
    expect(duplicateNameKey("Belkora", "Ahmed")).toBe(duplicateNameKey("Ahmed", "Belkora"));
    expect(duplicateNameKey("HAmilii", "Mouad")).toBe("hamilii mouad");
  });

  it("conflit seulement sur désaccord renseigné des deux côtés", () => {
    expect(employeesConflict(emp({ id: "a" }), emp({ id: "b" }))).toBeNull(); // que des noms
    expect(employeesConflict(emp({ id: "a", cin: "AB1" }), emp({ id: "b" }))).toBeNull(); // un seul côté
    expect(employeesConflict(emp({ id: "a", cin: "AB1" }), emp({ id: "b", cin: "AB2" }))).toBe("cin");
    expect(employeesConflict(emp({ id: "a", matricule: "M1" }), emp({ id: "b", matricule: "M2" }))).toBe("matricule");
    expect(employeesConflict(emp({ id: "a", cnss_number: "111" }), emp({ id: "b", cnss_number: "111" }))).toBeNull();
  });

  it("groupes par société + nom, jamais entre sociétés", () => {
    const s = [
      emp({ id: "a", first_name: "Ahmed", last_name: "Belkora" }),
      emp({ id: "b", firm_id: "f2", first_name: "Ahmed", last_name: "Belkora" }),
      emp({ id: "c", first_name: "Sara", last_name: "X" }),
    ];
    expect(findDuplicateGroups(s)).toHaveLength(0); // sociétés différentes
    const s2 = [...s, emp({ id: "d", first_name: "ahmed", last_name: "BELKORA" })];
    const g = findDuplicateGroups(s2);
    expect(g).toHaveLength(1);
    expect(g[0].keeperId).toBe("a"); // égalité → id stable
  });

  it("le plus correct est conservé (score, lien Odoo, CNSS)", () => {
    const pauvre = emp({ id: "p", first_name: "Karim", last_name: "Z" });
    const riche = emp({ id: "r", first_name: "Karim", last_name: "Z", matricule: "M9", cin: "C9", phone: "06", _odoo_id: 42 } as never);
    expect(employeeScore(riche)).toBeGreaterThan(employeeScore(pauvre));
    const g = findDuplicateGroups([pauvre, riche]);
    expect(g[0].keeperId).toBe("r");
    expect(g[0].mergeableIds).toEqual(["p"]);
  });
});

describe("employee-dedupe — fusion sûre", () => {
  it("manuel + Odoo : conserve l'Odoo, complète les vides, repointe tout", () => {
    const manuel = emp({ id: "m", first_name: "Aziz", last_name: "Chlima", phone: "0612345678" });
    const odoo = emp({ id: "o", first_name: "Aziz", last_name: "CHLIMA", matricule: "ND-CH-04", cin: "AB123", _odoo_id: 77 } as never);
    const s = state([manuel, odoo], {
      payslips: [{ id: "s1", period_id: "p", employee_id: "m", input: {}, result: null } as never],
      leaves: [{ id: "l1", employee_id: "m" } as never],
      nonDeclarePayments: [{ id: "n1", employee_id: "m" } as never],
    });
    const r = mergeDuplicateEmployees(s);
    expect(r).toMatchObject({ groups: 1, merged: 1, conflicts: 0 });
    expect(s.employees).toHaveLength(1);
    const k = s.employees[0];
    expect(k.id).toBe("o"); // le plus correct (Odoo + pièces)
    expect(k.phone).toBe("0612345678"); // vide complété depuis le doublon
    expect(k.matricule).toBe("ND-CH-04"); // jamais écrasé
    expect(r.repointed).toBe(3);
    for (const arr of [s.payslips, s.leaves, s.nonDeclarePayments]) {
      for (const x of arr as { employee_id: string }[]) expect(x.employee_id).toBe("o");
    }
    expect(mergeDuplicateEmployees(s).merged).toBe(0); // idempotent
  });

  it("homonymes distingués (CIN différentes) : jamais fusionnés, signalés", () => {
    const s = state([
      emp({ id: "a", first_name: "Mohamed", last_name: "Alaoui", cin: "AA1", matricule: "M1" }),
      emp({ id: "b", first_name: "Mohamed", last_name: "Alaoui", cin: "BB2", matricule: "M2" }),
    ]);
    const r = mergeDuplicateEmployees(s);
    expect(r.merged).toBe(0);
    expect(r.conflicts).toBe(1);
    expect(s.employees).toHaveLength(2); // intacts
  });

  it("cas Brahim Swafa : matricules différents sans CIN/CNSS → conflit FAIBLE, fusion arbitrée", () => {
    const a = emp({ id: "a", firm_id: "f1", first_name: "Brahim", last_name: "Swafa", matricule: "ND-PEP-03", contract_type: "CDD", site: "Sidi Yahya" });
    const b = emp({ id: "b", firm_id: "f1", first_name: "Brahim", last_name: "SWAFA", matricule: "PB-104", contract_type: "CDI", site: "Pépinière" });
    // Conflit faible (matricule), PAS fort (aucune CIN/CNSS) : jamais d'auto-fusion aveugle…
    expect(employeesConflict(a, b)).toBe("matricule");
    expect(employeesStrongConflict(a, b)).toBeNull();
    const g = findDuplicateGroups([a, b]);
    expect(g).toHaveLength(1);
    expect(g[0].mergeableIds).toHaveLength(0);
    expect(g[0].softConflicts).toHaveLength(1);
    const s = state([a, b], {
      payslips: [{ id: "s1", period_id: "p", employee_id: "b", input: {}, result: null } as never],
    });
    const auto = mergeDuplicateEmployees(s);
    expect(auto.merged).toBe(0); // auto ne touche pas aux conflits faibles
    expect(s.employees).toHaveLength(2);
    // …mais la fusion arbitrée (« même personne » confirmé) repointe et supprime.
    const f = forceMergeEmployees(s, g[0].keeperId, [g[0].keeperId === "a" ? "b" : "a"]);
    expect(f.blocked).toBeUndefined();
    expect(f.merged).toBe(1);
    expect(f.repointed).toBe(1);
    expect(s.employees).toHaveLength(1);
    expect(s.payslips[0].employee_id).toBe(g[0].keeperId);
  });

  it("lien Odoo différent seul : pas un conflit (salarié recréé côté Odoo)", () => {
    const a = emp({ id: "a", first_name: "Brahim", last_name: "Swafa", matricule: "ND-PEP-03" });
    const b = emp({ id: "b", first_name: "Brahim", last_name: "SWAFA", matricule: "ND-PEP-03", _odoo_id: 99 } as never);
    expect(employeesConflict(a, b)).toBeNull();
  });

  it("fusion arbitrée REFUSÉE sur conflit fort (CIN divergentes)", () => {
    const s = state([
      emp({ id: "a", first_name: "Mohamed", last_name: "Alaoui", cin: "AA1" }),
      emp({ id: "b", first_name: "Mohamed", last_name: "Alaoui", cin: "BB2" }),
    ]);
    const f = forceMergeEmployees(s, "a", ["b"]);
    expect(f.blocked).toBe("cin");
    expect(s.employees).toHaveLength(2); // intacts
  });
});

describe("employee-dedupe — clé d'appariement import (ndMatchKey)", () => {
  it("placeholders de nom de famille ignorés (« victor - » = « victor »)", () => {
    expect(ndMatchKey("f", "victor")).toBe(ndMatchKey("f", "victor -"));
    expect(ndMatchKey("f", "victor -")).toBe(ndMatchKey("f", "VICTOR  —"));
    expect(ndMatchKey("f", "Aziz Chlima")).toBe("f::aziz chlima");
  });

  it("société discriminante, ordre conservé", () => {
    expect(ndMatchKey("f1", "a b")).not.toBe(ndMatchKey("f2", "a b"));
    expect(ndMatchKey("f", "a b")).not.toBe(ndMatchKey("f", "b a"));
  });
});

describe("employee-dedupe — filet même-identifiant", () => {
  it("N fiches au même id (recréation victor) : une seule conservée, références intactes", () => {
    const mk = (tag: string): Employee =>
      emp({ id: "emp-nd-kn1017-016", first_name: "victor", last_name: tag, matricule: "ND-KN1017-016" });
    const s = state([mk("-"), mk("-"), mk("")], {
      nonDeclarePayments: [{ id: "n1", employee_id: "emp-nd-kn1017-016" } as never],
    });
    const r = mergeDuplicateEmployees(s);
    expect(r.merged).toBe(2);
    expect(s.employees).toHaveLength(1);
    expect(s.employees[0].id).toBe("emp-nd-kn1017-016");
    expect(s.nonDeclarePayments![0].employee_id).toBe("emp-nd-kn1017-016");
    expect(mergeDuplicateEmployees(s).merged).toBe(0); // idempotent
  });

  it("même id, fiches divergentes : intacts + conflit signalé, jamais supprimés", () => {
    const s = state([
      emp({ id: "x", firm_id: "f1", first_name: "A", last_name: "B" }),
      emp({ id: "x", firm_id: "f2", first_name: "A", last_name: "B" }),
    ]);
    const r = mergeDuplicateEmployees(s);
    expect(r.merged).toBe(0);
    expect(r.conflicts).toBe(1);
    expect(s.employees).toHaveLength(2);
  });
});
