import { describe, expect, it } from "vitest";
import { daysSinceBackup, isQuarterlyBackupDue, nextQuarterStart, quarterLabel, quarterOf } from "./backup-schedule";

describe("backup-schedule (trimestriel + à volonté)", () => {
  it("découpe T1-T4", () => {
    expect(quarterOf(new Date("2026-01-15"))).toBe(1);
    expect(quarterOf(new Date("2026-04-01"))).toBe(2);
    expect(quarterOf(new Date("2026-09-30"))).toBe(3);
    expect(quarterOf(new Date("2026-12-31"))).toBe(4);
    expect(quarterLabel(new Date("2026-09-30"))).toBe("2026-T3");
  });

  it("due si jamais faite ou trimestre différent", () => {
    expect(isQuarterlyBackupDue(undefined, new Date("2026-10-18"))).toBe(true);
    expect(isQuarterlyBackupDue("2026-07-05T10:00:00.000Z", new Date("2026-10-18"))).toBe(true);
    expect(isQuarterlyBackupDue("2026-10-01T10:00:00.000Z", new Date("2026-10-18"))).toBe(false);
  });

  it("échéance = 1er jour du trimestre suivant", () => {
    const n1 = nextQuarterStart(new Date("2026-10-18T12:00:00"));
    expect([n1.getFullYear(), n1.getMonth() + 1, n1.getDate()]).toEqual([2027, 1, 1]);
    const n2 = nextQuarterStart(new Date("2026-02-10T12:00:00"));
    expect([n2.getFullYear(), n2.getMonth() + 1, n2.getDate()]).toEqual([2026, 4, 1]);
  });

  it("jours depuis sauvegarde", () => {
    expect(daysSinceBackup(undefined)).toBe(-1);
    expect(daysSinceBackup("2026-10-17T12:00:00.000Z", new Date("2026-10-18T12:00:00.000Z"))).toBe(1);
  });
});
