"use strict";
/* Swasth standalone rebuild.
   Data: ../data/{recipes,stores,grocery,profiles}.json (repo layout: app/ beside data/).
   User changes: localStorage overlay only. Nutrition is never invented:
   "stated" = from the source (nutritionManual / proteinText), "estimate" = worked out. */

const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = (p) => p + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const LS = {
  get(key, fallback) {
    try { const v = localStorage.getItem("swasth." + key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  },
  set(key, value) { try { localStorage.setItem("swasth." + key, JSON.stringify(value)); } catch (e) {} }
};

const state = {
  recipes: [], stores: [], grocerySeed: [], profilesSeed: [],
  overlay: LS.get("overlay", { added: [], edited: {}, deleted: [] }),
  plan: LS.get("plan", { picks: [], days: {} }),
  grocery: LS.get("grocery", null),
  profiles: LS.get("profiles", null),
  health: LS.get("health", []),
  currentTab: "recipes", detailId: null, healthProfileId: null, shuffleSeed: 0, forNowOrder: null
};
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const SLOTS = [["breakfast", "Breakfast"], ["lunch", "Lunch"], ["dinner", "Dinner"], ["snack", "Snack (optional)"]];

/* ---------- nutrition helpers (labelled, never invented) ---------- */
function statedNutrition(r) {
  const m = r && r.nutritionManual;
  if (m && (m.kcal != null || m.protein != null))
    return { kcal: m.kcal, protein: m.protein, carbs: m.carbs, fat: m.fat, kind: "stated" };
  return null;
}
function estimateNutrition(r) {
  const e = r && r.estimate;
  const p = e && (e.perServing || e);
  if (p && (p.kcal != null || p.protein != null))
    return { kcal: p.kcal, protein: p.protein, carbs: p.carbs, fat: p.fat, kind: "estimate" };
  return null;
}
/* Best available per-serving numbers, with their provenance label. */
function nutrition(r) { return statedNutrition(r) || estimateNutrition(r); }
function proteinOf(r) { const n = nutrition(r); return n && n.protein != null ? Number(n.protein) : null; }
function kcalOf(r) { const n = nutrition(r); return n && n.kcal != null ? Number(n.kcal) : null; }
function fmtNum(v, unit) { return v == null || isNaN(v) ? "—" : (Math.round(v * 10) / 10) + (unit || ""); }

function densityOf(r) {
  const n = nutrition(r);
  if (!n || n.protein == null || !n.kcal) return null;
  return Number(n.protein) / Number(n.kcal) * 100;
}
function recipeById(id) { return state.recipes.find((r) => r.id === id) || null; }

function applyOverlay(seed) {
  const deleted = new Set(state.overlay.deleted || []);
  const edited = state.overlay.edited || {};
  let out = seed.filter((r) => !deleted.has(r.id)).map((r) => edited[r.id] ? Object.assign({}, r, edited[r.id]) : r);
  (state.overlay.added || []).forEach((r) => { if (!deleted.has(r.id)) out.push(r); });
  return out;
}
function saveOverlay() { LS.set("overlay", state.overlay); }
function refreshRecipes(seed) { state.recipes = applyOverlay(seed || state.seedRecipes || []); }

/* ---------- toast / tabs ---------- */
let toastTimer = null;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}
function showTab(name) {
  state.currentTab = name;
  $$(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  $$(".panel").forEach((p) => p.classList.remove("active"));
  $("#recipe-detail").hidden = true;
  $("#cook-mode").hidden = true;
  const panel = $("#tab-" + name); if (panel) panel.classList.add("active");
  window.scrollTo({ top: 0 });
}

/* ---------- home: time tiers + protein-weighted shuffle ---------- */
function parseMinutes(timeText) {
  const t = String(timeText || "").toLowerCase();
  let mins = 0, found = false;
  const h = t.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\b/);
  const m = t.match(/(\d+)\s*(?:minutes?|mins?)\b/);
  if (h) { mins += parseFloat(h[1]) * 60; found = true; }
  if (m) { mins += parseInt(m[1], 10); found = true; }
  return found ? mins : null;
}
const isBreakfast = (r) => /breakfast|smoothie/i.test(r.category || "") || /overnight oats|smoothie/i.test(r.title || "");
const isMain = (r) => /main|dinner|lunch|indian|chili|soup|curry|dal|rajma|chole|paneer/i.test((r.category || "") + " " + (r.title || ""));
const isMakeAhead = (r) => /overnight|make[- ]ahead|marinat|chill|refrigerat|meal prep/i.test(
  (r.title || "") + " " + (r.category || "") + " " + (r.timeText || "") + " " + (r.summary || ""));
const isSide = (r) => /chutney|dip|bread|snack|dessert|drink|starter|side/i.test(r.category || "");

/* Tier rank (lower = shown first) for the current time band. */
function tierRank(r, hour, weekend) {
  const mins = parseMinutes(r.timeText);
  const easy = mins != null && mins <= 20;
  let rank;
  if (hour >= 5 && hour < 10) {           // breakfast first
    rank = isBreakfast(r) ? 0 : isMakeAhead(r) ? 1 : easy ? 2 : isMain(r) ? 3 : 4;
  } else if (hour >= 10 && hour < 18) {   // easiest first
    rank = easy ? 0 : (mins != null && mins <= 45) ? 1 : isMain(r) ? 2 : 3;
    if (weekend && isMain(r) && mins != null && mins > 45) rank = 1; // weekend elaborate boost
  } else if (hour >= 18 && hour < 21) {   // mains first, then sides/rest
    rank = isMain(r) ? 0 : isSide(r) ? 1 : easy ? 2 : 3;
    if (weekend && isMain(r)) rank = 0;
  } else {                                 // 21:00-05:00 make-ahead first
    rank = isMakeAhead(r) ? 0 : isBreakfast(r) ? 1 : easy ? 2 : 3;
  }
  return rank;
}
function tierNote(hour) {
  if (hour >= 5 && hour < 10) return "Morning — breakfast first, then make-ahead and easy options.";
  if (hour >= 10 && hour < 18) return "Daytime — easiest first" + (isWeekend() ? ", with a weekend boost for elaborate mains." : ".");
  if (hour >= 18 && hour < 21) return "Evening — mains first, then sides and the rest.";
  return "Night — make-ahead and overnight recipes first, ready for tomorrow.";
}
function isWeekend() { const d = new Date().getDay(); return d === 0 || d === 6; }
function greeting(hour) {
  if (hour >= 5 && hour < 12) return "Good morning — what's for breakfast?";
  if (hour >= 12 && hour < 18) return "What shall we cook today?";
  if (hour >= 18 && hour < 21) return "What's for dinner?";
  return "Planning ahead for tomorrow?";
}
function tierPill(hour) {
  if (hour >= 5 && hour < 10) return "Breakfast picks";
  if (hour >= 10 && hour < 18) return "Daytime picks";
  if (hour >= 18 && hour < 21) return "Evening picks";
  return "Make-ahead picks";
}
function homeOrder() {
  const hour = new Date().getHours(), weekend = isWeekend();
  return state.recipes.map((r) => {
    const protein = proteinOf(r) || 0;
    // Protein-weighted shuffle within a tier: higher protein tends to surface earlier.
    const key = Math.pow(Math.random(), 1 / (1 + protein / 15));
    return { r, tier: tierRank(r, hour, weekend), key };
  }).sort((a, b) => a.tier - b.tier || b.key - a.key).map((x) => x.r);
}

/* ---------- cards ---------- */
function recipeCard(r) {
  const el = document.createElement("button");
  el.type = "button"; el.className = "card";
  const n = nutrition(r), density = densityOf(r);
  const meta = [r.category, r.timeText, r.servingsText].filter(Boolean).join(" · ");
  el.innerHTML =
    (r.imageUrl && /^https?:\/\//.test(r.imageUrl)
      ? '<img src="' + esc(r.imageUrl) + '" alt="" loading="lazy">' : "") +
    '<div class="card-title">' + esc(r.title) + "</div>" +
    (meta ? '<div class="meta">' + esc(meta) + "</div>" : "") +
    (r.summary ? '<div class="summary">' + esc(r.summary) + "</div>" : "") +
    (r.proteinText ? '<div class="protein-text">' + esc(r.proteinText) + "</div>" : "") +
    (n ? '<div class="nutrition-line">' + fmtNum(n.kcal, " kcal") + " · " + fmtNum(n.protein, "g protein") +
      (r.servingSize ? " · " + esc(r.servingSize) : "") + " (" + n.kind + ")</div>" : "") +
    (density != null ? '<div class="density">' + fmtNum(density, "g") + " protein per 100 kcal</div>" : "") +
    ((r.cookbooks || []).length
      ? '<div class="pills">' + r.cookbooks.map((c) => '<span class="pill">' + esc(c) + "</span>").join("") + "</div>" : "");
  el.addEventListener("click", () => openRecipe(r.id));
  return el;
}
function renderHome() {
  const hour = new Date().getHours();
  $("#tier-pill").textContent = tierPill(hour);
  $("#home-tier-note").textContent = tierNote(hour) +
    " Sorted for now, shuffled within each tier and weighted toward higher protein.";
}

/* ---------- recipe library ---------- */
function fillFilterOptions() {
  const cats = Array.from(new Set(state.recipes.map((r) => r.category).filter(Boolean))).sort();
  const books = Array.from(new Set(state.recipes.flatMap((r) => r.cookbooks || []))).sort();
  const catSel = $("#recipe-category"), bookSel = $("#recipe-cookbook");
  const catVal = catSel.value, bookVal = bookSel.value;
  catSel.innerHTML = '<option value="">All categories</option>' + cats.map((c) => '<option>' + esc(c) + "</option>").join("");
  bookSel.innerHTML = '<option value="">All cookbooks</option>' + books.map((c) => '<option>' + esc(c) + "</option>").join("");
  catSel.value = catVal; bookSel.value = bookVal;
}
function renderRecipes() {
  const q = $("#recipe-search").value.trim().toLowerCase();
  const cat = $("#recipe-category").value, book = $("#recipe-cookbook").value, sort = $("#recipe-sort").value;
  let list = state.recipes.filter((r) => {
    if (cat && r.category !== cat) return false;
    if (book && !(r.cookbooks || []).includes(book)) return false;
    if (!q) return true;
    const hay = [r.title, r.category, r.source, r.summary, (r.ingredients || []).join(" "),
      (r.cookbooks || []).join(" ")].join(" ").toLowerCase();
    return q.split(/\s+/).every((w) => hay.includes(w));
  });
  const byNum = (fn, dir) => (a, b) => {
    const x = fn(a), y = fn(b);
    if (x == null && y == null) return a.title.localeCompare(b.title);
    if (x == null) return 1; if (y == null) return -1;
    return (x - y) * dir;
  };
  if (sort === "for-now") {
    if (!state.forNowOrder || state.forNowSeed !== state.shuffleSeed) {
      state.forNowOrder = homeOrder().map((r) => r.id);
      state.forNowSeed = state.shuffleSeed;
    }
    const rank = new Map(state.forNowOrder.map((id, i) => [id, i]));
    list.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
  }
  else if (sort === "protein-desc") list.sort(byNum(proteinOf, -1));
  else if (sort === "protein-asc") list.sort(byNum(proteinOf, 1));
  else if (sort === "kcal-asc") list.sort(byNum(kcalOf, 1));
  else if (sort === "kcal-desc") list.sort(byNum(kcalOf, -1));
  else list.sort((a, b) => a.title.localeCompare(b.title));

  $("#recipe-count").textContent = list.length + " of " + state.recipes.length + " recipes. " +
    "Stated nutrition is from the source; estimates are worked out from ingredients.";
  const grid = $("#recipe-grid"); grid.innerHTML = "";
  list.forEach((r) => grid.appendChild(recipeCard(r)));
  $("#recipe-empty").hidden = list.length > 0;
}

/* ---------- recipe detail ---------- */
function nutritionLabel(r) {
  const stated = statedNutrition(r), est = estimateNutrition(r);
  const n = stated || est;
  let html = "";
  if (!n) {
    return '<p class="dim meta">No nutrition figures in the data for this recipe.</p>';
  }
  const dv = (v, ref) => v == null ? "" : Math.round(Number(v) / ref * 100) + "%";
  const row = (label, v, unit, ref) =>
    '<div class="nf-row"><span><b>' + label + "</b> " + fmtNum(v, unit) + "</span><span><b>" +
    dv(v, ref) + "</b></span></div>";
  html += '<div class="nutrition-label" aria-label="Nutrition facts">' +
    '<div class="nf-title">Nutrition Facts</div>' +
    '<div class="nf-serving">Serving size ' + esc(r.servingSize || "1 serving") +
      (r.servingsText ? " · " + esc(r.servingsText) : "") + "</div>" +
    '<div class="nf-amount">Amount per serving (' + n.kind + ")</div>" +
    '<div class="nf-calories"><span class="label">Calories</span><span class="value">' +
      fmtNum(n.kcal) + "</span></div>" +
    '<div class="nf-dv">% Daily Value*</div>' +
    row("Total Fat", n.fat, "g", 78) +
    row("Total Carbohydrate", n.carbs, "g", 275) +
    row("Protein", n.protein, "g", 50) +
    '<div class="nf-foot">* % Daily Value tells you how much a nutrient in a serving contributes to a daily diet. ' +
      (n.kind === "stated"
        ? "Figures stated in the source."
        : "Figures are an estimate worked out from ingredients — not source-stated.") +
      "</div></div>";
  const density = densityOf(r);
  if (density != null) {
    html += '<div class="protein-card"><div class="eyebrow">Protein per calorie</div>' +
      '<div class="big">' + fmtNum(density, "g") + " protein per 100 kcal</div>" +
      '<div class="dim meta">' + fmtNum(n.protein, "g protein") + " for " + fmtNum(n.kcal, " kcal") +
      " per serving (" + n.kind + ").</div></div>";
  }
  return html;
}
const BACK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>';
function openRecipe(id) {
  const r = recipeById(id); if (!r) return;
  state.detailId = id;
  $$(".panel").forEach((p) => p.classList.remove("active"));
  $("#cook-mode").hidden = true;
  const d = $("#recipe-detail"); d.hidden = false; d.classList.add("active", "detail");
  const meta = [r.category, r.timeText, r.servingsText,
    r.servingSize ? "Serving: " + r.servingSize : ""].filter(Boolean).join(" · ");
  d.innerHTML =
    '<button class="back-btn" id="detail-back" type="button" aria-label="Back">' + BACK_SVG + "</button>" +
    (r.imageUrl && /^https?:\/\//.test(r.imageUrl)
      ? '<img class="detail-hero" src="' + esc(r.imageUrl) + '" alt="">' : "") +
    '<h2 class="recipe-title">' + esc(r.title) + "</h2>" +
    (meta ? '<div class="detail-meta">' + esc(meta) + "</div>" : "") +
    (r.proteinText ? '<div class="detail-protein">' + esc(r.proteinText) + "</div>" : "") +
    (r.summary ? '<p class="dim meta">' + esc(r.summary) + "</p>" : "") +
    ((r.cookbooks || []).length
      ? '<div class="pills">' + r.cookbooks.map((c) => '<span class="pill">' + esc(c) + "</span>").join("") + "</div>" : "") +
    '<div class="detail-actions">' +
      '<button class="btn primary" id="detail-cook" type="button">Start cook mode</button>' +
      '<button class="btn secondary" id="detail-grocery" type="button">Add ingredients</button>' +
      '<button class="btn secondary" id="detail-pick" type="button">Add to weekly picks</button>' +
      '<button class="btn secondary" id="detail-edit" type="button">Edit</button>' +
      '<button class="btn secondary" id="detail-print" type="button">Print</button>' +
      '<button class="btn danger" id="detail-delete" type="button">Delete</button>' +
    "</div>" +
    nutritionLabel(r) +
    '<h3 class="detail-section-title">Ingredients</h3>' +
    ((r.ingredients || []).length
      ? '<ul class="ingredients">' + r.ingredients.map((i) => "<li>" + esc(i) + "</li>").join("") + "</ul>"
      : '<p class="dim meta">No ingredients listed in the data.</p>') +
    '<h3 class="detail-section-title">Directions</h3>' +
    ((r.directions || []).length
      ? '<ol class="directions">' + r.directions.map((s) => "<li>" + esc(s) + "</li>").join("") + "</ol>"
      : '<p class="dim meta">No directions listed in the data.</p>') +
    (r.notes ? '<h3 class="detail-section-title">Notes</h3><p>' + esc(r.notes).replace(/\n/g, "<br>") + "</p>" : "") +
    (r.source ? '<p class="dim caption" style="margin-top:20px">Source: ' + esc(r.source) +
      (r.sourceUrl ? ' · <a href="' + esc(r.sourceUrl) + '" target="_blank" rel="noopener">open original</a>' : "") + "</p>" : "");
  window.scrollTo({ top: 0 });
  $("#detail-back").addEventListener("click", () => showTab(state.currentTab || "recipes"));
  $("#detail-cook").addEventListener("click", () => openCookMode(r));
  $("#detail-grocery").addEventListener("click", () => { addRecipeToGrocery(r); toast("Ingredients added to shopping list."); });
  $("#detail-pick").addEventListener("click", () => addPick(r.id));
  $("#detail-edit").addEventListener("click", () => openRecipeForm(r));
  $("#detail-print").addEventListener("click", () => window.print());
  $("#detail-delete").addEventListener("click", () => {
    if (!confirm('Delete "' + r.title + '"? This is stored in this browser; export first if unsure.')) return;
    state.overlay.added = (state.overlay.added || []).filter((x) => x.id !== r.id);
    if (state.overlay.edited) delete state.overlay.edited[r.id];
    state.overlay.deleted = Array.from(new Set([...(state.overlay.deleted || []), r.id]));
    saveOverlay(); refreshRecipes(); renderAll(); showTab("recipes"); toast("Recipe deleted.");
  });
}

/* ---------- cook mode ---------- */
function openCookMode(r) {
  const steps = r.directions || [];
  let step = 0;
  $$(".panel").forEach((p) => p.classList.remove("active"));
  $("#recipe-detail").hidden = true;
  const c = $("#cook-mode"); c.hidden = false; c.classList.add("active");
  const render = () => {
    c.innerHTML =
      '<button class="back-btn" id="cook-back" type="button" aria-label="Back to recipe">' + BACK_SVG + "</button>" +
      '<div class="eyebrow">Cook mode</div>' +
      '<h2 class="recipe-title">' + esc(r.title) + "</h2>" +
      '<h3 class="detail-section-title">Ingredients</h3>' +
      ((r.ingredients || []).length
        ? '<ul class="cook-checklist">' + r.ingredients.map((i, ix) =>
            '<li><input type="checkbox" id="cook-ing-' + ix + '"><label for="cook-ing-' + ix +
            '" style="font-weight:400">' + esc(i) + "</label></li>").join("") + "</ul>"
        : '<p class="dim meta">No ingredients listed in the data.</p>') +
      (steps.length
        ? '<div class="eyebrow">Step ' + (step + 1) + " of " + steps.length + "</div>" +
          '<div class="cook-step">' + esc(steps[step]) + "</div>" +
          '<div class="cook-nav">' +
            '<button class="btn secondary" id="cook-prev" type="button"' + (step === 0 ? " disabled" : "") + ">← Previous</button>" +
            (step < steps.length - 1
              ? '<button class="btn primary" id="cook-next" type="button">Next step →</button>'
              : '<button class="btn primary" id="cook-done" type="button">Done</button>') +
          "</div>"
        : '<p class="dim meta">No directions listed in the data.</p>');
    window.scrollTo({ top: 0 });
    $("#cook-back").addEventListener("click", () => openRecipe(r.id));
    $$(".cook-checklist input").forEach((cb) =>
      cb.addEventListener("change", () => cb.closest("li").classList.toggle("done", cb.checked)));
    const prev = $("#cook-prev"), next = $("#cook-next"), done = $("#cook-done");
    if (prev) prev.addEventListener("click", () => { step--; render(); });
    if (next) next.addEventListener("click", () => { step++; render(); });
    if (done) done.addEventListener("click", () => { toast("Done — enjoy!"); openRecipe(r.id); });
  };
  render();
}

/* ---------- add / edit / export / import ---------- */
function openRecipeForm(r) {
  $("#recipe-form-title").textContent = r ? "Edit recipe" : "Add recipe";
  $("#rf-id").value = r ? r.id : "";
  $("#rf-title").value = r ? r.title || "" : "";
  $("#rf-category").value = r ? r.category || "" : "";
  $("#rf-cookbooks").value = r ? (r.cookbooks || []).join(", ") : "";
  $("#rf-summary").value = r ? r.summary || "" : "";
  $("#rf-ingredients").value = r ? (r.ingredients || []).join("\n") : "";
  $("#rf-directions").value = r ? (r.directions || []).join("\n") : "";
  $("#rf-notes").value = r ? r.notes || "" : "";
  $("#rf-time").value = r ? r.timeText || "" : "";
  $("#rf-servings-text").value = r ? r.servingsText || "" : "";
  $("#rf-serving-size").value = r ? r.servingSize || "" : "";
  $("#rf-source").value = r ? r.source || "" : "";
  $("#rf-source-url").value = r ? r.sourceUrl || "" : "";
  $("#rf-protein-text").value = r ? r.proteinText || "" : "";
  const dlg = $("#recipe-dialog");
  if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");
}
function lines(v) { return v.split("\n").map((s) => s.trim()).filter(Boolean); }
function saveRecipeForm(ev) {
  ev.preventDefault();
  const id = $("#rf-id").value || uid("recipe");
  const existing = recipeById(id);
  const rec = Object.assign({}, existing || {}, {
    id, title: $("#rf-title").value.trim(), category: $("#rf-category").value.trim(),
    cookbooks: $("#rf-cookbooks").value.split(",").map((s) => s.trim()).filter(Boolean),
    summary: $("#rf-summary").value.trim(), ingredients: lines($("#rf-ingredients").value),
    directions: lines($("#rf-directions").value), notes: $("#rf-notes").value.trim(),
    timeText: $("#rf-time").value.trim(), servingsText: $("#rf-servings-text").value.trim(),
    servingSize: $("#rf-serving-size").value.trim(), source: $("#rf-source").value.trim(),
    sourceUrl: $("#rf-source-url").value.trim(), proteinText: $("#rf-protein-text").value.trim()
  });
  if (!rec.title) return;
  const isAdded = (state.overlay.added || []).some((x) => x.id === id);
  const isSeed = (state.seedRecipes || []).some((x) => x.id === id);
  if (isAdded) state.overlay.added = state.overlay.added.map((x) => x.id === id ? rec : x);
  else if (isSeed) { state.overlay.edited = state.overlay.edited || {}; state.overlay.edited[id] = rec; }
  else state.overlay.added = [...(state.overlay.added || []), rec];
  state.overlay.deleted = (state.overlay.deleted || []).filter((x) => x !== id);
  saveOverlay(); refreshRecipes(); renderAll();
  $("#recipe-dialog").close(); openRecipe(id); toast("Recipe saved in this browser.");
}
function exportRecipes() {
  const blob = new Blob([JSON.stringify({ recipes: state.recipes }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "swasth-recipes-export.json"; a.click();
  URL.revokeObjectURL(a.href); toast("Exported " + state.recipes.length + " recipes.");
}
function importRecipes(file) {
  file.text().then((text) => {
    const data = JSON.parse(text);
    const list = Array.isArray(data) ? data : data.recipes;
    if (!Array.isArray(list)) throw new Error("Expected {\"recipes\": [...]}");
    let added = 0;
    list.forEach((r) => {
      if (!r || !r.title) return;
      const rec = Object.assign({ id: uid("recipe"), category: "", cookbooks: [], summary: "",
        ingredients: [], directions: [], notes: "", timeText: "", servingsText: "", servingSize: "",
        source: "", sourceUrl: "", proteinText: "", estimate: null, nutritionManual: null }, r);
      if (recipeById(rec.id)) rec.id = uid("recipe");
      state.overlay.added = [...(state.overlay.added || []), rec]; added++;
    });
    saveOverlay(); refreshRecipes(); renderAll(); toast("Imported " + added + " recipe(s).");
  }).catch((e) => toast("Import failed: " + e.message));
}

/* ---------- meal plan ---------- */
function savePlan() { LS.set("plan", state.plan); }
function recipeOptions(selectedId, placeholder) {
  const sorted = [...state.recipes].sort((a, b) => a.title.localeCompare(b.title));
  return '<option value="">' + esc(placeholder || "— choose —") + "</option>" +
    sorted.map((r) => '<option value="' + esc(r.id) + '"' + (r.id === selectedId ? " selected" : "") + ">" +
      esc(r.title) + "</option>").join("");
}
function addPick(id) {
  state.plan.picks = state.plan.picks || [];
  if (state.plan.picks.includes(id)) { toast("Already in this week's picks."); return; }
  if (state.plan.picks.length >= 7) { toast("Picks are full (7). Remove one first."); return; }
  state.plan.picks.push(id); savePlan(); renderPlan(); toast("Added to weekly picks.");
}
function renderPlan() {
  state.plan.picks = (state.plan.picks || []).filter((id) => recipeById(id));
  $("#picks-count").textContent = "· " + state.plan.picks.length + " of 7";
  $("#picks-select").innerHTML = recipeOptions("", "Choose a dish…");
  const ul = $("#picks-list"); ul.innerHTML = "";
  state.plan.picks.forEach((id) => {
    const r = recipeById(id); if (!r) return;
    const li = document.createElement("li"); li.className = "chip";
    li.innerHTML = "<span>" + esc(r.title) + '</span><button type="button" aria-label="Remove pick">×</button>';
    li.querySelector("button").addEventListener("click", () => {
      state.plan.picks = state.plan.picks.filter((x) => x !== id); savePlan(); renderPlan();
    });
    ul.appendChild(li);
  });

  const todayName = DAYS[(new Date().getDay() + 6) % 7];
  const grid = $("#plan-grid"); grid.innerHTML = "";
  DAYS.forEach((day) => {
    state.plan.days[day] = state.plan.days[day] || {};
    const card = document.createElement("div");
    card.className = "day" + (day === todayName ? " today" : "");
    let kcal = 0, protein = 0, counted = 0, missing = 0;
    let slotsHtml = "";
    SLOTS.forEach(([slot, label]) => {
      const id = state.plan.days[day][slot] || "";
      const r = id ? recipeById(id) : null;
      if (r) {
        const n = nutrition(r);
        if (n && (n.kcal != null || n.protein != null)) {
          kcal += Number(n.kcal) || 0; protein += Number(n.protein) || 0; counted++;
        } else missing++;
      }
      slotsHtml += '<div class="slot"><label>' + label +
        '<select data-day="' + day + '" data-slot="' + slot + '">' + recipeOptions(id) + "</select></label></div>";
    });
    const chosen = SLOTS.map(([slot]) => recipeById(state.plan.days[day][slot] || "")).filter(Boolean);
    const totalClass = !counted ? "none"
      : (kcal > 1500 || protein < 80) ? "over" : "on-target";
    const totalText = counted
      ? fmtNum(kcal, " kcal") + " · " + fmtNum(protein, "g protein")
      : "No totals yet";
    card.innerHTML =
      '<div class="day-head"><span class="day-name">' + day +
        (day === todayName ? ' <span class="pill">today</span>' : "") + "</span>" +
        '<span class="day-total ' + totalClass + '">' + totalText + "</span></div>" +
      (chosen.length
        ? '<ul class="day-items">' + chosen.map((r) => "<li>" + esc(r.title) + "</li>").join("") + "</ul>"
        : "") +
      slotsHtml +
      (missing ? '<div class="day-note">' + missing +
        " dish(es) without usable numbers — not counted in the total.</div>" : "");
    grid.appendChild(card);
  });
  $$("#plan-grid select").forEach((sel) => sel.addEventListener("change", () => {
    state.plan.days[sel.dataset.day][sel.dataset.slot] = sel.value;
    savePlan(); renderPlan();
  }));
}

/* ---------- grocery ---------- */
function saveGrocery() { LS.set("grocery", state.grocery); }
function storeName(id) {
  const s = state.stores.find((x) => x.id === id);
  return s ? s.name : "Unassigned";
}
function addGroceryItem(text, storeId, recipeTitle) {
  state.grocery.push({ id: uid("item"), text, storeId: storeId || null,
    checked: false, note: "", recipeTitle: recipeTitle || "" });
}
function addRecipeToGrocery(r) {
  (r.ingredients || []).forEach((ing) => addGroceryItem(ing, null, r.title));
  saveGrocery(); renderGrocery();
}
function renderGrocery() {
  const sel = $("#grocery-add-store");
  const cur = sel.value;
  sel.innerHTML = '<option value="">Unassigned</option>' +
    state.stores.map((s) => '<option value="' + esc(s.id) + '">' + esc(s.name) + "</option>").join("");
  sel.value = cur;

  const groups = [...state.stores.map((s) => s.id), null];
  const wrap = $("#grocery-groups"); wrap.innerHTML = "";
  groups.forEach((storeId) => {
    const items = state.grocery.filter((i) => (i.storeId || null) === storeId);
    if (storeId === null && !items.length) return;
    const box = document.createElement("div"); box.className = "store-group";
    box.innerHTML = "<h3>" + esc(storeName(storeId)) +
      ' <span class="dim caption">· ' + items.filter((i) => !i.checked).length + " to buy</span></h3>";
    const ul = document.createElement("ul"); ul.className = "grocery-list";
    if (!items.length) ul.innerHTML = '<li class="dim caption" style="padding:10px 14px">Nothing here yet.</li>';
    items.forEach((item) => {
      const li = document.createElement("li");
      li.className = "grocery-item" + (item.checked ? " checked" : "");
      li.innerHTML =
        '<input type="checkbox" ' + (item.checked ? "checked" : "") + ' aria-label="Mark bought">' +
        '<span class="text">' + esc(item.text) +
          (item.recipeTitle ? ' <span class="dim caption">· ' + esc(item.recipeTitle) + "</span>" : "") +
          (item.note ? ' <span class="dim caption">(' + esc(item.note) + ")</span>" : "") + "</span>" +
        '<select aria-label="Move to store"><option value="">Unassigned</option>' +
          state.stores.map((s) => '<option value="' + esc(s.id) + '"' +
            (s.id === item.storeId ? " selected" : "") + ">" + esc(s.name) + "</option>").join("") +
        "</select>" +
        '<button class="icon-btn" type="button" aria-label="Remove item">×</button>';
      li.querySelector("input").addEventListener("change", (e) => {
        item.checked = e.target.checked; saveGrocery(); renderGrocery();
      });
      li.querySelector("select").addEventListener("change", (e) => {
        item.storeId = e.target.value || null; saveGrocery(); renderGrocery();
        toast("Moved to " + storeName(item.storeId) + ".");
      });
      li.querySelector("button").addEventListener("click", () => {
        state.grocery = state.grocery.filter((x) => x.id !== item.id);
        saveGrocery(); renderGrocery();
      });
      ul.appendChild(li);
    });
    box.appendChild(ul); wrap.appendChild(box);
  });
}

/* ---------- health ---------- */
function saveHealth() { LS.set("health", state.health); LS.set("profiles", state.profiles); }
function renderHealth() {
  if (!state.profiles.some((p) => p.id === state.healthProfileId))
    state.healthProfileId = state.profiles.length ? state.profiles[0].id : null;
  const pills = $("#health-profiles"); pills.innerHTML = "";
  state.profiles.forEach((p) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "profile-pill" + (p.id === state.healthProfileId ? " active" : "");
    b.textContent = p.name; b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", p.id === state.healthProfileId ? "true" : "false");
    b.addEventListener("click", () => { state.healthProfileId = p.id; renderHealth(); });
    pills.appendChild(b);
  });
  const pid = state.healthProfileId;
  const entries = state.health.filter((e) => e.profileId === pid)
    .sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
  const weights = entries.filter((e) => e.type === "weight");
  $("#health-summary").textContent = entries.length
    ? entries.length + " entr" + (entries.length === 1 ? "y" : "ies") +
      (weights.length ? " · latest weight entry: " + weights[0].value + " (" + weights[0].date + ")" : "")
    : "";
  const ul = $("#health-list"); ul.innerHTML = "";
  entries.forEach((e) => {
    const li = document.createElement("li");
    li.innerHTML = '<span class="pill">' + esc(e.type) + '</span><span class="dim caption">' + esc(e.date) + "</span>" +
      '<span class="grow">' + esc(e.value) + "</span>" +
      '<button class="icon-btn" type="button" aria-label="Delete entry">×</button>';
    li.querySelector("button").addEventListener("click", () => {
      state.health = state.health.filter((x) => x.id !== e.id); saveHealth(); renderHealth();
    });
    ul.appendChild(li);
  });
  $("#health-empty").hidden = entries.length > 0;
}

/* ---------- compare ---------- */
function renderCompare() {
  const aSel = $("#compare-a"), bSel = $("#compare-b");
  const q = ($("#compare-search").value || "").trim().toLowerCase();
  const pool = q
    ? state.recipes.filter((r) => (r.title + " " + (r.category || "")).toLowerCase().includes(q))
    : state.recipes;
  const opts = (selectedId, placeholder) =>
    '<option value="">' + esc(placeholder) + "</option>" +
    [...pool].sort((a, b) => a.title.localeCompare(b.title)).map((r) =>
      '<option value="' + esc(r.id) + '"' + (r.id === selectedId ? " selected" : "") + ">" +
      esc(r.title) + "</option>").join("");
  const aVal = aSel.value, bVal = bSel.value;
  aSel.innerHTML = opts(aVal, "Choose first recipe…");
  bSel.innerHTML = opts(bVal, "Choose second recipe…");
  if (!aSel.value && pool.length) aSel.selectedIndex = 1;
  if (!bSel.value && pool.length > 1) bSel.selectedIndex = 2;
  const a = recipeById(aSel.value), b = recipeById(bSel.value);
  const wrap = $("#compare-result");
  if (!a || !b) { wrap.innerHTML = '<p class="dim meta">Pick two recipes to compare.</p>'; return; }
  const na = nutrition(a), nb = nutrition(b);
  const da = densityOf(a), db = densityOf(b);
  const maxDensity = Math.max(da || 0, db || 0, 1);
  const cell = (n, key, unit, other, betterHigh) => {
    const v = n ? n[key] : null;
    const win = v != null && other != null && (betterHigh ? v > other : v < other);
    return '<div class="' + (win ? "win" : "") + '">' + fmtNum(v, unit) + "</div>";
  };
  const head = (r, n) => '<div><div class="card-title">' + esc(r.title) + "</div>" +
    '<div class="dim meta">' + esc([r.category, r.servingSize].filter(Boolean).join(" · ")) +
    (n ? " (" + n.kind + ")" : "") + "</div></div>";
  const densityCell = (d) => "<div>" +
    (d == null ? "—" : fmtNum(d, "g") + " protein per 100 kcal") +
    '<div class="density-bar"><div class="fill" style="width:' +
    (d == null ? 0 : Math.round(d / maxDensity * 100)) + '%"></div></div></div>';
  wrap.innerHTML = '<div class="compare-card">' +
    '<div class="compare-head">' + head(a, na) + head(b, nb) + "</div>" +
    [["Calories", "kcal", ""], ["Protein", "protein", "g"],
     ["Carbohydrate", "carbs", "g"], ["Fat", "fat", "g"]].map(([label, key, unit]) =>
      '<div class="compare-row"><div class="row-label">' + label + " per serving</div>" +
      cell(na, key, unit, nb ? nb[key] : null, key === "protein") +
      cell(nb, key, unit, na ? na[key] : null, key === "protein") + "</div>").join("") +
    '<div class="compare-row"><div class="row-label">Protein density</div>' +
      densityCell(da) + densityCell(db) + "</div>" +
    '<div class="compare-row"><div class="row-label">Stated protein</div>' +
      "<div>" + esc(a.proteinText || "—") + "</div><div>" + esc(b.proteinText || "—") + "</div></div>" +
    "</div>" +
    '<p class="dim caption">Highlighted: more protein, or fewer kcal/carbs/fat. Estimates are worked out, not source-stated.</p>';
}

/* ---------- render all / wiring / boot ---------- */
function renderAll() {
  fillFilterOptions(); renderHome(); renderRecipes(); renderPlan();
  renderGrocery(); renderHealth(); renderCompare();
}
function wire() {
  $$(".tab").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
  $("#home-reshuffle").addEventListener("click", () => {
    state.shuffleSeed++; state.forNowOrder = null; renderRecipes();
  });
  ["recipe-search", "recipe-category", "recipe-cookbook", "recipe-sort"].forEach((id) =>
    $("#" + id).addEventListener("input", renderRecipes));
  $("#recipe-add").addEventListener("click", () => openRecipeForm(null));
  $("#recipe-export").addEventListener("click", exportRecipes);
  $("#recipe-import").addEventListener("change", (e) => { if (e.target.files[0]) importRecipes(e.target.files[0]); e.target.value = ""; });
  $("#recipe-form").addEventListener("submit", saveRecipeForm);
  $("#rf-cancel").addEventListener("click", () => $("#recipe-dialog").close());
  $("#picks-add-btn").addEventListener("click", () => {
    const id = $("#picks-select").value; if (id) addPick(id);
  });
  $("#plan-clear").addEventListener("click", () => {
    if (!confirm("Clear the whole week's plan and picks?")) return;
    state.plan = { picks: [], days: {} }; savePlan(); renderPlan();
  });
  $("#plan-grocery").addEventListener("click", () => {
    const ids = new Set(state.plan.picks || []);
    DAYS.forEach((d) => SLOTS.forEach(([s]) => {
      const id = state.plan.days[d] && state.plan.days[d][s]; if (id) ids.add(id);
    }));
    let n = 0;
    ids.forEach((id) => { const r = recipeById(id); if (r) { addRecipeToGrocery(r); n++; } });
    toast(n ? "Ingredients from " + n + " dish(es) added to grocery." : "Plan is empty — add dishes first.");
    if (n) showTab("grocery");
  });
  $("#grocery-add-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("#grocery-add-text").value.trim(); if (!text) return;
    addGroceryItem(text, $("#grocery-add-store").value || null, "");
    $("#grocery-add-text").value = ""; saveGrocery(); renderGrocery();
  });
  $("#grocery-clear-checked").addEventListener("click", () => {
    const before = state.grocery.length;
    state.grocery = state.grocery.filter((i) => !i.checked);
    saveGrocery(); renderGrocery();
    toast("Removed " + (before - state.grocery.length) + " checked item(s).");
  });
  $("#health-add-profile").addEventListener("click", () => {
    const name = prompt("Name of the person to add:"); if (!name || !name.trim()) return;
    const p = { id: uid("profile"), name: name.trim() };
    state.profiles.push(p); state.healthProfileId = p.id; saveHealth(); renderHealth();
  });
  $("#health-date").value = new Date().toISOString().slice(0, 10);
  $("#health-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const value = $("#health-value").value.trim(); if (!value) return;
    state.health.push({ id: uid("health"), profileId: state.healthProfileId,
      date: $("#health-date").value, type: $("#health-type").value, value,
      createdAt: new Date().toISOString() });
    $("#health-value").value = ""; saveHealth(); renderHealth(); toast("Entry logged.");
  });
  $("#compare-search").addEventListener("input", renderCompare);
  $("#compare-a").addEventListener("change", renderCompare);
  $("#compare-b").addEventListener("change", renderCompare);
}
async function loadJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(path + " → HTTP " + res.status);
  return res.json();
}
async function boot() {
  wire();
  try {
    const [recipes, stores, grocery, profiles] = await Promise.all([
      loadJson("../data/recipes.json"), loadJson("../data/stores.json"),
      loadJson("../data/grocery.json"), loadJson("../data/profiles.json")
    ]);
    state.seedRecipes = recipes.recipes || [];
    state.stores = stores.stores || [];
    state.grocerySeed = grocery.items || [];
    state.profilesSeed = profiles.profiles || [];
  } catch (err) {
    state.seedRecipes = []; state.stores = []; state.grocerySeed = []; state.profilesSeed = [];
    const box = $("#load-error"); box.hidden = false;
    box.innerHTML = "<strong>Couldn't load the data files</strong> (" + esc(err.message) + ").<br>" +
      "This app reads <code>../data/recipes.json</code> and friends, so it needs to be served over HTTP " +
      "from the repo root — opening <code>index.html</code> as a <code>file://</code> page blocks those reads.<br>" +
      "From the repo root run <code>python3 -m http.server</code>, then open " +
      "<code>http://localhost:8000/app/</code>. Your saved changes in this browser are unaffected.";
  }
  refreshRecipes();
  if (!state.grocery) state.grocery = state.grocerySeed.map((i) => Object.assign({}, i));
  if (!state.profiles || !state.profiles.length)
    state.profiles = state.profilesSeed.length ? state.profilesSeed.map((p) => Object.assign({}, p))
      : [{ id: "profile-seth", name: "Seth" }];
  renderAll();
}
document.addEventListener("DOMContentLoaded", boot);
