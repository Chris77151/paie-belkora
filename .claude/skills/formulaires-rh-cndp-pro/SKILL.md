---
name: formulaires-rh-cndp-pro
description: Formulaires RH Belkora — fiche vierge FICHE-V (collecte, page Salariés) et consentements CNDP pré-remplis par salarié CNDP-PTG/CNDP-VID (page CNDP), mise en page professionnelle, exports individuel/groupe/ZIP. Utiliser dès que l'utilisateur dit formulaire vierge, fiche d'information salarié, consentement CNDP, pré-rempli par salarié, export en groupe, export individuel, ZIP, CNDP-PTG, CNDP-VID, FICHE-V, pointage, vidéosurveillance, mise en page formulaire.
---

# Formulaires RH & CNDP — mise en page pro, séparation stricte, exports 3 modes

## 1. Les deux familles (ne jamais les mélanger)

| | Famille V — FICHE-V | Famille C — CNDP-PTG / CNDP-VID |
|---|---|---|
| Objet | Fiche d’information salarié **vierge** (collecte) | Consentements **pré-remplis par salarié** (à signer) |
| Page | **Salariés uniquement** | **CNDP uniquement** |
| Données | Aucune (cases vides) | Entité + site + identité salarié |
| Code affiché | `[FICHE-V]` | `[CNDP-PTG]` / `[CNDP-VID]` |
| Version | `FICHE-v2026.03-FR-AR` | `CNDP-v2026.02` |
| Moteur | `src/lib/employee-manual-form.ts` | `src/lib/cndp-consent.ts` |
| Rendu | `src/lib/employee-form-export.ts` | `src/lib/cndp-consent.ts` |

Hors familles : `[DOSSIER-CNDP-ENTITE]` = fiches F112/F211/F118 + registre de
l’entité, **à recopier sur cndp.ma, rien à signer**. Un utilisateur qui confond
les deux reçoit d’abord cette explication, pas un export.

## 2. Socle commun (`src/lib/form-print-kit.ts`)

Tout formulaire passe par le socle : `FORM_CSS`, `coverHtml` (code famille,
titre, entité, site, version, avertissement), sections numérotées, champs avec
**zone de réponse + format + exemple + badge Obligatoire/Facultatif**,
`signaturesHtml`, `footerHtml` (code + version). PDF : `pdfSectionTitle`,
`pdfFieldLine`, `pdfArabicCartouche`, `safeFileToken`. Ne jamais construire un
formulaire hors socle.

## 3. Règles FR/AR (skills `redaction-francaise`, `typographie-arabe`)

- HTML/Excel : FR soigné (« … » avec insécables, É, ’, …) + AR MSA
  (فصحى), ponctuation arabe (، ؛ ؟), `dir="rtl"`, chiffres 0-9.
- PDF jsPDF (WinAnsi, pas d’arabe script) : FR + translittération
  (`arLat`), **cartouche systématique** renvoyant vers l’Excel et le HTML pour
  l’arabe script. Ne jamais injecter de script arabe en jsPDF (glyphes).
- Chaque champ : label FR + translittération + format + exemple + criticité.
  Aucun libellé ambigu (ex. deux e-mails distingués : personnel/Gmail de
  secours vs professionnel/bulletins).

## 4. Pré-remplissage par salarié (famille C)

- `consentIdentityFields(employee)` : nom, matricule, CIN (présentée à vue),
  poste. Vide = pointillés à compléter à la main. **Jamais inventé.**
- `consentMissing(employee)` : liste les compléments manuscrits ; un salarié
  **sans nom est exclu** du lot (`buildConsentJobs` le compte en `skipped`).
- Nommage : `CODE_matricule-nom` via `safeFileToken` (sans accents/espaces).
  Groupe : `CODE_<firm>_<site>_GROUPE-<n>.pdf`. ZIP :
  `CODE_<firm>_<site>_LOT-<n>.zip` (N PDF + `SOMMAIRE.csv` nominatif).

## 5. Exports — 3 modes obligatoires pour la famille C

1. **Individuel** : `exportCndpConsentPdf` (+ `previewCndpConsentHtml`).
2. **PDF groupe** : `exportCndpGroupPdf` — garde + sommaire nominatif
   (avec compléments) + **saut de page par salarié** (sections détachables).
3. **ZIP** : `exportCndpZip` (JSZip, motif `backup-zip.ts`) — N PDF + sommaire.

## 6. UI (pages)

- Salariés : carte unique « Fiche d’information vierge (FICHE-V) » —
  PDF/Excel/HTML + import du rempli. Aucune mention CNDP pré-remplie ici.
- CNDP : **3 blocs visuels** — ① Dossier de l’entité (fiches + classeur) ;
  ② Consentements par salarié (formulaire, site, table multi-sélection avec
  colonne « Compléments à la main », boutons Individuel / PDF groupe / ZIP) ;
  ③ Rappels avant dépôt (09-08, 30 jours, validation juridique).

## 7. Pièges (vécus)

- jsPDF + arabe = corruption : translittération + cartouche, jamais de script.
- Excel : ligne EXEMPLE ignorée à l’import (`parseManualFormWorkbook` slice 4
  + filtre) ; toute restructuration des en-têtes doit suivre le parseur.
- `paintFooters` numerote `page/total` : en groupe, incrémenter `cur.page`
  après chaque `addPage`, sinon la pagination est fausse.
- `LoadedLogo` : passer `null`, jamais recharger en boucle dans le ZIP.
- CIN stockée / biométrie / transfert = bascule F211/F118 + validation
  juridique avant dépôt ; une entité = une déclaration.

## 8. Checklist d’acceptation avant de rendre

- [ ] Titres/codes/fillets distinguent V, C et dossier entité du premier coup d’œil.
- [ ] Chaque champ a zone de réponse, format, exemple, badge ; signatures + version sur chaque document.
- [ ] Individuel + PDF groupe (sauts de page, sommaire) + ZIP (N+1 entrées) vérifiés.
- [ ] Sans-nom exclus et comptés ; vides = pointillés + rapport, rien inventé.
- [ ] `npx tsc -b` vert ; `npm test -- --run` vert (cibles : cndp, form-print-kit, manual-form).
