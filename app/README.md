# Swasth — standalone app

A vanilla HTML/CSS/JS rebuild of the Swasth interface (the live app's code
cannot be exported from Muse, so this recreates it). No build step, no
dependencies.

## Run it

From the **repo root** (so `app/` sits beside `data/`):

```bash
python3 -m http.server
```

Then open <http://localhost:8000/app/>.

Opening `index.html` directly as a `file://` page will not work: browsers
block the `fetch()` reads of the data files, and the app shows a message
explaining this instead of failing silently.

## Layout

```
app/
  index.html      page shell + tabs
  styles.css      all styling (design tokens in :root at the top)
  app.js          all logic
  README-app.md   this file
data/
  recipes.json    { "recipes": [ … ] }
  stores.json     { "stores": [ {id, name}, … ] }
  grocery.json    { "items": [ {id, text, storeId, checked, note, recipeTitle}, … ] }
  profiles.json   { "profiles": [ {id, name}, … ] }
```

The app loads `../data/recipes.json`, `../data/stores.json`,
`../data/grocery.json` and `../data/profiles.json` relative to `app/`.

## Features

The look matches the live Swasth: cream/amber theme (dark follows your
system setting), serif headings, icon-only tab bar with no title, recipe
cards, and a US Nutrition Facts label on each recipe.

- **Recipes** (home) — search, category + cookbook filters, and sorting
  including **For now (time of day + protein)**: 05:00–10:00 breakfast
  first, 10:00–18:00 easiest first (weekend boost for elaborate mains),
  18:00–21:00 mains first, 21:00–05:00 make-ahead/overnight first;
  protein-weighted shuffle within each tier, with a Reshuffle button.
  Cards show protein density (g protein per 100 kcal). Detail view has
  cook mode (ingredient checklist + step-by-step), print, ingredients,
  directions, notes, source link, and nutrition labelled **stated**
  (from the source: `nutritionManual` / `proteinText`) vs **estimate**
  (worked out from ingredients: `estimate.perServing`).
  Add/edit/delete recipes, export/import JSON.
- **Meal plan** — Monday–Sunday grid (breakfast/lunch/dinner/optional
  snack), weekly picks up to 7, per-day kcal/protein totals from
  stated-or-estimate per-serving figures; dishes without usable numbers
  are reported as not counted, never invented. One click sends the
  week's ingredients to the grocery list.
- **Grocery** — grouped by the stores in `data/stores.json` (plus
  Unassigned); add/check/remove items, move an item between stores,
  clear checked, add a recipe's ingredients from its detail page.
- **Health** — per-person profiles (seeded from `data/profiles.json`,
  add more in-app); log weight/workout/note entries by date, list and
  delete them.
- **Compare** — search, then two recipes side by side:
  kcal/protein/carbs/fat per serving, protein-density bars, serving
  size, stated protein, with stated/estimate labels.
- **Import / Ask / Graph Lab** — shown as tabs like the live app, but
  these need Muse (reading social posts, answering questions, the
  knowledge-graph experiment), so here they are explanation panels
  pointing at what does work standalone.

## Where your changes live

Everything you change (recipe edits, plan, grocery, health entries) is
stored in the browser's `localStorage` as an overlay on top of the data
files — the JSON in `data/` is never modified by the app. Use
**Recipes → Export JSON** to keep a copy of the library including your
edits. Clearing site data resets the app to the data files.

## Limitations vs the live Swasth

- Recipe photos: the data snapshot's `imageUrl` values point at Muse
  blob storage (`./blobs/…`), which is not in the repo, so photos only
  render when `imageUrl` is a full `http(s)` URL.
- No sync or sharing: each browser has its own localStorage. The live
  app's shared grocery/meal-prep and per-person health sync are not
  reproduced.
- Nutrition estimates are read from the data as-is; this app does not
  recompute them for new/edited recipes (a new recipe shows only its
  stated protein text, if you enter one).
- Recipes "For now" tiering approximates the live app with category/title/time
  heuristics.
