---
name: effectifs-sans-ambiguite
description: Effectifs non déclarés justes — rattachement précis 1 salarié = 1 entité, zéro doublon inutile (audit + fusion auto), sortis du mois automatiques sans ambiguïté (PDF + Excel + consolidé groupe). Utiliser dès que l'utilisateur dit doublons salariés, salariés en double, effectif correct, rattachement entité, salariés licenciés, sortis du mois, liste des sortants, soldes de sortie, qui est parti, purge des effectifs, ou veut un rapport juste sans double compte — même sans dire « doublon ».
---

# Effectifs sans ambiguïté — rattachement précis, zéro doublon, sortis automatiques

## 1. Règle d'or : 1 salarié = 1 entité, jamais de fusion aveugle

Chaque fiche salarié porte UN `firm_id` (rattachement précis, jamais deviné) ;
chaque versement pointe un salarié existant DE LA MÊME entité (orphelin = affiché
tel quel + alerte, jamais réaffecté). L'appariement à l'import passe par
`ndMatchKey` (société + nom, placeholders « - »/« — » des prénoms seuls purgés :
« victor - » = « victor ») — jamais par un `norm` local ; un nom de famille
inconnu se stocke VIDE, jamais en placeholder (le placeholder cassait
l'appariement au passage suivant : N lignes « victor - / ND-KN1017-016 »).
`mergeDuplicateEmployees` (`src/lib/employee-dedupe.ts`, auto au chargement)
ne fusionne qu'au sein d'une même entité, même nom normalisé, SANS conflit
d'identité (matricule, CIN, CNSS, téléphone, e-mail pro, lien Odoo) — deux
homonymes distingués par leurs pièces ne fusionnent JAMAIS seuls. Filet
même-identifiant : des fiches au même id (recréation) se replient en une seule,
références intactes sans repointage ; id partagé par des fiches divergentes =
conflit, jamais supprimé. Références repointées avant suppression
(bulletins, congés, avances, versements, distributions…), idempotent.

## 2. Doublons prouvés absents (audit verrouillé, pas une opinion)

- **Intra-entité : 0** — les imports apparient par (société, nom normalisé) et la
  fusion auto ne trouve rien (`effectifs-integrite.test.ts`, chaîne complète).
- **Trans-entités : paies séparées validées, PAS des doublons** — un même humain
  payé par 2–3 entités sur la même quinzaine (ex. Sept Q2 : MIYA 33 + CHAKIR 17 +
  Pépinière 50 = 100 versements pour 50 humains) cumule des paies réellement
  versées ; le groupe total les additionne à raison. Ne JAMAIS fusionner entre
  entités (clés de fusion incluant `firm_id`).
- **Points de vigilance connus** : recréation décharge après suppression
  (garde `paymentsSkippedDecharge` côté Kenitra) ; tags Q incohérents au mois
  stocké (garde de cohérence dans `versementDansQuinzaine`).

## 3. Sortis automatiques, sans ambiguïté (licenciés, démissionnés, fins de mission)

Source unique `buildSorties(s, firmId, year, month)`
(`src/lib/non-declares-report.ts`) : une sortie n'existe que par `exit_date` +
`exit_reason` posés (jamais devinés — les 39 démissionnés Kenitra soldés à 0
sans date de   sortie NE sortent PAS, par construction). Chaque sorti porte
identité, matricule, date, motif, statut (déclaré → STC à calculer ; non
déclaré → solde intégral) et perçu du mois. Rendu automatique : section
« Sorties du mois » du rapport mensuel (PDF + feuille Excel), carte « 3 —
Sortis du mois » + feuille « Sorties » du consolidé groupe, ligne de couverture
`Sortis du mois : N salarié(s) dans M société(s)`.

## 4. Vérification avant de rendre

- [ ] `findDuplicateGroups` = 0 groupe intra-entité après chaîne complète ;
      0 versement orphelin ; chaque versement dans l'entité de son salarié.
- [ ] Sortis du mois = `exit_date` du mois uniquement ; perçu = somme des nets
      du mois ; aucun 39-démissionnés-sans-date dedans.
- [ ] `npx tsc --noEmit` vert ; `npm test -- --run` vert (cibles :
      effectifs-integrite, non-declares-report, consolidated-report,
      employee-dedupe, import-fiches-*) ; `npm run build` vert.

## 5. Cas de test (prompts réalistes)

1. « Y a-t-il des salariés en double ? Les effectifs du rapport sont-ils justes ? »
   Attendu : 0 doublon intra-entité prouvé, trans-entités expliqués comme paies
   séparées, chaque versement rattaché à son entité.
2. « Sors-moi les licenciés d'octobre, toutes sociétés, avec leurs soldes. »
   Attendu : carte + PDF + Excel « Sorties » (identité, entité, date, motif,
   statut, perçu), sans les démissionnés sans date.
3. « Un salarié apparaît deux fois dans la même entité, que faire ? »
   Attendu : diagnostic `findDuplicateGroups` (fusionnable vs conflit), fusion
   auto si sans conflit, arbitrage manuel sinon — jamais de suppression aveugle.
