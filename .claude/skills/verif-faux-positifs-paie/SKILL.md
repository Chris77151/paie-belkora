---
name: verif-faux-positifs-paie
description: Vérifie et corrige les faux positifs de paie Belkora — jours travaillés vs fiche pointage par entité/section, et annexes preuves jointes aux rapports à exporter. Utiliser dès que l'utilisateur dit faux positif, incohérence jours, jours saisis vs pointage, total jours ne colle pas, anomalie jours, taux journalier bizarre, case journalière prise pour total, annexe manquante, preuve non jointe, rapport sans annexe, corrige les faux positifs, qualité paie, audit jours, ou veut prouver que chaque jour saisi égale le TOT de la fiche.
---

# Verif faux-positifs paie — jours vs pointage + annexes (Belkora)

Moteur : `src/lib/jours-anomalies.ts` (PUR + tests) + `src/lib/report-annexes.ts`
(octobre corrigé) + `src/lib/consolidated-report-export.ts` (annexes du mois).
Ce skill ne corrige JAMAIS un montant ou un jour transcrit : la fiche fait foi.
Il corrige le CONTRÔLE (seuils par entité/section) et le RAPPORT (annexe du mois).

## 1. Correspondances par entité/section (ne jamais appliquer un seuil unique)

- Base : H 125 / F 80 (`TAUX_JOUR_GRILLE` = 80/125/135/150/200).
- GOTION (`par miya gotion`) : H 135 / F 125 (prouvé : benacher 11,4j→1539,
  HANANE 10,8j→1350). Un contrôle à 125 seul y fabrique des faux positifs.
- MBD Q1 06–19/09 : montants avec HS/bonus fondus (193,18 / 162,5 / 177,08) —
  dans [50,300] donc plausibles, hors grille donc faux-positif, jamais anomalie.
- Décharge REMIS prime sur pointage DÛ : victor 225→1010 (taux 33→148,5),
  Aziz 2625→2820. L'écart pointage vs saisi est un CORRECTIF, pas une erreur.

## 2. Verdicts (4, pas 2)

- `ok` : taux à ±5 de la grille applicable.
- `faux-positif` : taux dans [50,300] mais hors grille ±5 (bonus/HS, arrondi,
  taux chantier). Vérifier sur photo, ne pas bloquer, ne pas redresser.
- `anomalie` : jours null/≤0/>31 ou taux hors [50,300] (signature confusion
  case journalière/total, ex. 1475/1,2=1229). Vérifier sur fiche, jamais auto.
- `anomalie-documentee` : les 3 fidèles aux fiches, jamais redressées —
  `kenitra0417::victor` (6,8j→225), `mbdQ1::aziz chlima` (12j→150, 12,5/j),
  `decharge::ayman shaimat` (jours illisibles→null, 200 DH). Sous-SMIG à
  signaler, pas à corriger.

Corpus verrouillé : 270 lignes (pointage 108 + décharge 69 + Q1 43 + Q2 50) =
0 anomalie brute, 3 documentées, 12 faux-positifs (7 MBD + 5 Kenitra/décharge
bonus), 255 ok. Tout autre chiffre = dérive, faire échouer.

## 3. Comparer saisi vs pointage comme preuve (par salarié)

`comparerPointageSaisi(pointage, saisi)` : TOT de la fiche fait foi, jamais
recompté depuis les journaliers. Écart = correctif décharge (REMIS prime),
jamais erreur de saisie. Exemples : RACHID 15,8→15,0, Brahim gni 21→20,6,
Aziz 21→21,6j/2625→2820, victor brut seul 225→1010 (mêmes jours).

## 4. Annexes jointes aux rapports à exporter (chercher le mois, pas septembre en dur)

- Septembre : `PREUVES_SEPT2026` (6 fiches, 5 comptées + Pépinière Q2 à 0,
  50 doublons ignorés) → totaux 93/89938/1500/88438.
- Octobre : `PREUVES_OCT2026` (pointage DÛ 108 + décharge REMIS 69) →
  total CORRIGÉ `OCT2026_CORRIGE_TOTAUX` = 108/111054,5/29770/81284,5
  (69 REMIS 87184,5/5900 + 39 soldés 23870/23870/0). Jamais 108+69=177.
- `preuvesPourMois(y,m)` + `totauxAnnexeMois(y,m)` : le consolidé Excel
  (feuille Annexes) et PDF (bloc 4) suivent le MOIS du rapport. Septembre en
  dur dans un rapport d'octobre = bug avéré (test verrouille les deux mois).
- Mensuel ND : `preuvesAnnexe()` (registre 8 PDF `public/preuves/` + scans
  `emargement_signee` archivés, SHA-256) en feuille Preuves + section PDF.

## 5. Exécution qualité (ordre strict)

1. `npm test -- --run src/lib/jours-anomalies.test.ts src/lib/report-annexes.test.ts src/lib/consolidated-report-export.test.ts` vert.
2. `npm test` complet vert (872+ tests : 7 jours-anomalies, 5 annexes, 3 consolidé-export).
3. `npx tsc --noEmit` vert (via `npm run build` : `tsc -b && vite build`).
4. `npm run build` vert → `dist/` frais = version à déployer (Vercel : dernier
   READY `paie-pepinierebelkora-8gslvggbz…`, les ERROR suivants = `fetch failed`
   réseau, pas code).
5. Rapport : par entité (MIYA/CHAKIR/Pépinière), par fiche (Q1/Q2/octobre),
   jours saisis vs TOT preuve, taux implicite + verdict, annexes jointes
   (Excel + PDF), 3 risques + 3 recommandations.

## 6. Anti-patterns

- Corriger un jour ou un montant transcrit pour « faire coller » au taux.
- Appliquer H125 partout (casse gotion F125, fabrique des faux positifs).
- Additionner pointage + décharge (177 versements) ou Pépinière Q2 + CHAKIR/MIYA (100).
- Figer septembre en dur dans l'annexe d'octobre.
- Classer AZIZ/victor/ayman en « erreur à redresser » (ce sont des preuves).
- Inventer une période, un taux, une photo, un SHA-256.

## 7. Super-prompt réutilisable

```xml
<role>Expert paie marocaine Belkora, anti-hallucination : fiche fait foi, zéro invention.</role>
<objective>Auditer jours saisis vs TOT pointage par entité/section et prouver que les annexes sont jointes aux rapports à exporter, en corrigeant les faux positifs sans toucher aux transcriptions.</objective>
<context>App Belkora Paie & RH. Grille 80/125/135/150/200 ; gotion H135/F125 ; MBD Q1 bonus fondus ; décharge REMIS prime (victor 225→1010). Corpus 270 = 0 anomalie + 3 documentées + 12 faux-positifs. Septembre 93/88438, octobre corrigé 108/81284,5. Doublons interdits (Pépinière Q2 50, pointage+décharge 177).</context>
<inputs><data>Fiches *_ROWS (jours, montants, sections)</data><data>Versements app (jours saisis)</data><data>Rapports consolidé + mensuel ND (Excel/PDF)</data></inputs>
<process>1. Classer chaque ligne (ok/faux-positif/anomalie/documentée) avec taux attendu par section. 2. Comparer saisi vs TOT par salarié (écart = correctif décharge). 3. Vérifier annexes du MOIS jointes en Excel + PDF. 4. Ne corriger que le contrôle et le rapport, jamais la transcription. 5. Verrouiller par tests + build.</process>
<output_format>- Tableau par entité/fiche : salarié | jours saisis | TOT preuve | taux | verdict | explication. - Annexes : mois | fiches jointes | totaux | Excel+PDF OK. - 3 risques + 3 recommandations. - Commandes + résultats (tests, tsc, build).</output_format>
<constraints>- Ne jamais inventer jour, montant, taux, période, photo, SHA. - Fiche fait foi ; REMIS prime sur DÛ ; consolidation à 0. - Français accentué, montants DH à 2 décimales.</constraints>
```

**Notes par modèle** : Claude = `<role>` en system ; GPT = `response_format=json` si tableau attendu ; Gemini = systemInstruction + « step-back » sur les 4 verdicts avant application.

## Fichiers source de vérité

- `src/lib/jours-anomalies.ts` (+ `.test.ts`, 7 tests) — verdicts, correspondances, comparaison pointage/saisi.
- `src/lib/pointage-kenitra.ts` (`TAUX_JOUR_GRILLE`, `joursTauxSuspect`) + `src/lib/jours-coherence.test.ts` (270 lignes, 3 exceptions).
- `src/lib/import-fiche-*.ts` + `src/lib/import-decharge-04-17-oct.ts` (REMIS prime) + `src/lib/import-fiche-kenitra-04-17-oct.ts` (108 DÛ).
- `src/lib/report-annexes.ts` (+ `.test.ts`, 5 tests) — septembre + octobre corrigé, `preuvesPourMois`, `totauxAnnexeMois`.
- `src/lib/consolidated-report-export.ts` (+ `.test.ts`, 3 tests) — Annexes + bloc 4 du mois.
- `src/lib/report-preuves.ts` (registre 8 PDF) + `src/lib/non-declares-report.ts` (Preuves mensuelles).
