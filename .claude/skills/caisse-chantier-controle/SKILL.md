---
name: caisse-chantier-controle
description: Bilan de caisse d'un mois de chantier Belkora — journal des mouvements (alimentations, compléments, transferts Wafacash, frais, reliquats), rapprochement mis à disposition vs versé, écarts mis en avant, sorties de personnel (STC si déclaré, action écrite sinon). Utiliser dès que l'utilisateur dit bilan de caisse, mouvements de caisse, alimentation, complément de caisse, Wafacash, reliquat, rapprochement, écart de caisse, versement agrégé, licenciés payés en espèces, 2e quinzaine, ou donne des montants de chantier à intégrer.
---

# Bilan de caisse chantier — pertinent, complet, sans invention

## 0. Pointage (dû) vs décharge (remis) — le remis prime, sans rien perdre

Une fiche de pointage donne des montants DUS ; la décharge de remise d'espèces
de la même quinzaine donne les montants REMIS (jours, bruts, avances nouvelles).
À montants divergents, le versement est CORRIGÉ vers le remis (`import-decharge-*`,
traçabilité pointage → décharge dans la note, écart pointé), jamais l'inverse ;
une saisie manuelle postérieure est préservée (marqueur en note, rejeu sans écrasement).
Le non salarial d'une décharge (transports, libellés obscurs) part au journal de
caisse en charges (hors paie), jamais en versements. Les démissionnés déjà soldés
(reste nul) ne sont ni repayés ni réimportés. Toute divergence de la source
(effectif annoncé vs lignes lues, sous-total faux) est signalée en écart,
jamais comblée par invention.

## 1. Comprendre avant d'écrire (obligatoire)

Distinguer 4 natures, jamais mélangées :
- **Versement par salarié** (`NonDeclarePayment`) : net remis à UNE personne, avec quinzaine et note de source.
- **Mouvement de fonds** (`CashMovement`) : alimentation, complément de caisse, transfert (Wafacash…), frais, reliquat, remboursement, versé agrégé (détail en attente).
- **Preuve scannée** (`PayrollAttachment`) : fiche signée, mise à disposition.
- **Sortie du personnel** (`exit_date` + `exit_reason`) : licenciement ou non, déclaré ou non.

Vérifier chaque total à la main avant d'intégrer (ex. 62 000 + 14 995 = 32 100 + 44 895 ;
21 700 − 21 659,50 = 40,50 ; 21 870,09 − 21 700 = 170,09). Un écart calculé faux
vaut rejet du dossier entier.

## 2. Règles d'or (mêmes que l'app, non négociables)

- **Un dirham = un seul endroit.** Un versement détaillé n'est JAMAIS re-saisi en
  agrégat ; un agrégat déclaré (`versement_agrege`) porte « détail à importer »
  et reste EXCLU des totaux par salarié.
- **Montant inconnu = `null` ([À COMPLÉTER]), jamais 0.** Les totaux ignorent les
  `null` et le solde se bloque (`null`) tant qu'un montant manque — un 0
  inventé équilibrerait faussement le rapprochement.
- **Aucune donnée identificatrice inventée** : nom, CIN, CNSS, jours non transmis
  → pointillés/vide + note de source, jamais devinés. Jours inconnus = 0 + note,
  jamais 26 par défaut.
- **Correspondances nominatives vérifiées** : rattacher aux fiches EXISTANTES
  (Miya, Chakir, Pépinière) par nom normalisé + table de correspondance
  documentée ; doublon multi-entités = signalé (`conflits`), jamais fusionné
  en silence ; salarié déjà immatriculé CNSS = ignoré ici (paie normale) et
  versé à la liste « STC à calculer ».
- **STC ou action, jamais les deux, jamais rien** : salarié déclaré sorti →
  STC chiffré via `computeStc` (hypothèses affichées, validation expert-comptable
  + juriste avant versement) ; non déclaré sorti → solde intégral tracé +
  conduite écrite (attestation de fin de mission, preuve conservée, pas de
  CNSS/AMO/IR, juriste en cas de litige).
- **Frais et reliquats hors paie** : frais Wafacash = charge (jamais du salaire) ;
  reliquat chez un distributeur = écart à justifier (restitué ? conservé ?).

## 3. Mise en œuvre (motifs `import-caisse-*`, `caisse-bilan.ts`)

- Moteur PUR + tests : totaux (null ignorés), rapprochement unifié
  (mises scannées + constatées vs versé détaillé + agrégés), écarts chiffrés,
  table de correspondance nominative, vérifications arithmétiques du dossier.
- Backfill idempotent (`ensure*`, ids déterministes `cm-*`/`ndp-*`,
  `created_by` = tag du dossier) branché dans `migrate()` APRÈS les imports
  de fiches (les salariés existent) ; `AppState.cashMovements` initialisé ;
  couverture sauvegarde (`backup-zip.ts` : JSON + Excel).
- UI volet non-déclarés : carte **Bilan de caisse** (KPI mises/versé/reliquat,
  journal filtrable, formulaire d'ajout, écarts du dossier) + carte
  **Sorties** (STC vivant si déclaré, action écrite sinon). Bouton « Aperçu »,
  individuel, PDF groupe, ZIP quand pertinent.

## 4. Vérification avant de rendre

- [ ] Chaque total recalculé à la main et tracé à sa source (message, fiche).
- [ ] Aucun montant inventé ; chaque vide porte sa mention ([À COMPLÉTER], détail à importer, à justifier).
- [ ] Aucun doublon après rejouage ; aucun versement pour un immatriculé CNSS.
- [ ] `npx tsc -b` vert ; `npm test -- --run` vert ; `npm run build` vert ; déploiement vérifié en ligne.
