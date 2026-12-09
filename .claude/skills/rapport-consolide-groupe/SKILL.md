---
name: rapport-consolide-groupe
description: Rapport consolidé de paie du GROUPE Belkora (toutes sociétés) — synthèse mensuelle ou par quinzaine, PDF + Excel, sans ambiguïté. Utiliser dès que l'utilisateur dit rapport consolidé, consolide groupe, synthèse groupe, paie des 3 entreprises, total des 3 sociétés, bilan groupe du mois, consolider la paie, comparatif sociétés, masse salariale groupe, quinzaine consolidée, ou veut un export pertinent, synthétique et sans surcharge de la paie multi-sociétés — même sans dire « consolidé ».
---

# Rapport consolidé groupe — synthétique, pertinent, sans ambiguïté

## 1. Règle d'or : un seul point de vérité, deux blocs étanches

`buildConsolidatedReport(s, firms, year, month, fortnight, issuedOn)`
(`src/lib/consolidated-report.ts`, moteur PUR + 10 tests) assemble TOUT depuis
l'état ; l'Excel (`exportConsolidatedXlsx`, NOTICE/Synthese/NonDeclares/Sorties/Annexes) et le
PDF paysage (`exportConsolidatedPdf`, socle `pdf-kit`, 4 blocs dont l'annexe preuves) ne font que mettre en
forme. Ne jamais recalculer un total ailleurs, ne jamais saisir un chiffre à
la main dans un export.

Deux blocs, JAMAIS additionnés entre eux (un « grand total » mélangerait une
paie déclarée opposable avec un suivi interne — c'est l'ambiguïté interdite) :
- **Bloc 1 — paie déclarée (mois entier)** : bulletins RÉELLEMENT figés
  (`result != null` sur période validée/déclarée/payée — même convention que le
  livre de paie et l'état IR 9421). Société sans période validée = ligne
  « exclue » à zéro avec motif en clair, jamais extrapolée, jamais masquée.
- **Bloc 2 — versements non déclarés (mois, Q1 ou Q2 réelles)** : réutilise
  `paymentsOfNonDeclares` + `totalsOf` + `versementDansQuinzaine` (référentiel
  `QUINZAINES_REELLES` : 09/Q1 = 06–19/09, 09/Q2 = 20/09–03/10, 10/Q1 = 04–17/10,
  10/Q2 = 18–31/10 ; civil en repli hors référentiel) — aucune logique dupliquée.
  Mention systématique : suivi interne, SANS valeur CNSS / DAMANCOM / fiscale.

## 2. Contenu obligatoire du rapport (synthétique : une ligne par société)

- **Couverture** : ligne honnête — qui est dedans, qui est dehors et pourquoi
  (`coverageLine`) ; en périmètre Q1/Q2, la paie déclarée reste au mois entier
  avec la mention explicite (les bulletins sont mensuels — les découper par
  quinzaine serait une invention).
- **Bloc 1** : Société, statut période, effectif, brut, exonérations (= brut −
  SBI), SBI, CNSS sal., AMO sal., IR, net à payer, coût employeur + total des
  seules incluses (identité verrouillée par test : total = somme des lignes).
- **Bloc 2** : Société, effectif payé dans le périmètre, versements, brut,
  avances, net + total interne + périodes exactes des fiches reprises telles
  quelles (`exactPeriodeLabel`).
- **Volet applicatif** : page `/consolide` (groupe Pilotage) — sélecteurs
  année/mois/quinzaine, 4 KPI, 2 tableaux, boutons Excel + PDF. Périmètre
  sociétés restreint au rattachement du compte ; exports autorisés en lecture
  seule (aucune écriture sur ce volet).

## 3. Anti-ambiguïté et anti-surcharge

- Chaque montant déclaré est le bulletin figé, jamais recalculé ; chaque
  versement est tracé (`paymentsOfNonDeclares`, processus non-déclarés à ce jour).
- Période sans bulletin figé = « exclue » affichée, pas un zéro silencieux ;
  mois sans versement = ligne à zéro, pas d'absence masquée.
- Pas de colonnes « pour info » hors pont brut → net → coût ; pas de détail
  nominatif dans le consolidé (le nominatif vit dans le livre de paie et le
  rapport mensuel ND par société).
- Titres centralisés (`DOC_TITLES.consolide`), nom de fichier
  `Consolide_Groupe_AAAA-MM[_Q1].pdf/xlsx`, en-tête « Groupe » neutre
  (palette Miya par défaut — jamais la couleur d'une seule société).

## 4. Vérification avant de rendre

- [ ] Total déclaré = somme des lignes incluses, au centime ; pont
      brut − exonérations = SBI et net − avances = net final sur chaque ligne.
- [ ] Aucune société masquée ; aucun chiffre inventé ou extrapolé ; horloge en
      paramètre (`issuedOn`), déterminisme vérifié.
- [ ] `npx tsc --noEmit` vert ; `npm test -- --run` vert (cibles :
      consolidated-report, consolidated-report-export, non-declares,
      payroll-book) ; `npm run build` vert.

## 5. Cas de test (prompts réalistes)

1. « Sors-moi le consolidé d'octobre 2026 pour les 3 sociétés, en Excel —
   je veux voir en une page qui a validé et les totaux. »
   Attendu : classeur NOTICE/Synthese/NonDeclares/Sorties/Annexes, sociétés non validées
   marquées exclues avec motif, totaux = somme des incluses.
2. « La Q1 d'octobre en non déclaré, toutes sociétés : combien versé, et
   quelles périodes exactes ? »
   Attendu : seuls les versements de la Q1 réelle (04–17/10/2026),
   périodes exactes reprises telles quelles, mention interne sans valeur CNSS.
3. « Compare le coût employeur déclaré par société sur septembre, PDF propre
   pour la direction. »
   Attendu : PDF paysage, un tableau déclaré avec colonne coût employeur +
   total, couverture explicite, aucune donnée nominative.
