import { describe, expect, it } from "vitest";
import {
  buildCndpConsentHtml,
  buildCndpPacks,
  buildConsentJobs,
  consentCode,
  consentFileBase,
  consentMissing,
  pointageNotice,
  sitesForFirm,
  videoNotice,
} from "./cndp-consent";
import type { Firm } from "@/data/types";

const FIRM = {
  id: "firm_test",
  name: "Pépinière Belkora",
  legal_form: "Personne physique",
  ice: "003100000000042",
  if_fiscal: "22004510",
  rc: "12874",
  rc_city: "Marrakech",
  cnss_affiliation: "1209876",
  address: "Douar Tnine, Ourika",
  city: "Marrakech",
  phone: "+212 5 24 11 11 11",
  email: "contact@pepinierebelkora.com",
  regime: "SMAG",
  signatory_name: "Ahmed BELKORA",
  signatory_role: "Gérant",
} as Firm;

describe("cndp-consent", () => {
  it("qualifie les 4 traitements (F112 / F211 / F118)", () => {
    const packs = buildCndpPacks(FIRM, ["Marrakech", "Sidi Yahya"]);
    expect(packs).toHaveLength(4);
    expect(packs.map((p) => p.form)).toEqual(["F112", "F112", "F211", "F118"]);
    expect(packs[2].key).toBe("videosurveillance");
  });

  it("pré-remplit l'entité et ne fabrique jamais un identifiant", () => {
    const packs = buildCndpPacks(FIRM, ["Sidi Yahya"]);
    const all = packs.flatMap((p) => p.fiche).join("\n");
    expect(all).toContain("Pépinière Belkora");
    expect(all).toContain("1209876");
    const empty = buildCndpPacks({ id: "x", name: "Test" } as Firm, []);
    expect(empty.flatMap((p) => p.fiche).join("\n")).toContain("[À COMPLÉTER");
  });

  it("typographie française soignée (accents, insécables)", () => {
    const packs = buildCndpPacks(FIRM, ["Marrakech"]);
    const all = packs.flatMap((p) => [p.qualificationFr, ...p.fiche]).join("\n");
    expect(all).toContain("É");
    // espaces insécables avant « : » / « ; » (fiches téléportail, sans guillemets typographiques)
    expect(/ :/.test(all)).toBe(true);
    expect(/ ;/.test(all)).toBe(true);
    // mentions remises aux salariés : guillemets français
    expect(pointageNotice().fr).toContain("«");
    expect(videoNotice().fr).toContain("»");
  });

  it("mentions FR/AR avec ponctuation arabe", () => {
    const n = pointageNotice();
    expect(n.fr).toContain("«");
    expect(n.ar).toContain("،");
    expect(n.ar).toContain("»");
    const v = videoNotice();
    expect(v.ar.includes("؟")).toBe(false); // note déclarative, sans interrogation
    expect(v.ar).toContain("،");
  });

  it("HTML bilingue RTL pré-rempli (entité + site + salarié)", () => {
    const html = buildCndpConsentHtml(FIRM, "Sidi Yahya", "pointage", {
      id: "e1",
      firm_id: "f",
      first_name: "Yasmine",
      last_name: "EL FASSI",
      matricule: "12",
      cin: "K123456",
      hire_date: "2024-05-02",
      contract_type: "CDI",
      base_hourly_rate: 18,
      monthly_hours: 191,
      dependents: 0,
      is_active: true,
    });
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("Sidi Yahya");
    expect(html).toContain("Yasmine EL FASSI");
    expect(html).toContain("09-08");
  });

  it("sites déduits du siège et des salariés, sans doublon", () => {
    const sites = sitesForFirm(FIRM, [
      { site: "Sidi Yahya" },
      { site: "sidi yahya" },
      { site: "Nador" },
    ] as never);
    expect(sites).toEqual(["Marrakech", "Sidi Yahya", "Nador"]);
  });

  it("codes famille distincts (CNDP-PTG / CNDP-VID)", () => {
    expect(consentCode("pointage")).toBe("CNDP-PTG");
    expect(consentCode("videosurveillance")).toBe("CNDP-VID");
  });

  it("fichier individuel sûr (matricule-nom, sans accents ni espaces)", () => {
    const base = consentFileBase("pointage", {
      id: "e1", firm_id: "f", first_name: "Yasmine", last_name: "EL FASSI",
      matricule: "12", hire_date: "2024-05-02", contract_type: "CDI",
      base_hourly_rate: 18, monthly_hours: 191, dependents: 0, is_active: true,
    });
    expect(base).toBe("CNDP-PTG_12-Yasmine-EL-FASSI");
  });

  it("lot trié, sans-nom exclus et signalés", () => {
    const { jobs, skipped } = buildConsentJobs("pointage", [
      { id: "b", firm_id: "f", first_name: "Zineb", last_name: "B", hire_date: "2024-01-01", contract_type: "CDI", base_hourly_rate: 18, monthly_hours: 191, dependents: 0, is_active: true },
      { id: "x", firm_id: "f", first_name: "", last_name: "", hire_date: "2024-01-01", contract_type: "CDI", base_hourly_rate: 18, monthly_hours: 191, dependents: 0, is_active: true },
      { id: "a", firm_id: "f", first_name: "Adam", last_name: "A", hire_date: "2024-01-01", contract_type: "CDI", base_hourly_rate: 18, monthly_hours: 191, dependents: 0, is_active: true },
    ] as never);
    expect(jobs.map((j) => j.employee?.last_name)).toEqual(["A", "B"]);
    expect(skipped).toBe(1);
  });

  it("manquants listés sans inventer (CIN, poste…)", () => {
    const missing = consentMissing({
      id: "e", firm_id: "f", first_name: "Y", last_name: "Z", hire_date: "2024-01-01",
      contract_type: "CDI", base_hourly_rate: 18, monthly_hours: 191, dependents: 0, is_active: true,
    } as never);
    expect(missing).toContain("CIN (à présenter à vue)");
    expect(missing).toContain("Poste");
  });

  it("HTML : signatures en bas de page (section signzone)", () => {
    const html = buildCndpConsentHtml(FIRM, "Sidi Yahya", "pointage");
    expect(html).toContain("sec signzone");
  });

  it("HTML pré-rempli porte le code famille et l’identité", () => {
    const html = buildCndpConsentHtml(FIRM, "Sidi Yahya", "videosurveillance", {
      id: "e1", firm_id: "f", first_name: "Yasmine", last_name: "EL FASSI",
      matricule: "12", cin: "K123456", position: "Ouvrière",
      hire_date: "2024-05-02", contract_type: "CDI", base_hourly_rate: 18,
      monthly_hours: 191, dependents: 0, is_active: true,
    });
    expect(html).toContain("CNDP-VID");
    expect(html).toContain("Yasmine EL FASSI");
    expect(html).toContain("K123456");
  });
});
