---
name: mise-en-page-documents-belkora
description: Mise en page des documents exportés Belkora Paie & RH en 5 zones strictes (en-tête, haut de page, corps, bas de page, pied de page) — PDF jsPDF, HTML imprimable et Excel. Utiliser dès que l'utilisateur dit mise en forme, mise en page, en-tête, pied de page, haut de page, bas de page, pagination, document tronqué, signature orpheline, tableau à cheval, export PDF/Excel/HTML, ou qu'un export existant doit être corrigé ou qu'un nouvel export est créé.
---

# Mise en page des documents — les 5 zones

Référence visuelle : gabarit officiel Miya Belkora Design **`mbd-style.sty`
v1.1** (`Gabarit-MBD-Officiel/`, LISEZ-MOI.md — provenance Drive Belkora).
Couleurs : `mbdvertfonce #1B4332` (titres, en-têtes de tableau), `mbdvertclair
#52B788` (filets, encadrés), `mbdvertpale #D8F3DC` (fonds), `mbdmuted #6B7280`
(texte secondaire), corps noir. En-tête : logo à gauche + identité alignée à
droite. Titre centré gras SANS espacement ni filet d'accent + ligne de
référence small grise. Sections `\section*` : gras vert à GAUCHE + filet
1,5 pt. Pied : identifiants à gauche + `Page x/y` à droite, TOUTES pages.
Signature : nom à droite, fonction italique, blanc 1,2 cm, filet gris 6 cm,
« Signature et cachet ». Toute variante locale (#2C5F2D, #97BC62, capitales
espacées, barre d'accent) est un écart à corriger, pas un style.

## 1. Le modèle (jamais confondu)

| Zone | Contenu | Règle d’or |
|---|---|---|
| 1. EN-TÊTE | Bandeau société : logo + identité alignée à droite (raison sociale, forme + capital, siège, ICE/IF/RC/CNSS). Complet page 1 (`drawFullHeader`), courant pages suivantes (`drawRunningHeader` : raison + forme à gauche, e-mail à droite). Filet vert fin. | Ne jamais répéter le bloc légal complet après la page 1. |
| 2. HAUT DE PAGE | Titre du document **centré** + lignes de contexte (entité, site, période, version, code famille). Helper : `drawDocHead` (`drawTitleBox` + sous-titre). Titres de section **à gauche** comme `\section*` (PDF `pdfSectionTitle`, HTML `h2` FR à gauche + AR à droite). | Toujours présent, même page 2+ (`newPage` le redessine). |
| 3. CORPS | Sections numérotées + tableaux. Chaque bloc passe par `ensure()` ; après `autoTable`, resynchroniser (`afterTable`). | Rien ne descend sous `H - FOOT`. |
| 4. BAS DE PAGE | Signatures + mentions, **ancrés en bas de page** (`anchorBottom`) **et** insécables (`ensureBlock`) : ~60-70 mm réservés. HTML : `body` flex-colonne + `.sec.signzone { margin-top:auto }`. | Jamais de signature en milieu de page (doc d’une page), jamais d’orpheline. |
| 5. PIED DE PAGE | Filet + identifiants à GAUCHE + `Page p / total` à DROITE, sur TOUTES les pages, posé a posteriori (`paintFooters`). Jamais de mention de l’outil. | Total connu seulement à la fin. |

Socle unique : `src/lib/pdf-kit.ts` (géométrie A4, échelle fermée, WinAnsi via `asciiSpaces`/`pdfText`, `PT2MM = 0,3528`) + `src/lib/form-print-kit.ts` (page de garde, champs, signatures, CSS d’impression). **Aucune couleur ni géométrie en dur** hors de ces deux modules ; la mise en page ne calcule rien (aucune valeur métier modifiée).

## 2. PDF jsPDF — checklist par zone

- EN-TÊTE : `drawFullHeader` page 1 (retourne `HEAD`), `drawRunningHeader` ensuite (retourne `HEAD_RUN`). Paysage : dimensions réelles via `pageSize`, jamais `H` fixe.
- HAUT : `drawTitleBox` (titre centré + ligne de référence `sub`, SANS filet d’accent ni espacement) puis 2-4 lignes de contexte en italique `FS.note`. Regrouper avec `drawDocHead`.
- CORPS : `ensure(need)` avant chaque bloc ; tableaux `theme grid`, 8,2 pt, `margin.top = HEAD_RUN`, montants à droite, total en gras ; `afterTable` puis `page = getNumberOfPages()`.
- BAS : `ensureBlock(cur, 30-40)` avant signatures + `drawSignatureRight` (nom à droite, fonction italique, blanc 1,2 cm, filet gris 6 cm) ; placeholder `……………………` pour tout vide.
- PIED : `paintFooters` en fin de rendu ; `Page p / total` sur TOUTES les pages, y compris la première (exemple officiel : `Page 1/2`).
- Interdit : `addPage()` manuel sans `newPage` (page sans haut de page), facteur d’interligne inventé, `« »`/tirets longs non translittérés.

## 3. HTML imprimable — checklist

`FORM_CSS` porte les zones : `.cover` (code famille + titres + avertissement), `.sec h2` (jamais veuf : `page-break-after: avoid`), `.fld/.check/.sign` insécables, `thead: table-header-group` + `tr: avoid` (tableaux à cheval), compteurs `@page` (`Page p / total`) + `.pagenum`, `dir="rtl"` + MSA (، ؛ ؟) pour l’arabe. Le PDF navigateur est la seule voie fidèle pour l’arabe (jsPDF WinAnsi : translittération + cartouche de renvoi).

## 4. Excel — checklist

NOTICE (objet du classeur + anti-confusion entre familles), ligne de formats, ligne EXEMPLE **ignorée au parseur** (`slice` + filtre), 30 lignes vides, `!freeze` + `!autofilter`, largeurs calibrées, feuilles nommées stables (le parseur lit par nom).

## 5. Défauts prouvés (référence des corrections)

- D1 : pages 2+ sans en-tête courant (`addPage` manuel) → `newPage(cur)`.
- D2 : logo rechargé par document dans un lot → charger une fois, réutiliser.
- D3 : pied HTML sans numéros, tableaux coupés → compteurs `@page` + `thead` répété.
- D4 : haut de page recopié à la main dans chaque moteur → `drawDocHead`.
- D5 : signatures coupées ou flottantes → `ensureBlock` + `anchorBottom` avant tout bloc de bas de page.
- D6 : titre de section centré ou espacé → aligner à GAUCHE comme `\section*` (seul le titre du DOCUMENT est centré). Barre d’accent sous un titre → supprimer (l’exemple officiel n’en porte aucune).
- D7 : titre long coupé au bord droit → `splitTextToSize` ignore l’interlettrage `charSpace` ; découper avec `wrapTitle` (largeur mesurée + `TITLE_CHAR_SPACE × longueur`). Preuve : titre CNDP-PTG + nom salarié débordant de `CW` avant correction.

## 6. Variante « rapport » (réf. : rapport mensuel paie non déclarée)

Quand le commanditaire exige Times 12 + marges 1,5 cm : NE PAS toucher au
socle global (22 mm). Utiliser la variante prévue : `Cursor.m = 15`,
`drawFullHeader/drawTitleBox/drawFooter/paintFooters/tableStyles(…, 15)`,
`reportTableStyles` (Times 10, zébrage `tint` mono-teinte, montants à droite,
`columnStyles` calibrées par tableau + `overflow: linebreak`). Corps 12,
notes 10, tableaux 10 : le 12 pt s'applique au texte courant, jamais aux
tableaux denses (illisibles au-delà de la largeur utile). Tout le reste
(5 zones, WinAnsi, `ensure`, pagination a posteriori) est inchangé.

## 7. Vérification (obligatoire, sortie lue)

`npx tsc -b` (0 erreur), `npm test -- --run` (aucune régression : socles `pdf-kit`, `form-print-kit`, `manual-form`, `cndp-consent`), `npm run build`. Contrôle visuel sur un document **long** de chaque famille : corps au-dessus du pied, pied numéroté partout, signature non orpheline, aucun glyphe parasite, zones 1-5 identifiables au premier coup d’œil.
