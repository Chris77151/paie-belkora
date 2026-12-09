import { describe, expect, it } from "vitest";
import {
  detectTrueEntity, findPaidElsewhere, firmKeywords, resolveRowFirm,
  type FirmRef,
} from "./entity-detect";

const FIRMS: FirmRef[] = [
  { id: "firm_miya", name: "MIYA BELKORA DESIGN SARL AU", city: "Témara" },
  { id: "firm_chakir", name: "BELKORA CHAKIR", city: "Kénitra" },
  { id: "firm_pep", name: "PEPINIERE BELKORA", city: "Rabat" },
];

describe("entity-detect — la vraie entité, jamais devinée", () => {
  it("mots-clés distinctifs par entité (vides exclus)", () => {
    expect(firmKeywords(FIRMS[0])).toContain("miya");
    expect(firmKeywords(FIRMS[0])).not.toContain("belkora");
    expect(firmKeywords(FIRMS[1])).toContain("chakir");
    expect(firmKeywords(FIRMS[2])).toContain("pepiniere");
  });

  it("cartouche POUR ACQUIT = preuve forte", () => {
    const d = detectTrueEntity({
      fileName: "fiche.pdf",
      headerLines: ["POUR ACQUIT. Les salariés reconnaissent avoir reçu en espèces de la société MIYA BELKORA DESIGN la somme portée"],
      firms: FIRMS,
    });
    expect(d).toMatchObject({ firmId: "firm_miya", confidence: "forte" });
    expect(d.signaux[0].label).toMatch(/cartouche/);
  });

  it("« payée par X » = preuve forte", () => {
    const d = detectTrueEntity({
      fileName: "fiche.pdf",
      headerLines: ["note : avance Aziz chlima 1 500 payée par Miya par virement"],
      firms: FIRMS,
    });
    expect(d).toMatchObject({ firmId: "firm_miya", confidence: "forte" });
  });

  it("nom de fichier MBD + sections par miya = MIYA (moyenne)", () => {
    const d = detectTrueEntity({
      fileName: "Fiche-emargement-MBD-KENITRA-QZ-2026-18-du-06-09-au-19-09-2026.pdf",
      headerLines: ["Fiche de paie Belkora kenitra", "par miya production", "Chantier Kénitra"],
      firms: FIRMS,
    });
    expect(d.firmId).toBe("firm_miya");
    expect(d.confidence).toBe("moyenne");
  });

  it("lieu seul ne tranche jamais seul : Kénitra sans autre signal reste faible", () => {
    const d = detectTrueEntity({
      fileName: "pointage.pdf",
      headerLines: ["Fiche de paie Belkora kenitra 2026", "DATE QUINZAINE: DU: 4/10/2026 AU: 17/10/2026"],
      firms: FIRMS,
    });
    // Convention Belkora (CHAKIR = Kénitra) : signal faible, jamais fort.
    expect(d).toMatchObject({ firmId: "firm_chakir", confidence: "faible" });
  });

  it("Sidi Yahya → MIYA (convention documentée, faible)", () => {
    const d = detectTrueEntity({
      fileName: "Fiche_Emargement_20-09-2026_03-10-2026.pdf",
      headerLines: ["Travaux exterieur - Sidi Yahya", "Lieu Sidi Yahya"],
      firms: FIRMS,
    });
    expect(d).toMatchObject({ firmId: "firm_miya", confidence: "faible" });
  });

  it("forte prime sur moyenne, conflit documenté (titre CHAKIR + payée par MIYA)", () => {
    const d = detectTrueEntity({
      fileName: "fiche.pdf",
      headerLines: [
        "Fiche de paie Belkora kenitra (titre CHAKIR)",
        "note : avance payée par Miya par virement",
      ],
      firms: FIRMS,
    });
    // Une seule forte (Miya, cartouche) contre une moyenne (Chakir, titre) :
    // la forte gagne, mais les deux signaux restent listés pour arbitrage.
    expect(d).toMatchObject({ firmId: "firm_miya", confidence: "forte" });
    expect(new Set(d.signaux.map((s) => s.firmId))).toEqual(new Set(["firm_miya", "firm_chakir"]));
  });

  it("vrai conflit fort/fort = null (cas Kenitra : titre CHAKIR + payée par MIYA)", () => {
    const d = detectTrueEntity({
      fileName: "fiche.pdf",
      headerLines: [
        "reçu en espèces de la société BELKORA CHAKIR la somme portée",
        "avance payée par Miya par virement",
      ],
      firms: FIRMS,
    });
    expect(d.firmId).toBeNull();
    expect(d.confidence).toBe("nulle");
  });

  it("aucun signal = nulle (choix manuel, jamais deviné)", () => {
    const d = detectTrueEntity({ fileName: "export.csv", headerLines: ["Nom,Jours,Montant"], firms: FIRMS });
    expect(d).toMatchObject({ firmId: null, confidence: "nulle" });
  });

  it("sans entités = nulle", () => {
    expect(detectTrueEntity({ fileName: "x.pdf", headerLines: ["MIYA"], firms: [] }).firmId).toBeNull();
  });
});

describe("resolveRowFirm — répartition ligne par ligne (fiche 18-31/10/2026)", () => {
  const EMPS = [
    { id: "e1", firm_id: "firm_chakir", first_name: "RACHID", last_name: "CHALH" },
    { id: "e2", firm_id: "firm_miya", first_name: "hassan", last_name: "neaija" },
    { id: "e3", firm_id: "firm_chakir", first_name: "hassan", last_name: "neaija" },
  ];
  const base = {
    firms: FIRMS, fallbackFirmId: "firm_chakir", notes: [] as string[],
  };

  it("salarié connu suit son entité (jamais déplacé)", () => {
    expect(resolveRowFirm({ ...base, rowName: "RACHID CHALH", employees: EMPS }))
      .toMatchObject({ firmId: "firm_chakir", reason: "salarie-existant" });
    expect(resolveRowFirm({
      ...base, rowName: "sou fi ane kadiri", fallbackFirmId: "firm_miya",
      employees: [{ id: "e9", firm_id: "firm_miya", first_name: "soufiane", last_name: "kadiri" }],
    })).toMatchObject({ firmId: "firm_miya", reason: "salarie-existant" });
  });

  it("note « payée par mya » (coquille) prime sur l'appartenance", () => {
    expect(resolveRowFirm({
      ...base, rowName: "Aziz chlima",
      notes: ["1500 aziz chlima payée par mya par vireme"],
      employees: [{ id: "e7", firm_id: "firm_chakir", first_name: "Aziz", last_name: "chlima" }],
    })).toMatchObject({ firmId: "firm_miya", reason: "note-fiche" });
  });

  it("note visant un autre salarié ne détourne pas la ligne", () => {
    expect(resolveRowFirm({
      ...base, rowName: "RACHID CHALH",
      notes: ["1500 aziz chlima payée par mya par vireme"],
      employees: EMPS,
    })).toMatchObject({ firmId: "firm_chakir", reason: "salarie-existant" });
  });

  it("homonyme multi-entités = repli + ambiguïté signalée (jamais deviné)", () => {
    const r = resolveRowFirm({ ...base, rowName: "hassan neaija", employees: EMPS });
    expect(r.reason).toBe("ambiguite-homonyme");
    expect(r.firmId).toBe("firm_chakir");
    expect(new Set(r.candidats)).toEqual(new Set(["firm_miya", "firm_chakir"]));
  });

  it("inconnu = entité par défaut (création)", () => {
    expect(resolveRowFirm({ ...base, rowName: "Nouveau Ouvrier", employees: EMPS }))
      .toMatchObject({ firmId: "firm_chakir", reason: "repli-entite" });
  });
});

describe("findPaidElsewhere — un humain = un versement", () => {
  const employees = [
    { id: "e1", firm_id: "firm_chakir", first_name: "Rachid", last_name: "Chalh" },
    { id: "e2", firm_id: "firm_miya", first_name: "Rachid", last_name: "Chalh" },
  ];
  const payments = [
    { firm_id: "firm_chakir", employee_id: "e1", periode: "du 04/10/2026 au 17/10/2026", brut_verse: 1975, avance_deduite: 0 },
  ];
  const names = (id: string): string =>
    ({ firm_chakir: "BELKORA CHAKIR", firm_miya: "MIYA", firm_pep: "Pépinière" })[id] ?? id;

  it("même humain + même période + mêmes montants ailleurs = doublon", () => {
    expect(findPaidElsewhere({
      name: "RACHID CHALH", periode: "du 04/10/2026 au 17/10/2026", brut: 1975, avance: 0,
      excludeFirmId: "firm_miya", payments, employees, firmNameOf: names,
    })).toMatchObject({ firmId: "firm_chakir" });
  });

  it("montant différent = pas un doublon (travail différent)", () => {
    expect(findPaidElsewhere({
      name: "RACHID CHALH", periode: "du 04/10/2026 au 17/10/2026", brut: 1500, avance: 0,
      excludeFirmId: "firm_miya", payments, employees, firmNameOf: names,
    })).toBeNull();
  });

  it("période différente = pas un doublon", () => {
    expect(findPaidElsewhere({
      name: "RACHID CHALH", periode: "du 06/09/2026 au 19/09/2026", brut: 1975, avance: 0,
      excludeFirmId: "firm_miya", payments, employees, firmNameOf: names,
    })).toBeNull();
  });

  it("même entité exclue (c'est l'anti-doublon interne qui s'en charge)", () => {
    expect(findPaidElsewhere({
      name: "Rachid Chalh", periode: "du 04/10/2026 au 17/10/2026", brut: 1975, avance: 0,
      excludeFirmId: "firm_chakir", payments, employees, firmNameOf: names,
    })).toBeNull();
  });

  it("insensible casse/accents/ordre", () => {
    expect(findPaidElsewhere({
      name: "chalh rachid", periode: "du 04/10/2026 au 17/10/2026", brut: 1975, avance: 0,
      excludeFirmId: "firm_miya", payments, employees, firmNameOf: names,
    })).toMatchObject({ firmId: "firm_chakir" });
  });
});
