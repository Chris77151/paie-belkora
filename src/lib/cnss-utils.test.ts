import { describe, expect, it } from "vitest";
import type { Employee, Firm } from "@/data/types";
import {
  cnssRefusalKey,
  isValidAffiliationCnss,
  isValidEmployeeCnss,
  normalizeCnss,
  purgeInvalidCnss,
} from "./cnss-utils";

describe("cnss-utils — vrai format, refus strict", () => {
  it("normalise le cosmétique sans inventer", () => {
    expect(normalizeCnss(" 123 456 789 ")).toBe("123456789");
    expect(normalizeCnss("123.456.789")).toBe("123456789");
    expect(normalizeCnss("123-456-789")).toBe("123456789");
    expect(normalizeCnss("")).toBe("");
    expect(normalizeCnss(null)).toBe("");
  });

  it("salarié : exactement 9 chiffres, rien d'autre", () => {
    expect(isValidEmployeeCnss("123456789")).toBe(true);
    expect(isValidEmployeeCnss(" 123 456 789 ")).toBe(true); // lisibilité tolérée
    expect(isValidEmployeeCnss("12345678")).toBe(false); // 8 : trop court
    expect(isValidEmployeeCnss("1234567890")).toBe(false); // 10 : trop long
    expect(isValidEmployeeCnss("12345678A")).toBe(false); // lettre refusée
    expect(isValidEmployeeCnss("1234 5678")).toBe(false); // 8 chiffres masqués
    expect(isValidEmployeeCnss("")).toBe(false);
    expect(isValidEmployeeCnss("EN COURS")).toBe(false); // placeholder jamais accepté
    expect(isValidEmployeeCnss("٩٢٣٤٥٦٧٨٩")).toBe(false); // chiffres non-ASCII refusés
  });

  it("affiliation employeur : exactement 7 chiffres, rien d'autre", () => {
    expect(isValidAffiliationCnss("9829609")).toBe(true);
    expect(isValidAffiliationCnss("7801234")).toBe(true);
    expect(isValidAffiliationCnss("5776458")).toBe(true);
    expect(isValidAffiliationCnss("1209876")).toBe(true);
    expect(isValidAffiliationCnss("123456")).toBe(false);
    expect(isValidAffiliationCnss("12345678")).toBe(false);
    expect(isValidAffiliationCnss("123456A")).toBe(false);
    expect(isValidAffiliationCnss("")).toBe(false);
  });

  it("purgeInvalidCnss : repère et supprime les non-conformes, garde le reste", () => {
    const s = {
      employees: [
        { id: "e1", cnss_number: "123456789" }, // conforme : gardé
        { id: "e2", cnss_number: "12345" }, // trop court : supprimé
        { id: "e3", cnss_number: "ND-PEP-01" }, // matricule fourre-tout : supprimé
        { id: "e4", cnss_number: "" }, // vide : intact
        { id: "e5" }, // absent : intact
        { id: "e6", cnss_number: " 123 456 789 " }, // cosmétique : gardé tel quel
      ] as Employee[],
      firms: [
        { id: "f1", cnss_affiliation: "9829609" }, // conforme : gardée
        { id: "f2", cnss_affiliation: "78" }, // non conforme : supprimée
        { id: "f3" }, // absente : intacte
      ] as Firm[],
    };
    expect(purgeInvalidCnss(s)).toEqual({ employees: 2, firms: 1 });
    expect(s.employees[0].cnss_number).toBe("123456789");
    expect(s.employees[1].cnss_number).toBeUndefined();
    expect(s.employees[2].cnss_number).toBeUndefined();
    expect(s.employees[3].cnss_number).toBe("");
    expect(s.employees[5].cnss_number).toBe(" 123 456 789 ");
    expect(s.firms[0].cnss_affiliation).toBe("9829609");
    expect(s.firms[1].cnss_affiliation).toBeUndefined();
    expect(purgeInvalidCnss(s)).toEqual({ employees: 0, firms: 0 }); // idempotent
  });

  it("cnssRefusalKey : vide = à juger ailleurs, invalide = clé de refus", () => {
    expect(cnssRefusalKey("salarie", "")).toBeNull();
    expect(cnssRefusalKey("salarie", "   ")).toBeNull();
    expect(cnssRefusalKey("salarie", "123456789")).toBeNull();
    expect(cnssRefusalKey("salarie", "12345")).toBe("emp.cnss.invalid");
    expect(cnssRefusalKey("affiliation", "")).toBeNull();
    expect(cnssRefusalKey("affiliation", "9829609")).toBeNull();
    expect(cnssRefusalKey("affiliation", "98296")).toBe("set.firm.cnss.invalid");
  });
});
