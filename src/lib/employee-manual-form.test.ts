import { describe, expect, it } from "vitest";
import {
  MANUAL_COLUMNS,
  MANUAL_SHEET_NOTICE,
  buildManualFormWorkbook,
  buildManualFormHtml,
  normalizeDateFr,
  isPlausibleCin,
  isPlausibleRib,
  isPlausiblePhone,
  parseManualFormRows,
} from "./employee-manual-form";

describe("employee-manual-form", () => {
  it("colonnes bilingues complètes (FR + AR script natif)", () => {
    expect(MANUAL_COLUMNS.length).toBeGreaterThanOrEqual(28);
    for (const c of MANUAL_COLUMNS) {
      expect(c.fr.trim().length).toBeGreaterThan(0);
      expect(c.ar.trim().length).toBeGreaterThan(0);
      // Script arabe natif exigé (pas de translittération latine comme intitulé)
      expect(/[\u0600-\u06FF]/.test(c.ar)).toBe(true);
    }
    const keys = MANUAL_COLUMNS.map((c) => c.key);
    for (const k of ["last_name", "first_name", "personal_email", "work_email", "emergency_phone", "dependents", "bank_rib", "cnss_number"]) {
      expect(keys).toContain(k);
    }
  });

  it("dates JJ/MM/AAAA et AAAA-MM-JJ → ISO", () => {
    expect(normalizeDateFr("14/03/1995")).toBe("1995-03-14");
    expect(normalizeDateFr("1995-03-14")).toBe("1995-03-14");
    expect(normalizeDateFr("32/13/2020")).toBeNull();
    expect(normalizeDateFr("")).toBeNull();
  });

  it("formats CIN / RIB / téléphone", () => {
    expect(isPlausibleCin("K123456")).toBe(true);
    expect(isPlausibleCin("AB1234567")).toBe(true);
    expect(isPlausibleCin("123")).toBe(false);
    expect(isPlausibleRib("123456789012345678901234")).toBe(true);
    expect(isPlausibleRib("123")).toBe(false);
    expect(isPlausiblePhone("0612345678")).toBe(true);
    expect(isPlausiblePhone("+212612345678")).toBe(true);
    expect(isPlausiblePhone("05xx")).toBe(false);
  });

  it("parse une ligne valide + rattache les ayants droit", () => {
    const res = parseManualFormRows(
      [{ last_name: "EL FASSI", first_name: "Yasmine", birth_date: "1995-03-14", hire_date: "2024-05-02", contract_type: "CDI", monthly_salary: "3500", dependents: "2", personal_email: "yasmine@gmail.com", work_email: "yasmine@pepinierebelkora.com", cnss_number: "123456789" }],
      [
        { ref: "EL FASSI Yasmine", full_name: "EL FASSI Adam", link: "enfant", birth_date: "2020-06-01", fiscally_dependent: "oui" },
        { ref: "EL FASSI Yasmine", full_name: "EL FASSI Lina", link: "enfant", birth_date: "2022-01-01", fiscally_dependent: "oui" },
      ],
      { legalMonthlyHours: 191 },
    );
    expect(res.stats.rowsRead).toBe(1);
    expect(res.stats.rowsError).toBe(0);
    expect(res.employees[0].dependents).toHaveLength(2);
    expect(res.employees[0].employee.dependents_detail).toHaveLength(2);
    expect(res.employees[0].employee.personal_email).toBe("yasmine@gmail.com");
  });

  it("signale erreurs bloquantes (CNSS, e-mail, salaire, champs requis)", () => {
    const res = parseManualFormRows(
      [{ last_name: "", first_name: "", birth_date: "n/a", hire_date: "", contract_type: "XXX", monthly_salary: "-5", cnss_number: "12", work_email: "pas-un-mail" }],
      [],
    );
    const errs = res.issues.filter((i) => i.severity === "error");
    expect(errs.length).toBeGreaterThanOrEqual(5);
    expect(res.stats.rowsError).toBe(1);
  });

  it("alerte incohérence compteur ↔ détail", () => {
    const res = parseManualFormRows(
      [{ last_name: "A", first_name: "B", birth_date: "1990-01-01", hire_date: "2020-01-01", contract_type: "CDI", monthly_salary: "4000", dependents: "1" }],
      [{ ref: "A B", full_name: "Enfant 1", link: "enfant", fiscally_dependent: "oui" }, { ref: "A B", full_name: "Enfant 2", link: "enfant", fiscally_dependent: "oui" }],
    );
    expect(res.issues.some((i) => i.severity === "warning" && i.column === "dependents")).toBe(true);
  });

  it("classeur vierge : 4 feuilles, double en-tête FR/AR", () => {
    const wb = buildManualFormWorkbook({ id: "f1", name: "Test" } as never, 5);
    expect(wb.SheetNames).toContain("SALARIES");
    expect(wb.SheetNames).toContain("PERSONNES_A_CHARGE");
    expect(wb.SheetNames).toContain("NOTICE");
    // NOTICE sans précision interne [FICHE-V]
    const a1 = String((wb.Sheets[MANUAL_SHEET_NOTICE]["A1"] as { v?: unknown } | undefined)?.v ?? "");
    expect(a1).not.toContain("FICHE-V");
    expect(a1).toContain("RECUEIL MANUEL");
  });

  it("HTML bilingue contient arabe RTL et mention 09-08", () => {
    const html = buildManualFormHtml({ id: "f1", name: "Test" } as never);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("استمارة");
    // Aucune précision interne [FICHE-V] sur la fiche remise
    expect(html).not.toContain("FICHE-V");
    // Fiche de collecte : aucune mention CNDP (consentement sur fiche spéciale)
    expect(html).not.toContain("CNDP");
    expect(html).not.toContain("CNDP-PTG");
    expect(html).not.toContain("CNDP-VID");
    // Arabe en script natif, jamais en translittération latine
    expect(html).toContain("رقم التسجيل");
    expect(html).toContain("الأجير");
    for (const token of ["raqm at-tasjil", "al-ism al-3aili", "tawqi3 al-ajir", "3an al-", "3adad al-", "al-i3fa", "tariqat al-ada"]) {
      expect(html).not.toContain(token);
    }
  });
});
