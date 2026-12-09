---
name: rapport-paie-non-declares
description: Rapport mensuel complet de la paie des salariés non déclarés Belkora — synthèse, versements tracés, journal de caisse, écarts mis en avant, sorties (STC si déclaré, action écrite sinon). Utiliser dès que l'utilisateur dit rapport mensuel non déclarés, export paie non déclarés, bilan du mois, versements du mois, rapprochement du mois, écarts du mois, sorties du mois, ou veut un export pertinent, réel et sans ambiguïté de la paie non déclarée.
---

# Rapport mensuel paie non déclarée — exhaustif, réel, sans ambiguïté

## 1. Règle d'or : un seul point de vérité

`buildMonthlyReport(s, firmId, year, month)` (`src/lib/non-declares-report.ts`)
assemble TOUT depuis l'état ; l'Excel multi-onglets (`exportMonthlyReportXlsx`)
et le PDF (`exportMonthlyReportPdf`, socle `pdf-kit`) ne font que mettre en
forme. Ne jamais recalculer un total ailleurs, ne jamais saisir un chiffre à
la main dans un export.

## 2. Contenu obligatoire du rapport (rien d'inventé, rien de masqué)

- **Synthèse** : effectif ND, brut/avances/net détaillé, mises scannées +
  constatées, versés agrégés (détail en attente), reliquat signé, équilibre.
- **Versements** : salarié, matricule, CIN, jours, brut, avance, net, mode,
  quinzaine, période fiche EXACTE, source (fiche/import/saisie), solde de
  licenciement le cas échéant. Orphelin = affiché tel quel + alerte, jamais
  rattaché au hasard. Jours inconnus = 0 + note, jamais 26 par défaut.
- **Caisse** : journal daté (alimentations, compléments, transferts Wafacash,
  frais, reliquats, remboursements) ; montant inconnu = `[À COMPLÉTER]`,
  exclu des totaux, solde bloqué tant qu'il en manque un.
- **Écarts** : reliquat calculé (signé +/−) + écarts documentés du dossier
  (frais hors paie, compléments vérifiés, reliquats chez un tiers à justifier).
  Toujours RENDUS GROUPÉS par famille (`groupEcarts` : À traiter → En attente
  → Charges hors paie → Constats vérifiés), chacun avec son calcul (`detail`)
  et son action explicite (`action`) — jamais en liste plate et ambiguë.
- **Sorties du mois** : date + motif + statut CNSS. Déclaré = STC chiffré via
  `computeStc` (hypothèses affichées : catégorie, jours, congés, préavis ;
  validation expert-comptable + juriste avant versement). Non déclaré =
  solde intégral tracé + conduite écrite (attestation de fin de mission,
  preuve conservée, aucun STC social/fiscal, juriste si litige).
- **Alertes** : hors-périmètre (supprimé/immatriculé depuis, total chiffré),
  sans quinzaine ni période (mois entier uniquement), montants à compléter,
  agrégés en attente de détail, licenciements du mois.
- **Mention légale** sur chaque support : suivi interne, SANS valeur
  CNSS / DAMANCOM / fiscale.

## 3. Anti-hallucination et anti-ambiguïté

- Chaque montant est tracé à sa source (`created_by` : fiche, import,
  saisie manuelle) ; `versementSource()` nomme la source en clair.
- Périodes exactes des fiches reprises telles quelles (`periode`), jamais
  remplacées par un libellé de quinzaine ; filtre dynamique `periodOptionsFor`
  construit depuis les versements du mois (périodes exactes d'abord,
  Q1/Q2 réelles du mois en repli, `versementDansPeriode`).
- Quinzaines RÉELLES (`QUINZAINES_REELLES`, jamais civiles) : 09/Q1 = 06–19/09,
  09/Q2 = 20/09–03/10, 10/Q1 = 04–17/10, 10/Q2 = 18–31/10/2026. Ex. Kenitra
  04–17/10 = Q1 d'octobre et elle seule ; la fiche 20/09–03/10 = Q2 de septembre.
  Versement sans tag ni période lisible = mois entier uniquement.
- Versements agrégés déclarés par le payeur : comptés UNE fois dans le
  rapprochement, jamais re-saisis par salarié (anti-double-compte).
- Frais (ex. Wafacash) = charge, jamais du salaire ; reliquat = à justifier,
  pas un versement.
- Sorties : `exit_date` + `exit_reason` posés une fois, idempotents ;
  licencié non déclaré = `is_active: false` + solde tracé, pas de STC.

## 4. Vérification avant de rendre

- [ ] Chaque total recompté à la main et tracé à sa source.
- [ ] Aucune donnée identificatrice ni aucun montant inventé ; vides et
      inconnus explicites ([À COMPLÉTER], pointillés, notes de source).
- [ ] `npx tsc -b` vert ; `npm test -- --run` vert (cibles : report, caisse,
      non-declares, caisses d'octobre) ; `npm run build` vert ; déploiement
      vérifié en ligne.
