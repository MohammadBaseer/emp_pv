# Uswah manual

A separate project from the Uswah application. It holds the bilingual manual (English and Dari) and its pictures.

- `content/en/*.md` and `content/fa/*.md`: the text. Same file names in both languages.
- `site/img/*.jpg`: pictures, made from a fake workspace by the app's browser test.
- `node build.mjs`: builds `site/` (open `site/index.html`).

## Updating after a change in the app

1. Change the text in both languages.
2. Retake pictures: in the Uswah repository run `DOCS_SHOTS=1 PORT=3200 pnpm --filter @uswah/web exec playwright test docs-shots` (it writes into `uswah-docs/site/img`; set `DOCS_DIR` to change).
3. `node build.mjs`.

Never put passwords, keys, server addresses or real data here.
