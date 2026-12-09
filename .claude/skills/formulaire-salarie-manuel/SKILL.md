---
name: formulaire-salarie-manuel
description: Formulaire manuel FR/AR de recueil salarié (papier + Excel) avec import analyse et alimentation de Belkora Paie RH. Utiliser des que l'utilisateur dit fiche salarie, formulaire vierge, recueillir les informations salaries, personnes a charge, gmail, importer un fichier rempli, alimenter l'application, Excel FR AR, fiche papier bilingue.
---

# Formulaire salarié manuel FR/AR — recueil, analyse, alimentation

## Quand déclencher
- « fiche salarié », « formulaire vierge », « recueillir les infos », « personnes à charge », « gmail / e-mails », « importer le fichier rempli », « alimenter l'appli », « Excel FR/AR », « fiche papier bilingue », « ayants droit ».

## Source unique (ne jamais dupliquer)
- Moteur : `src/lib/employee-manual-form.ts` — `MANUAL_COLUMNS` (31 colonnes FR/AR + translitération), `MANUAL_DEPENDENT_COLUMNS`, `parseManualFormRows`, `parseManualFormWorkbook`, `buildManualFormWorkbook`, `buildManualFormHtml`.
- Rendu : `src/lib/employee-form-export.ts` — `buildEmployeeFormPdf` (FR + translitération), `exportEmployeeFormXlsx` (4 feuilles), `previewManualFormHtml`.
- Types : `src/data/types.ts` — `Employee` (+ `personal_email`, `emergency_contact/phone`, `nationality`, `birth_place`, `gender`, `spouse_name`, `city`, `dependents_detail`), `EmployeeDependent`.
- UI : `src/pages/Employees.tsx` — boutons Fiche PDF / Excel FR/AR / Fiche HTML + import avec `ManualImportDialog`.
- Tests : `src/lib/employee-manual-form.test.ts` (8 tests).

## Les 3 rendus vierges (comportement imposé)
1. **Excel (référence de saisie)** : 4 feuilles NOTICE / SALARIES / PERSONNES_A_CHARGE / LISTS. Double en-tête FR (ligne 1) + AR script (ligne 2), freeze, filtres, 30 lignes vides. Bilingue intégral.
2. **HTML imprimable (référence papier bilingue)** : `buildManualFormHtml` — FR + AR RTL, police système arabe, `print → PDF navigateur` (seul moyen fidèle pour l'arabe).
3. **PDF jsPDF** : français + TRANSLITTÉRATION (`al-ism`, `tarikh at-tashdiy`, …). JAMAIS de script arabe en jsPDF (WinAnsi → glyphes parasites). Le PDF renvoie vers Excel/HTML pour l'arabe script. Ne pas « corriger » en injectant de l'arabe en jsPDF.

## Règles d'import (analyse avant écriture)
1. Lire avec `parseManualFormWorkbook(buf, { legalMonthlyHours, smigMonthlyMin, smagMonthlyMin })`.
2. Ligne vierge = TOUTES cellules vides → ignorée. Sinon : valider.
3. Obligatoires : `last_name`, `first_name`, `birth_date`, `hire_date`, `contract_type`, `monthly_salary`, `dependents` (0–6).
4. Formats : CNSS = 9 chiffres (`cnss-utils`), RIB = 24 chiffres, CIN = 1-2 lettres + 5-7 chiffres (warning), tél = 06/07XXXXXXXX ou +212 (warning), e-mails via `isValidEmail` (error), dates AAAA-MM-JJ ou JJ/MM/AAAA.
5. `monthly_salary` → `base_hourly_rate = salaire / monthly_hours` (round6). Alerte si < SMIG/SMAG mensuel.
6. CDD sans `contract_end` = warning. `dependents` ≠ lignes à charge = warning (compteur conservé).
7. Ayants droit rattachés par matricule OU nom trié insensible ordre/accents (`sortKey`). Orphelin = warning, jamais inventé.
8. Erreurs = ligne exclue de l'import. Warnings = importée. `mergeEmployees(cleanList)` (clés : `_odoo_id → matricule → CIN → homonyme unique). RIB jamais affiché en clair dans le rapport (`maskRib` côté Odoo, compteur seul ici).
9. Ne JAMAIS deviner : vide = absent. Ne JAMAIS écraser une donnée app par un vide.

## Mapping colonnes → Employee
matricule, last_name, first_name, birth_date, birth_place, nationality, gender(M/F), cin (upper, sans espaces), cnss_number (9 chiffres), marital_status, spouse_name, dependents (0-6), hire_date, contract_type, contract_end (si CDD), position, site, monthly_salary→base_hourly_rate, monthly_hours (défaut 191), seniority_bonus (oui/non), cnss_exemption (droit commun/stage→totale/patronale), payment_mode, bank_rib (24 chiffres), phone, personal_email (gmail secours, jamais bulletins), work_email (bulletins PDF), address, city, emergency_contact, emergency_phone, hazardous_site. Détail → `dependents_detail[]` {full_name, link, birth_date, fiscally_dependent}.

## Distinguer les 2 e-mails (erreur fréquente)
- `personal_email` = personnel (souvent Gmail), secours uniquement.
- `work_email` = professionnel, SEUL canal d'envoi des bulletins. Alerter si identiques, si invalides (error), suggérer correction domaine (`suggestDomainCorrection`) sans écraser.

## Checklist qualité avant de rendre
- [ ] `npm test -- --run src/lib/employee-manual-form.test.ts` vert (8/8).
- [ ] `npx tsc -b` vert.
- [ ] Excel vierge : 4 feuilles, double en-tête FR/AR, 30 lignes vides, NOTICE avec mention 09-08 FR/AR.
- [ ] HTML : `dir=rtl`, `lang=ar`, script arabe visible, mention 09-08 FR/AR.
- [ ] PDF : translitération seule, renvoi Excel/HTML, 6 lignes ayants droit, signatures.
- [ ] Import testé : 1 valide + ayants droit rattachés, 1 en erreur exclue, rapport FR (stats + erreurs + alertes + aperçu).
- [ ] Fiche salarié affiche `personal_email`, urgence, nationalité, lieu, sexe, ville, conjoint + bloc ayants droit.
- [ ] Aucune donnée personnelle dans les exports vierges, aucun taux en dur (SMIG/SMAG via `params.ts`).

## Pièges (vécus)
- jsPDF + arabe = corruption : ne pas céder à « mets l'arabe dans le PDF ».
- Nom composé (« EL FASSI Yasmine ») : ne pas splitter naïvement ; utiliser `sortKey`.
- Ligne sans nom mais remplie : ne pas l'ignorer silencieusement (c'est une erreur à signaler).
- `dependents` compteur ≠ détail : warning, pas error ; le compteur paie fait foi.
- Doublons : matricule/CIN/nom déjà vus = warning (homonyme possible), pas blocage.
