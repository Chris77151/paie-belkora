import { describe, expect, it } from "vitest";
import {
  buildDistributionMail,
  buildMailtoLink,
  buildRecipients,
  canDistributePeriod,
  distributionCoverage,
  distributionFilename,
} from "./payslip-distribution";
import type { Employee, Firm } from "@/data/types";

const firm = { name: "Pépinière Belkora" } as Firm;

function emp(id: string, first: string, last: string, work_email?: string): Employee {
  return {
    id, firm_id: "f1", first_name: first, last_name: last, hire_date: "2024-01-01",
    contract_type: "CDI", base_hourly_rate: 10, monthly_hours: 191, dependents: 0,
    is_active: true, work_email,
  } as Employee;
}

describe("payslip-distribution", () => {
  it("ne distribue qu'aux e-mails valides, sans jamais en inventer", () => {
    const recs = buildRecipients([
      emp("1", "Assia", "Elmohammadi", "assia@pepinierebelkora.com"),
      emp("2", "Sans", "Mail"),
      emp("3", "Mauvais", "Mail", "pas-un-mail"),
    ]);
    expect(recs.filter((r) => r.validEmail)).toHaveLength(1);
    expect(distributionCoverage(recs)).toMatchObject({ total: 3, sendable: 1, missing: 1, invalid: 1 });
  });

  it("n'autorise l'envoi que sur période figée (validée/déclarée/payée)", () => {
    expect(canDistributePeriod("draft")).toBe(false);
    expect(canDistributePeriod("validated")).toBe(true);
    expect(canDistributePeriod("declared")).toBe(true);
    expect(canDistributePeriod("paid")).toBe(true);
  });

  it("message poli FR/AR qui demande l'AR sans l'imposer", () => {
    const m = buildDistributionMail(firm, "Assia Elmohammadi", 2026, 6);
    expect(m.subject).toContain("Bulletin de paie");
    expect(m.bodyFr).toContain("nous vous serions reconnaissants de bien vouloir accuser réception");
    expect(m.bodyAr).toContain("نرجو منكم التفضّل بتأكيد الاستلام");
    expect(m.bodyAr.includes("?")).toBe(false); // pas de point d'interrogation latin en arabe
    expect(m.bodyBilingual).toContain(m.bodyFr);
    expect(m.bodyBilingual).toContain(m.bodyAr);
  });

  it("mailto pré-rempli + nom de fichier stable", () => {
    const m = buildDistributionMail(firm, "Assia Elmohammadi", 2026, 6);
    const link = buildMailtoLink("Assia@PepiniereBelkora.com ", m);
    expect(link.startsWith("mailto:assia%40pepinierebelkora.com?")).toBe(true);
    expect(link).toContain("subject=");
    expect(distributionFilename("El Bouanani", 2026, 6)).toBe("bulletin_El_Bouanani_2026-06.pdf");
  });
});
