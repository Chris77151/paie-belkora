---
name: reglement-jours-travailles
description: Garantir la colonne jours travaillés dans l'état de règlement des salaires sur les 4 rendus. Utiliser dès que l'utilisateur dit colonne jours manquante, Nb jours absent, jours travaillés règlement, état de règlement sans jours, Reglement_Salaires sans jours, ou fournit un PDF Reglement_Salaires à contrôler. Verrouille modèle + écran + PDF + Excel + tests.
---

# Skill : État de règlement — colonne « Nb jours » garantie

Le PDF `Reglement_Salaires_firm_miya_2026-11 (12).pdf` (23 salariés, nov. 2026)
a été produit **sans colonne jours** : tableau nominatif
`N° / Matricule / Nom / N° CNSS / Mode / RIB / Net à payer / Avances / Net à régler`
et solde par mode sans jours. La source de vérité (`payroll-settlement.ts`)
porte pourtant `SettlementRow.days = PayslipInput.days_worked` figé à la
validation, avec totaux `byMode[].days` et `total.days`.

## Règle d'or

**`days_worked` figé du bulletin → 4 rendus identiques.**
Aucun recalcul, aucune valeur par défaut, aucun 26 constant :
`Math.max(0, sl.input.days_worked ?? 0)`.

## Check-list des 4 rendus (à vérifier à chaque touche)

1. **Modèle** (`src/lib/payroll-settlement.ts`) : `SettlementRow.days`,
   `SettlementModeTotal.days`, `total.days` = somme des lignes.
2. **Écran** (`src/pages/Payroll.tsx`, carte Règlement) : colonne `Nb jours`
   + total + colonne `Nb jours` du bloc solde par mode.
3. **PDF** (`src/lib/payroll-settlement-export.ts`, `buildSettlementPdf`) :
   en-tête nominatif contient `Nb jours`, `body` contient `String(r.days)`,
   `totalRow` contient `String(rep.total.days)` ; bloc solde : en-tête
   `Nb jours`, lignes `String(m.days)`.
4. **Excel** (`exportSettlementXlsx`) : en-tête `Nb jours`, lignes `r.days`,
   total `rep.total.days`, bloc solde `m.days`.

## Test verrou

`src/lib/payroll-settlement.test.ts` :
« jours travaillés : figés du bulletin, propagés lignes → modes → total »
avec 26 / 20 / 13 → virement 39, espèces 20, total 59.
Si ce test casse, ne jamais régénérer de PDF : corriger d'abord.

## Diagnostic d'un PDF suspect (comme le (12).pdf)

1. Extraire le texte (pypdf/fitz) : chercher `Nb jours` / `Jours`.
2. Absent → PDF produit par un build antérieur au correctif ou un export
   manuel : **régénérer depuis l'app** (volet Paie → période verrouillée →
   État de règlement PDF + Excel), jamais retoucher le PDF à la main.
3. Après régénération, contrôler : 23 lignes, total jours = somme des
   `days_worked` des bulletins validés, `byMode` jours + nets cohérents.

## Anti-patterns

- Mettre 26 partout « pour aller vite ».
- Ajouter la colonne à l'écran mais oublier PDF ou Excel.
- Recalculer les jours depuis le planning au lieu du bulletin figé.
- Retoucher le PDF incriminé au lieu de régénérer depuis les bulletins validés.
- Exclure un salarié sans CNSS du total jours sans l'exclure des lignes
  (règle : sans CNSS = exclu partout, bascule non-déclarés).

## Contrôle qualité avant de clore

- `npm test -- payroll-settlement` au vert (5 tests).
- `npm run build` sans erreur (`tsc -b && vite build`).
- Rebuild + redéploiement Vercel si le site distant n'affiche pas `Nb jours`.
- Régénérer le PDF nov. 2026 et vérifier la colonne `Nb jours` + total.
