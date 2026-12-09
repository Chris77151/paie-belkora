# Skill: conges-auto-refresh — Congés légaux, dynamiques, jamais figés

## Objet
Garantit que les bulletins affichent toujours acquis/pris/solde CORRECTS et À JOUR
selon la LOI (art. 231-232), sans Odoo comme source : recalcul live + auto-sync + test du flux.

## Bonne pratique (MD application)
- Source unique : la LOI = décompte de l'application (`leave-balance.ts`).
  Odoo = consultatif uniquement (import comparatif), ne pilote AUCUN bulletin.
- Migration auto : toute société encore réglée sur « odoo » repasse à « app »
  à l'ouverture de Paie / Paramètres (`upsertFirm`).
- Acquis : 1,5 j/mois complet (2 j si <18 ans à la date d'arrêté), +1,5 j/tranche 5 ans, plafond 30 j.
- Pris : congés payés COMMENCÉS ≤ fin de période uniquement (un futur ne charge pas le passé).
- Solde = acquis − pris ; arrêté à fin de période ; arrondi 0,1 à l'affichage.

## Moteur
`src/lib/leave-balance.ts` : `acquiredLeaveDays` (floor mois), `leaveBalance` (cutoff start_date),
`payslipLeave(..., "app")` forcé dans Paie/Paie/Leaves. `src/pages/Payroll.tsx` : `view()` = LIVE
toujours ; snapshot `leave_*` = trace d'audit ; `useEffect` auto-sync ; boutons
Actualiser (mois) / Tout actualiser (tous mois). Paramètres : radio unique « app ».

## Procédure « actualise tout » (cas Mariyam 23,5 → 102)
1. Ouvrir Paie : la migration repasse la société à la loi automatiquement.
2. Cliquer « Tout actualiser (tous mois) » : chaque bulletin figé est recalculé
   à SA fin de période (loi), montants de paie intacts. Ex. Mariyam (embauche
   12/12/2020) : juillet 2026 = 67×1,5+1,5 = 102 j.
3. À chaque saisie au volet Congés, le bulletin du mois affiche le nouveau solde SANS clic.
4. Odoo : import possible pour comparaison, sans effet sur le bulletin.

## Vérification (flux dynamique)
- `npm test -- --run src/lib/leave-balance.test.ts` : 9 tests dont cas Mariyam
  (12/12/2020 → 31/07/2026 = 102 j ; juin → juillet = +1,5) et cutoff futur.
- Contrôle visuel : Mariyam juillet 2026 ≈ 102 / pris réel / solde, jamais 23,5 ;
  août = juillet + 1,5 (sans congé entre-temps). Paramètres = source « app ».

## Garde-fous
- Ne jamais toucher à `result` (brut/CNSS/AMO/IR/net) lors d'un refresh congés.
- Aucun taux en dur (params.ts seul) ; jamais `new Date()` dans le moteur pur.
- Ne jamais remettre « odoo » comme source du bulletin.
