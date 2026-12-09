import { describe, it, expect } from "vitest";
import type { Employee, Firm } from "@/data/types";
import {
  buildContractDoc,
  FICHES_POSTE,
  fichePosteFor,
  horairesBlocks,
  epiBlocks,
  CONTRACT_PROJECTS,
  CONTRACT_SCENARIOS,
  type RhContractView,
} from "./rh-contracts";
import type { LegalBlock } from "./rh-legal";

const smigFirm: Firm = {
  id: "f1", name: "Miya Belkora Design SARL", ice: "0027", if_fiscal: "45", rc: "RC 45",
  cnss_affiliation: "78", regime: "SMIG", logo_path: "/logo-miya.png", city: "Marrakech",
  address: "Route de l'Ourika", signatory_name: "Miya BELKORA", signatory_role: "Gérante",
};

const smagFirm: Firm = { ...smigFirm, id: "f2", name: "Pépinière Belkora", regime: "SMAG" };

const emp = (o: Partial<Employee> = {}): Employee => ({
  id: "e1", firm_id: "f1", first_name: "Youssef", last_name: "Bennis",
  hire_date: "2026-01-05", contract_type: "CDI", base_hourly_rate: 90, monthly_hours: 191,
  dependents: 0, is_active: true, cin: "BB223625", cnss_number: "112233445",
  position: "Ouvrier paysagiste", site: "Sidi Taibi", ...o,
});

const view = (o: Partial<RhContractView> = {}): RhContractView => ({
  firm: smigFirm, employee: emp(), model: "cdi", projectKey: "gotion",
  issueDate: "2026-07-09", ...o,
});

function text(blocks: LegalBlock[]): string {
  return blocks
    .map((b) => {
      if (b.k === "p" || b.k === "h" || b.k === "center") return b.t;
      if (b.k === "ul" || b.k === "check") return b.items.join(" ");
      return "";
    })
    .join(" \n ");
}

describe("Fiches de poste — arbitrage contrat-modèle CDI Chef de culture", () => {
  it("catalogue : 7 postes couverts, chacun avec missions + catégorie + limites", () => {
    for (const f of Object.values(FICHES_POSTE)) {
      expect(f.titre.length).toBeGreaterThan(5);
      expect(f.categorie.length).toBeGreaterThan(2);
      expect(f.missions.length).toBeGreaterThanOrEqual(4);
      expect(f.limites).toContain("pouvoir d'engage");
    }
  });

  it("fichePosteFor : rattache chaque intitulé à sa fiche (repli ouvrier)", () => {
    expect(fichePosteFor("Chef de culture").id).toBe("chef-culture");
    expect(fichePosteFor("chef d'équipe culture").id).toBe("chef-culture");
    expect(fichePosteFor("Chef de projet").id).toBe("chef-projet");
    expect(fichePosteFor("Conducteur de travaux").id).toBe("conducteur-travaux");
    expect(fichePosteFor("Gardien de site").id).toBe("gardien");
    expect(fichePosteFor("Comptable").id).toBe("admin-comptable");
    expect(fichePosteFor("Ouvrier polyvalent").id).toBe("polyvalent");
    expect(fichePosteFor("Ouvrier paysagiste").id).toBe("ouvrier-paysage");
    expect(fichePosteFor(undefined).id).toBe("ouvrier-paysage");
    expect(fichePosteFor("intitulé inconnu").id).toBe("ouvrier-paysage");
  });

  it("horaires SMAG (Pépinière) : 2 496 h, HS 25/50/100, repos compensateur art. 215, bascule 2 288 h", () => {
    const t = text(horairesBlocks("SMAG"));
    expect(t).toContain("2 496 heures");
    expect(t).toContain("article 184");
    expect(t).toContain("25 %");
    expect(t).toContain("100 %");
    expect(t).toContain("215");
    expect(t).toContain("2 288 heures");
  });

  it("horaires SMIG (chantiers) : 2 288 h / 44 h, note de service art. 24", () => {
    const t = text(horairesBlocks("SMIG"));
    expect(t).toContain("2 288 heures");
    expect(t).toContain("44 heures");
    expect(t).toContain("note de service");
    expect(t).not.toContain("2 496");
  });

  it("CDI Pépinière (SMAG) : fiche chef de culture + horaires agricoles", () => {
    const t = text(
      buildContractDoc(
        view({ firm: smagFirm, employee: emp({ position: "Chef de culture" }), projectKey: "pepiniere" }),
      ).blocks,
    );
    expect(t).toContain("Chef de culture");
    expect(t).toContain("semis, repiquage, rempotage");
    expect(t).toContain("2 496 heures");
    expect(t).toContain("document d'application");
  });

  it("CDI chantier (SMIG) : fiche du poste + horaires 44 h", () => {
    const t = text(
      buildContractDoc(view({ employee: emp({ position: "Conducteur de travaux" }) })).blocks,
    );
    expect(t).toContain("Conducteur de travaux");
    expect(t).toContain("44 heures");
    expect(t).not.toContain("2 496");
  });

  it("CTD (travail déterminé) et CDD : fiche + horaires selon régime", () => {
    const ctd = text(
      buildContractDoc(view({ model: "travail-determine", firm: smagFirm, employee: emp({ position: "Ouvrier paysagiste" }) })).blocks,
    );
    expect(ctd).toContain("arrosage");
    expect(ctd).toContain("2 496 heures");
    const cdd = text(buildContractDoc(view({ model: "cdd-cdi" })).blocks);
    expect(cdd).toContain("44 heures");
  });

  it("EPI arbitrés : obligatoires sur le terrain, pas au bureau (administration)", () => {
    const terrain = text(epiBlocks(FICHES_POSTE["ouvrier-paysage"]));
    expect(terrain).toContain("doit obligatoirement porter");
    expect(terrain).toContain("Casque de sécurité");
    expect(terrain).toContain("faute disciplinaire");
    const admin = text(epiBlocks(FICHES_POSTE["admin-comptable"]));
    expect(admin).toContain("n'est pas exigé");
    expect(admin).not.toContain("doit obligatoirement porter");
    expect(admin).not.toContain("Casque de sécurité");
    expect(admin).toContain("déplacements");
    expect(admin).toContain("restitue");
  });

  it("CDI admin : pas d'EPI obligatoires ; CDI ouvrier : EPI obligatoires", () => {
    const admin = text(
      buildContractDoc(view({ model: "cdi", employee: emp({ position: "Comptable" }) })).blocks,
    );
    expect(admin).toContain("n'est pas exigé");
    expect(admin).not.toContain("doit obligatoirement porter");
    const terrain = text(
      buildContractDoc(view({ model: "cdi", employee: emp({ position: "Ouvrier paysagiste" }) })).blocks,
    );
    expect(terrain).toContain("doit obligatoirement porter");
    expect(terrain).toContain("Casque de sécurité");
  });

  it("CDD et CTD admin : EPI adaptés aussi", () => {
    for (const model of ["cdd-cdi", "travail-determine"] as const) {
      const t = text(
        buildContractDoc(view({ model, employee: emp({ position: "Employé administratif" }) })).blocks,
      );
      expect(t).toContain("n'est pas exigé");
      expect(t).not.toContain("doit obligatoirement porter");
    }
  });

  it("projet Pépinière + scénario Chef de culture présents", () => {
    expect(CONTRACT_PROJECTS.pepiniere.jurisdiction).toContain("Kénitra");
    expect(CONTRACT_PROJECTS.pepiniere.location).toContain("Sidi Taibi");
    const sc = CONTRACT_SCENARIOS.find((s) => s.key === "cdi-chef-culture");
    expect(sc?.model).toBe("cdi");
    expect(sc?.projectKey).toBe("pepiniere");
  });
});
