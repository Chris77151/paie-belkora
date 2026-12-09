---
name: emargement-realite
description: Fiabilise les fiches d'émargement non déclarées selon le principe comptable de réalité — vrai payeur, période exacte, aucun double-compte inter-entités. Utiliser dès que l'utilisateur dit émargement, fiche d'émargement, preuve d'émargement, versement non déclaré, réalité comptable, vraie correspondance, bonne entité, période exacte, doublon entre sociétés, POUR ACQUIT, empreinte.
---

# Émargement — réalité comptable (Belkora, non déclarés)

## 1. Règle d'or : une réalité, un versement

Un humain = **un seul versement** par **période exacte** de fiche.
Le doublon type à traquer : la fiche Pépinière Q2 20/09–03/10/2026 (50 lignes,
41 748 DH) reprend **ligne à ligne** les 17 CHAKIR (19 906 DH) + les 33 MIYA
(21 842 DH) — mêmes noms normalisés, mêmes jours, mêmes montants.
Compter les trois, c'est compter 100 versements / 83 496 DH pour 50 humains /
41 748 DH réellement décaissés. C'est l'ambiguïté interdite (assertion
**réalité** + **réalité & droits** : les informations doivent concerner
l'entité qui a vraiment payé).

## 2. Vrai payeur (ordre strict, sans invention)

1. **POUR ACQUIT signé + empreinte** : l'entité nommée dans le cartouche
   « reçu en espèces de la société X » sur la page signée fait foi.
2. **Cohérence site** : CHAKIR = Kénitra, MIYA = Sidi Yahya, Pépinière Q1 =
   Kénitra. Une fiche Sidi Yahya qui inclut des ouvriers pointés à Kénitra
   (mêmes jours/montants) est une **consolidation de caisse**, pas un second
   paiement.
3. **Preuves fournies** : les 14 photos du 28-10-2026 couvrent Q1 complet (43)
   + Q2 CHAKIR (17) + Q2 MIYA (33), **sans** la fiche Pépinière Q2 50.
   La réalité prouvée = CHAKIR + MIYA. La fiche Pépinière Q2 reste en
   quarantaine tant qu'une preuve de paiement distinct (empreinte Pépinière
   pour les mêmes humains/montants) n'est pas produite.
4. En cas de conflit persistant : **ne pas trancher seul** — comptabiliser une
   seule fois, documenter l'autre comme « doublon en attente d'arbitrage »,
   avec noms, période exacte et montants.

## 3. Période exacte (jamais le libellé générique)

- Reprendre le libellé **tel quel** : `du 06/09/2026 au 19/09/2026` (Q1) et
  `du 20/09/2026 au 03/10/2026` (Q2). Ne jamais remplacer par Q1/Q2 civil.
- Rattachement : Q1 06–19/09 → **09/2026 Q1**, Q2 20/09–03/10 → **09/2026 Q2**
  (`QUINZAINES_REELLES`). La date de paiement (05/10/2026) **ne déplace pas**
  le rattachement : la fiche fait foi, pas la remise.
- Tag `quinzaine` + champ `periode` + `created_by = import-fiche-<REF>` sur
  chaque versement ; `backfillPeriodes` répare tout ancien mauvais mois.

## 4. Anti-double-compte (moteur, pas de discipline manuelle)

- Clé de doublon inter-entités : **nom normalisé (sans firm_id) + période
  exacte + brut + avance**. Même clé dans deux firmes = même travail,
  un seul versement conservé (le premier importé : CHAKIR/MIYA avant Pépinière
  dans `migrate`).
- L'import Pépinière Q2 (`ensureFicheEmargementPepiniere`) **ignore** toute
  ligne déjà payée ailleurs et compte `paymentsSkippedDuplicate` (par ligne,
  avec nom et montant en test). Idempotent : rejoué = 0 ajout.
- Ne jamais créer de salarié « doublon » pour porter un versement ignoré :
  même humain, même quinzaine = une seule fiche salarié active. Les néants
  (« aucun jour pointé ») ne créent **aucun** versement.
- Transport/attach (CHAKIR 4 892 DH) = **charges**, jamais de la paie.
- Avances : colonne « — » = 0, jamais deviné ; Aziz chlima 1 825 − 1 500 =
  325 net (seule avance Q2).

## 5. Totaux verrouillés (recomptés terme à terme, jamais saisis)

- Q1 06–19/09/2026, Kénitra : MIYA 34 → **34 620**, CHAKIR 3 → **4 825**,
  Pépinière 6 → **7 245**. Total Q1 : **43 versements, 46 690 DH** (avances 0).
- Q2 20/09–03/10/2026 : CHAKIR 17 → brut 21 406 / avances 1 500 / **net
  19 906**, MIYA 33 → **21 842** (avances 0). Total Q2 réel : **50
  versements, brut 43 248 / avances 1 500 / net 41 748**.
- Septembre 2026 non déclaré réel : **93 versements, brut 89 938 / avances
  1 500 / net 88 438**. Tout total à 83 496 / 100 versements en Q2 (ou
  125 186 / 143 en septembre) est un **double-compte avéré**.
- Anomalie à signaler, jamais corrigée : AZIZ CHLIMA Q1 12,0 j → 150 DH
  (12,50/j, pièce confirmée par photo) + victor/ayoub (taux implicites
  incohérents) → alerte sous-SMIG, pas de redressement manuel.

## 6. Vérification avant de rendre

- [ ] Chaque versement porte mois 09/2026, tag Q1/Q2, période exacte,
  mode espèces, source `import-fiche-*` ; aucun en 10/2026 pour ces fiches.
- [ ] Aucun sans-CNSS en paie normale ; immatriculé = versement ignoré
  (`paymentsSkippedDeclared`).
- [ ] `npx tsc --noEmit` vert ; `npm test -- --run` vert (cibles :
  non-declares, fiches Q1, fiches Q2, pepiniere, consolidated-report,
  effectifs-integrite, emargement-export) ; `npm run build` vert.
- [ ] Rapport : bloc déclaré (bulletins figés, mois entier) et bloc non
  déclaré (Q1/Q2 réelles, périodes exactes reprises telles quelles)
  **jamais additionnés** ; mention « suivi interne, SANS valeur
  CNSS/DAMANCOM/fiscale » sur chaque support ; couverture honnête
  (qui est dedans, qui est dehors et pourquoi) ; sortis du mois avec
  date/motif/statut.
