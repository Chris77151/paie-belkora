---
name: consentement-cndp-pro
description: Consentements CNDP Belkora en langage simple et mise en page fidèle au gabarit de référence (fiches partagées sur Drive) — pointage et vidéosurveillance, FR/AR soignés, suppression de tout élément ambigu. Utiliser dès que l'utilisateur dit volet CNDP ambigu, incompréhensible, simplifier la CNDP, langage simple, fiches Drive, gabarit Drive, consentement pointage, attestation vidéosurveillance, transfert hors Maroc, ou demande un résultat de qualité avec le skill prompt creator.
---

# Consentements CNDP — clairs, pertinents, fidèles au gabarit

## 1. Règle de langage (prioritaire sur tout le reste)

Le volet CNDP parle à un non-juriste. Vocabulaire autorisé à l’écran :
**faire signer, déposer, garder 5 ans, pointage, caméras, site, salarié**.
Interdits à l’écran (relégués dans les fiches à recopier) : codes seuls
(PTG/VID/F112…), « téléportail », « régime de droit commun », « autorisation
préalable » sans explication, « blocs A à I », « interconnexion »,
« norme simplifiée ». Un code n’apparaît qu’en badge secondaire, jamais en titre.

Structure imposée de la page : carte « Comprendre en 1 minute » (3 puces FR +
1 ligne AR), puis **① À déposer** (fiches entreprise, rien à signer), puis
**② À faire signer** (un papier par salarié), puis rappels en langage courant
(« empreinte digitale » plutôt que « biométrie »).

## 2. Pertinence : ne montrer que ce qui sert

- Fiche transfert (F118) **masquée par défaut** derrière la question « Mes
  données sont-elles hébergées hors du Maroc ? » (non coché = masquée).
  `buildCndpPacks(firm, sites, { transfertActif })` porte la qualification.
- Libellés d’action explicites : « Voir ce qu’il faut saisir »,
  « Copier pour cndp.ma », « À compléter à la main » (jamais « Recopier »,
  « Compléments » seuls).
- Comportement implicite interdit : la règle « sans case cochée, tout le site
  est pris » est écrite en clair sous les boutons d’export.
- Tableau salariés : colonnes Salarié / Matricule / Site / À compléter à la
  main ; un salarié sans nom est exclu du lot et compté (`skipped`).

## 3. Gabarit Drive de référence — fidélité exacte (EN ATTENTE des fiches)

Référence : fiches de consentement CNDP partagées sur le Drive Belkora
(recherche « cndp »). **Statut : documents non reçus** (Drive privé,
inaccessible sans compte ; identifiants communiqués par l’utilisateur non
utilisables — aucun navigateur disponible — et à révoquer).
Dès réception (texte collé, captures ou lien public), appliquer :

1. Transcrire le gabarit à l’identique : ordre des blocs, intitulés FR/AR
   au mot près, zones de réponse, cases, mentions, signatures, pied de page.
2. Refonte ciblée des rendus (`cndp-consent.ts`, `form-print-kit.ts`,
   `Cndp.tsx`) pour épouser le gabarit ; le socle 5 zones du skill
   `mise-en-page-documents-belkora` reste l’ossature (zones nommées, pas de
   moteur ad hoc).
3. Vérification visuelle côte à côte (capture Drive vs export) : titres
   centrés, signatures en bas de page, aucun élément ambigu résiduel.
4. Ne jamais inventer un champ du gabarit : vide = pointillés + rapport
   `consentMissing`, jamais deviné.

## 4. Rédaction FR/AR (skills `redaction-francaise`, `typographie-arabe`, `typographie-francaise`, `cndp-declaration`)

- FR : capitales accentuées (É, È, À), guillemets « … » avec insécables,
  espace insécable avant « : », « ; », « ! », « ? », apostrophe ’, … unique,
  milliers insécables, virgule décimale. Phrases courtes, un verbe d’action
  par puce. Caveat juridique du skill CNDP conservé (textes de référence :
  loi 09-08 + délibérations sur cndp.ma ; cas non routiniers → juriste).
- AR : MSA (فصحى), ponctuation arabe (، ؛ ؟), `dir="rtl"`, chiffres 0-9,
  registre institutionnel sobre, jamais de darija.
- PDF jsPDF (WinAnsi) : FR + translittération, cartouche systématique vers
  l’Excel et le HTML pour l’arabe script. Une entité = une déclaration ;
  champ inconnu = `[À COMPLÉTER]`, jamais inventé.

## 5. Méthode prompt-creator (obligatoire sur ce périmètre)

Avant toute refonte du volet : générer le prompt structuré 7 blocs
(`<role> <objective> <context> <inputs> <process> <output_format>
<constraints>`), notes d’adaptation par modèle, puis exécuter (réponse sous
`## Réponse`) et finir par le crochet « Dis ’affine’ … ». Attentes utilisateur
déjà établies : langage simple, pertinence (rien d’ambigu/inutile), fidélité
exacte au gabarit Drive, qualité vérifiée (tsc + tests + build).

## 6. Vérification avant de rendre

- [ ] Aucun code seul en titre, aucun jargon à l’écran, transfert masqué par défaut.
- [ ] Gabarit Drive : transcrit à l’identique dès réception, sinon statut EN ATTENTE affiché.
- [ ] `npx tsc -b` vert ; `npm test -- --run` vert ; `npm run build` vert ; déploiement vérifié en ligne.
