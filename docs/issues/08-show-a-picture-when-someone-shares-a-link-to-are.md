---
title: Show a picture when someone shares a link to Arena
labels: easy, area: web, good first issue
---

Paste an Arena link into WhatsApp or Discord and you get plain text. A picture gets far more clicks.

## What to do

1. Add a 1200 by 630 PNG to `apps/web/public`, made from a real match.
2. Add the Open Graph tags `og:title`, `og:description`, `og:image` and `og:type`, and `twitter:card`, to `index.html`.

## Where

- `apps/web/index.html`
- `makeRankCard` in `apps/web/src/rankCard.ts` shows how to draw a board on a canvas

## Done when

- [ ] The image is below 200 KB and shows a real board, with no invented ranks or numbers.
- [ ] The tags are in the built file `apps/web/dist/index.html`.

## Good to know

`og:image` needs a full address, and the site has none yet. Use `%VITE_SITE_URL%` in `index.html`, which Vite fills in from the environment, and explain it in `docs/hosting.md`.
