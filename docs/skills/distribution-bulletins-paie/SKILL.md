---
name: distribution-bulletins-paie
description: Distribuer les bulletins de paie PDF validés et déclarés par e-mail avec preuve d'envoi et accusé de réception obligatoire. Utiliser dès que l'utilisateur dit envoyer les bulletins, distribuer la paie, e-mail des salariés, accusé de réception bulletin, traçabilité distribution paie, bouton Envoyer paie, ou fournit une capture d'adresses e-mail à intégrer. Couvre cartographie des e-mails, validation FR/AR du message, envoi traçé et relances. Ne jamais utiliser pour une paie en brouillon.
---

# Skill : Distribution des bulletins de paie — envoi traçé + AR poli FR/AR

Distribue les bulletins **VALIDÉS / DÉCLARÉS / PAYÉS** (jamais un brouillon) en PDF par e-mail,
avec **preuve opposable** (SHA-256 du PDF remis + horodatage + auteur + destinataire figé)
et **accusé de réception demandé poliment** en français et en arabe, confirmé manuellement.

## Quand l'utiliser

- « envoie les bulletins », « distribue la paie », « bouton Envoyer »,
- « intègre les e-mails des salariés », « voici les adresses à ajouter »,
- « preuve de distribution », « accusé de réception bulletin », « traçabilité envoi paie »,
- capture d'annuaire (type Google Workspace) à rapprocher des fiches salariés.

Ne pas utiliser pour : calculer un bulletin (moteur de paie), passer les écritures
(agent expert-comptable), déclarer la CNSS (skill `cnss-maroc-expert`), contentieux (agent legal).

## Principes intangibles (issus des skills mobilisés)

1. **Zéro reconstruction** (`cartographie-mails-salaries`) : une adresse absente est
   rapportée ABSENTE. On ne déduit jamais `prenom.nom@domaine` d'un nom.
2. **Période figée seule distribuable** : `draft` = envoi interdit (le brouillon peut
   encore être recalculé). Voir `canDistributePeriod()` dans `src/lib/payslip-distribution.ts`.
3. **Preuve = binaire remis** : on archive le PDF EXACTEMENT envoyé (empreinte SHA-256),
   jamais une régénération ultérieure.
4. **AR poli, jamais imposé** (`redaction-francaise`, `typographie-arabe`, `typographie-francaise`) :
   français accentué, guillemets « … », espaces insécables ; arabe MSA (الفصحى، jamais de darija),
   ponctuation arabe (، ؛ ؟), `dir="rtl"`. On DEMANDE l'AR (« nous vous serions reconnaissants… /
   نرجو منكم التفضّل… »), on le CONFIRME à réception de la réponse.
5. **Confidentialité loi 09-08** (`cndp-declaration`) : l'e-mail pro ne sert qu'à la remise
   du bulletin. Pas de CC, pas de diffusion, pas de publication. Traitement à inscrire au registre CNDP.

## Workflow en 6 étapes

### 1. Cartographier les e-mails (lecture seule)

- Fiche salarié → champ **E-mail professionnel** (`Employee.work_email`).
- Import Odoo : cocher **« E-mail professionnel (distribution bulletins) »**
  (`hr.employee.work_email`, élément `email` de `IMPORT_ELEMENTS`).
- Référence capture Workspace du 06/10/2026 : `PEPINIERE_WORKSPACE_REFERENCE`
  dans `src/lib/email-utils.ts` (15 comptes `pepinierebelkora.com`). Rapprochement
  par nom normalisé exact (`findWorkspaceReference`) + bouton « Remplir depuis
  la référence » — jamais d'attribution aveugle.
- Contrôles : `normalizeEmail` (chevons, casse, multi-adresses), `isValidEmail`,
  `suggestDomainCorrection` (coquille `gmial.com` → `gmail.com`, affichage seul).

### 2. Vérifier la période

- Volet Paie : le bouton **Envoyer (n/m)** n'apparaît que sur période verrouillée.
- Si `draft` : valider d'abord (code PIN société), puis marquer déclarée/payée.
- Sans e-mail valide : badge « Pas d'e-mail » → compléter la fiche (l'envoi est bloqué
  pour ce salarié, sans bloquer les autres).

### 3. Produire le PDF remis (même moteur que l'export)

- `buildPayslipDoc(view)` → `doc.output("blob")` → `distributionFilename()` →
  `sha256Hex()` → `putBinary()` → `recordDocGeneration({ format: "email" })` +
  `recordDistribution()` (voir `src/components/PayslipSendDialog.tsx`, fonction `sendOne`).

### 4. Envoyer (client mail + pièce jointe manuelle)

`mailto:` ne joint pas de fichier. Séquence imposée par le dialogue :
1. le PDF exact est **téléchargé**,
2. la messagerie s'ouvre **pré-remplie** (objet + corps bilingue, `buildMailtoLink`),
3. l'utilisateur **joint le PDF téléchargé** puis envoie,
4. la **preuve est tracée** (SHA-256, heure, auteur, destinataire) au Journal des documents.

### 5. Tracer l'AR (preuve + relance)

- Statuts : `envoye` → `accuse` (bouton **AR**, à réception de la réponse salarié :
  « Bien reçu, merci » / « تمّ الاستلام، شكراً ») → `relance` si silence.
- Chaque ligne affiche : envoyé le / par qui / SHA-256 (12 premiers car.) /
  accusé le / par qui. Le PDF archivé est retéléchargeable depuis le Journal.

### 6. Inscrire au registre CNDP

Traitement « remise des bulletins par e-mail » : finalité, base (exécution du contrat
de travail), données (nom, e-mail pro, bulletin), conservation (5 ans min. comme le
bulletin), mesures (accès par rôle, RIB jamais en clair, hashes seuls). Faire valider
par l'agent `legal` avant dépôt sur cndp.ma.

## Super-prompt réutilisable (skill `prompting-creator`, structure 7 blocs)

Copier-coller tel quel vers Claude / GPT / Gemini pour rejouer la distribution :

```xml
<role>
Expert paie marocaine et distribution RH du Groupe Belkora, rigoureux sur la preuve et la confidentialité (loi 09-08).
</role>

<objective>
Distribuer les bulletins PDF de la période AAAA-MM validée aux seuls e-mails professionnels valides, avec preuve d'envoi et accusé de réception poli FR/AR.
</objective>

<context>
Application Belkora Paie &amp; RH (offline-first). Seules les périodes validées/déclarées/payées sont distribuables. Référence e-mails : capture Workspace du 06/10/2026 (15 comptes pepinierebelkora.com, cf. PEPINIERE_WORKSPACE_REFERENCE). Le destinataire décide seul de répondre : l'AR est demandé, puis confirmé manuellement.
[ASSUMPTION: tout salarié sans e-mail valide est exclu de l'envoi et signalé, sans invention d'adresse.]
</context>

<inputs>
<file>Bulletins figés de la période (résultats validés)</file>
<data>Fiches salariés avec work_email</data>
<prior_attempt>Distributions déjà tracées (period_id + employee_id)</prior_attempt>
</inputs>

<process>
1. Cartographier : normaliser/valider chaque e-mail, lister manquants/invalides sans en créer.
2. Refuser tout envoi si période en brouillon.
3. Pour chaque destinataire valide : produire le PDF exact, calculer SHA-256, télécharger + ouvrir mailto pré-rempli, tracer preuve.
4. Présenter couverture (distribuables/total), preuves (SHA, heure, auteur) et restes à relancer.
5. Demander confirmation manuelle de chaque AR reçu.
</process>

<output_format>
- Tableau : salarié | e-mail | statut (jamais envoyé/envoyé/accusé/à relancer) | preuve SHA-256 courte | envoyé le/par | accusé le/par.
- Couverture : n/m distribuables + liste des exclus (motif).
- Message FR + AR utilisés (verbatim).
- 3 risques + 3 recommandations actionnables.
</output_format>

<constraints>
- Ne jamais inventer une adresse e-mail ; ne jamais envoyer sur une période brouillon.
- Français accentué, guillemets « … », espaces insécables ; arabe MSA, ponctuation ، ؛ ؟, dir=rtl.
- Aucune donnée sensible (RIB, montant) dans le journal autre que le sujet et la preuve ; e-mail strictement limité à la remise.
- Citer la base légale (Code du travail, loi 09-08) sans inventer d'article ; marquer [À COMPLÉTER] tout inconnu CNDP.
</constraints>
```

**Notes adaptation par modèle**
- **Claude** : placer `<role>` en system, pré-remplir `<output_format>` pour forcer la structure.
- **GPT** : déplacer `<role>` en system message ; si JSON attendu, ajouter `response_format={"type":"json_object"}`.
- **Gemini** : mettre `<role>` + `<constraints>` en systemInstruction ; raisonnement long : ajouter « step-back » sur les principes avant application.

## Messages de référence (verbatims en code — `buildDistributionMail`)

Objet : `Bulletin de paie — <période> — <société>`

FR (extrait) : « Veuillez trouver ci-joint votre bulletin de paie de … au format PDF.
Ce document est personnel et confidentiel… Pour nous permettre de garantir la bonne
réception…, nous vous serions reconnaissants de bien vouloir accuser réception de
cet e-mail par un simple retour (par exemple : “Bien reçu, merci”). »

AR (extrait, MSA, RTL) : « تجدون رفقة هذه الرسالة كشف أجركم عن … بصيغة PDF.
… نرجو منكم التفضّل بتأكيد الاستلام بردّ بسيط على هذه الرسالة (مثلاً: «تمّ الاستلام، شكراً»). »

## Fichiers de l'implémentation (source de vérité)

- `src/lib/email-utils.ts` (+ `.test.ts`) — validation, référence Workspace, rapprochement.
- `src/lib/payslip-distribution.ts` (+ `.test.ts`) — destinataires, couverture, messages FR/AR, `mailto:`.
- `src/components/PayslipSendDialog.tsx` — bouton Envoyer, preuves, AR/relance.
- `src/pages/Payroll.tsx` — bouton **Envoyer (n/m)** sur période verrouillée.
- `src/pages/Employees.tsx` — champ e-mail + badge + suggestion de référence.
- `src/data/types.ts` (`work_email`, `PayslipDistribution`), `src/data/store.ts`
  (`recordDistribution`, `acknowledgeDistribution`, `relanceDistribution`).
- `src/lib/i18n.ts` — clés `emp.workEmail.*`, `pay.send.*`, `doc.format.email` (FR/AR).

## Anti-patterns

- Envoyer depuis un brouillon « pour gagner du temps ».
- Compléter un e-mail manquant par une déduction (`prenom.nom@…`).
- Joindre plusieurs bulletins au même e-mail ou mettre des salariés en CC.
- Considérer l'ouverture du client mail comme une preuve (seule la trace + le PDF
  archivé + l'AR confirmé font foi).
- Publier les e-mails privés, les RIB ou les montants hors de l'app.

## Contrôle qualité avant de clore

- `npm test` : 721 tests dont `email-utils` (5) + `payslip-distribution` (4) au vert.
- `npm run build` : `tsc -b && vite build` sans erreur.
- Période `draft` : bouton Envoyer absent ; période verrouillée : `Envoyer (n/m)`.
- Journal des documents : une trace `email` par envoi + PDF archivé retéléchargeable.
- Message : FR accentué + AR MSA affichés, AR demandé poliment des deux côtés.
