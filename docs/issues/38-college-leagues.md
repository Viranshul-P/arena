---
title: College leagues
labels: hard, area: api
---

Friend leagues work by invite link. Colleges want one table where their students show up together and colleges can be compared.

## What to do

1. Decide here how someone proves where they study. It must not cost money, and must not collect more personal data than needed.
2. Decide how a college's score is made from its players, so that a big college does not win just by size.
3. Then build it on top of the existing leagues.

## Where

- `leagues` in `apps/api/migrations/0001_start.sql`
- `apps/api/src/players.ts`
- `apps/web/src/Ladder.tsx`

## Done when

- [ ] Nobody can put themselves into a college without the agreed proof.
- [ ] Leaving is possible at any time, and removes the link to the person.
- [ ] The page explains the score in two sentences.
- [ ] Tests cover the refusals.

## Good to know

Do not store college email addresses. If you need one for the proof, say in your plan how it is thrown away.

**This one needs a plan.** Comment `/take`, post how you want to build it, and wait for an OK before you write much code.
