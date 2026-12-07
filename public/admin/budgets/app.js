import { formatMoney, moneyInput, parseMoney } from "/admin-money.js";
import { createMutationKeyStore } from "/admin-idempotency.js";

const API = "/api/admin/event-budgets";
const $ = (id) => document.getElementById(id);
const state = { budgets: [], eligibleEvents: [], budget: null, editingItemId: null, renamingCategoryId: null };
// Each new line item is named by the page before it is sent, and keeps that
// id until the add succeeds. If the answer is lost and the same add is sent
// again, the server recognizes the id and does not store the expense twice.
const newItemIds = createMutationKeyStore(() => `budget_item_${crypto.randomUUID().replaceAll("-", "")}`);

const escapeHtml = (value) => String(value ?? "").replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", "\"": "&quot;" }[character]));
const eventDate = (value) => value ? new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "Date not set";
const count = (number, one, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;

function status(message, error = false) {
  $("status").className = `mt-4 min-h-5 text-sm ${error ? "text-red-300" : "text-slate-300"}`;
  $("status").textContent = message;
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, { credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" }, ...options });
  } catch {
    throw Object.assign(new Error("Connection interrupted."), { uncertain: true });
  }
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) {
    window.location.assign(`/login/?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    throw new Error("Your session expired. Sign in again.");
  }
  if (response.status === 403) throw new Error("An admin role is required to manage budgets.");
  if (!response.ok) throw Object.assign(new Error(body.error || "Request failed."), { uncertain: response.status >= 500 });
  return body;
}

// Every budget action answers with the whole budget; draw from that response.
async function act(payload, done = "Saved.") {
  const path = `${API}/${encodeURIComponent(state.budget.id)}`;
  let saved;
  try {
    saved = await api(path, { method: "PATCH", body: JSON.stringify(payload) });
  } catch (error) {
    // No clear answer means the change may or may not have been saved, so
    // show what the server holds now. Sending the same change again is safe.
    const latest = error.uncertain ? await api(path).catch(() => null) : null;
    if (latest) {
      showBudget(latest.budget);
      error.message += " This is the budget as it is saved now.";
    }
    throw error;
  }
  showBudget(saved.budget);
  status(done);
}

function renderStart() {
  const select = $("event-select");
  const events = state.eligibleEvents;
  select.innerHTML = events.length
    ? events.map((event) => `<option value="${escapeHtml(event.id)}">${escapeHtml(event.title)} · ${escapeHtml(eventDate(event.starts_at))} · ${escapeHtml(event.status)}</option>`).join("")
    : "<option value=\"\">No events without a budget</option>";
  select.disabled = !events.length;
  $("start-button").disabled = !events.length;
  $("start-hint").innerHTML = events.length
    ? "Draft and open events that do not have a budget yet."
    : "Every event in planning already has a budget. Create a new draft event in <a class=\"font-bold text-cyan-300 underline\" href=\"/admin/planning/\">Planning</a> first.";
}

function renderList() {
  $("budget-list").innerHTML = state.budgets.length
    ? state.budgets.map((budget) => {
      const active = budget.id === state.budget?.id;
      return `<button type="button" data-budget="${escapeHtml(budget.id)}" aria-pressed="${active}" class="flex items-center justify-between gap-3 rounded-xl border ${active ? "border-cyan-300" : "border-slate-700"} bg-slate-950 p-3 text-left hover:border-cyan-300">
        <span><b>${escapeHtml(budget.event_title)}</b><span class="mt-1 block text-xs text-slate-400">${escapeHtml(eventDate(budget.event_starts_at))} · ${escapeHtml(count(budget.category_count, "category", "categories"))} · ${escapeHtml(count(budget.line_item_count, "item"))}</span></span>
        <span class="font-black tabular-nums">${escapeHtml(formatMoney(budget.total_cents))}</span>
      </button>`;
    }).join("")
    : "<p class=\"text-sm text-slate-400\">No budgets yet. Start one from an event in planning.</p>";
}

const inputClass = "w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm";
const linkButton = "text-sm font-bold text-cyan-300 hover:underline";

function itemRow(item) {
  if (item.id === state.editingItemId) {
    return `<tr class="border-t border-slate-800 align-top"><td colspan="4" class="py-3">
      <form data-form="edit-item" data-item="${escapeHtml(item.id)}" class="grid gap-2 sm:grid-cols-[1fr_1.5fr_8rem_auto] sm:items-end">
        <label class="text-xs font-semibold text-slate-400">Name<input name="name" required maxlength="120" value="${escapeHtml(item.name)}" class="mt-1 ${inputClass}"></label>
        <label class="text-xs font-semibold text-slate-400">Description<input name="description" maxlength="2000" value="${escapeHtml(item.description)}" class="mt-1 ${inputClass}"></label>
        <label class="text-xs font-semibold text-slate-400">Price<input name="price" required inputmode="decimal" value="${escapeHtml(moneyInput(item.price_cents))}" class="mt-1 ${inputClass}"></label>
        <span class="flex gap-3 pb-2"><button class="${linkButton}">Save</button><button type="button" data-action="cancel-edit" class="text-sm font-bold text-slate-400 hover:underline">Cancel</button></span>
      </form></td></tr>`;
  }
  // On a phone the description moves under the item name, so the price and
  // the actions stay on screen without sideways scrolling.
  const description = item.description ? `<span class="mt-0.5 block text-xs font-normal text-slate-400 sm:hidden">${escapeHtml(item.description)}</span>` : "";
  return `<tr class="border-t border-slate-800 align-top">
    <td class="break-words py-2 pr-3 font-semibold">${escapeHtml(item.name)}${description}</td>
    <td class="hidden break-words py-2 pr-3 text-slate-400 sm:table-cell">${escapeHtml(item.description)}</td>
    <td class="py-2 pr-3 text-right tabular-nums">${escapeHtml(formatMoney(item.price_cents))}</td>
    <td class="py-2 text-right"><span class="flex flex-col items-end gap-1 sm:flex-row sm:justify-end sm:gap-3"><button type="button" data-action="edit-item" data-item="${escapeHtml(item.id)}" class="${linkButton}" aria-label="Edit ${escapeHtml(item.name)}">Edit</button><button type="button" data-action="remove-item" data-item="${escapeHtml(item.id)}" class="text-sm font-bold text-red-300 hover:underline" aria-label="Remove ${escapeHtml(item.name)}">Remove</button></span></td>
  </tr>`;
}

function categoryCard(category) {
  const renaming = category.id === state.renamingCategoryId;
  const heading = renaming
    ? `<form data-form="rename-category" data-category="${escapeHtml(category.id)}" class="flex flex-wrap items-center gap-3"><input name="name" required maxlength="120" value="${escapeHtml(category.name)}" aria-label="Category name" class="${inputClass} max-w-xs"><button class="${linkButton}">Save</button><button type="button" data-action="cancel-edit" class="text-sm font-bold text-slate-400 hover:underline">Cancel</button></form>`
    : `<h3 class="text-lg font-black">${escapeHtml(category.name)}</h3>`;
  const items = category.items.length
    ? `<table class="mt-3 w-full table-fixed text-left text-sm">
        <colgroup><col class="sm:w-[26%]"><col class="hidden sm:table-column"><col class="w-[5.5rem] sm:w-28"><col class="w-[4.5rem] sm:w-32"></colgroup>
        <thead class="text-xs uppercase tracking-wider text-slate-500"><tr><th class="pb-2 pr-3 font-bold">Item</th><th class="hidden pb-2 pr-3 font-bold sm:table-cell">Description</th><th class="pb-2 pr-3 text-right font-bold">Price</th><th class="pb-2"><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${category.items.map(itemRow).join("")}</tbody></table>`
    : "<p class=\"mt-3 text-sm text-slate-400\">No line items yet.</p>";
  return `<article class="rounded-xl border border-slate-700 bg-slate-950 p-3 sm:p-4" data-category-card="${escapeHtml(category.id)}">
    <div class="flex flex-wrap items-center justify-between gap-3">
      ${heading}
      <div class="flex items-center gap-4">
        <span class="text-lg font-black tabular-nums">${escapeHtml(formatMoney(category.total_cents))}</span>
        ${renaming ? "" : `<button type="button" data-action="rename-category" data-category="${escapeHtml(category.id)}" class="${linkButton}" aria-label="Rename ${escapeHtml(category.name)}">Rename</button><button type="button" data-action="remove-category" data-category="${escapeHtml(category.id)}" class="text-sm font-bold text-red-300 hover:underline" aria-label="Remove ${escapeHtml(category.name)}">Remove</button>`}
      </div>
    </div>
    ${items}
    <form data-form="add-item" data-category="${escapeHtml(category.id)}" class="mt-4 grid gap-2 border-t border-slate-800 pt-4 sm:grid-cols-[1fr_1.5fr_8rem_auto] sm:items-end">
      <label class="text-xs font-semibold text-slate-400">Line item<input name="name" required maxlength="120" placeholder="Lunch" autocomplete="off" class="mt-1 ${inputClass}"></label>
      <label class="text-xs font-semibold text-slate-400">Description<input name="description" maxlength="2000" placeholder="Pizza, $8 × 75 people" autocomplete="off" class="mt-1 ${inputClass}"></label>
      <label class="text-xs font-semibold text-slate-400">Price<input name="price" required inputmode="decimal" placeholder="600.00" autocomplete="off" class="mt-1 ${inputClass}"></label>
      <button class="rounded-lg border border-cyan-300 px-3 py-2 text-sm font-bold text-cyan-300">Add item</button>
    </form>
  </article>`;
}

function renderBudget() {
  const budget = state.budget;
  $("budget").classList.toggle("hidden", !budget);
  if (!budget) return;
  $("budget-title").textContent = budget.event_title;
  $("budget-meta").textContent = `${eventDate(budget.event_starts_at)} · event is ${budget.event_status}`;
  $("budget-total").textContent = formatMoney(budget.total_cents);
  $("categories").innerHTML = budget.categories.length
    ? budget.categories.map(categoryCard).join("")
    : "<p class=\"rounded-xl border border-dashed border-slate-700 p-5 text-sm text-slate-400\">Add a first category above, then price its line items.</p>";
}

function showBudget(budget) {
  state.budget = budget;
  state.editingItemId = null;
  state.renamingCategoryId = null;
  const itemCount = budget.categories.reduce((sum, category) => sum + category.items.length, 0);
  const summary = { ...budget, category_count: budget.categories.length, line_item_count: itemCount };
  delete summary.categories;
  const index = state.budgets.findIndex((row) => row.id === budget.id);
  if (index === -1) state.budgets.unshift(summary); else state.budgets[index] = summary;
  history.replaceState(null, "", `?budget=${encodeURIComponent(budget.id)}`);
  renderList();
  renderBudget();
}

async function openBudget(id) {
  const { budget } = await api(`${API}/${encodeURIComponent(id)}`);
  showBudget(budget);
}

async function load() {
  const data = await api(API);
  state.budgets = data.budgets || [];
  state.eligibleEvents = data.eligibleEvents || [];
  renderStart();
  renderList();
}

// Runs one handler at a time and reports any failure in the status line. A
// second click or Enter while a save is in flight is ignored, so a double
// submit cannot add the same line item twice.
let busy = false;
const guarded = (handler) => async (event) => {
  if (event?.type === "submit") event.preventDefault();
  if (busy) return;
  busy = true;
  try { await handler(event); } catch (error) { status(error.message, true); } finally { busy = false; }
};

const findItem = (id) => state.budget.categories.flatMap((category) => category.items).find((row) => row.id === id);

function itemPayload(form) {
  const input = Object.fromEntries(new FormData(form));
  const price = parseMoney(input.price);
  if (price === null) throw new Error("Enter a price.");
  return { name: input.name.trim(), description: input.description.trim(), price_cents: price };
}

$("start-form").addEventListener("submit", guarded(async (event) => {
  const { budget, existing } = await api(API, { method: "POST", body: JSON.stringify({ event_instance_id: $("event-select").value }) });
  await load();
  showBudget(budget);
  status(existing ? "That event already has a budget; opened it." : "Budget started. Add a category to begin.");
}));

$("budget-list").addEventListener("click", guarded(async (event) => {
  const button = event.target.closest("[data-budget]");
  if (button) { await openBudget(button.dataset.budget); status(""); }
}));

$("category-form").addEventListener("submit", guarded(async (event) => {
  const form = event.currentTarget;
  await act({ action: "add_category", name: new FormData(form).get("name") }, "Category added.");
  form.reset();
  const cards = $("categories").querySelectorAll("[data-form='add-item'] input[name='name']");
  cards[cards.length - 1]?.focus();
}));

$("categories").addEventListener("submit", guarded(async (event) => {
  const form = event.target;
  if (form.dataset.form === "add-item") {
    const categoryId = form.dataset.category;
    const item = itemPayload(form);
    const identity = ["add_line_item", categoryId, JSON.stringify(item)];
    await act({ action: "add_line_item", category_id: categoryId, item_id: newItemIds.key(...identity), ...item }, "Line item added.");
    newItemIds.complete(...identity);
    // Keep the keyboard in the same category so a list of items can be typed in a row.
    $("categories").querySelector(`[data-form="add-item"][data-category="${CSS.escape(categoryId)}"] input[name="name"]`)?.focus();
  } else if (form.dataset.form === "edit-item") {
    // Send only what was edited, so two people changing different fields of
    // the same line item do not overwrite each other.
    const item = findItem(form.dataset.item);
    const changes = Object.fromEntries(Object.entries(itemPayload(form)).filter(([field, value]) => value !== (item[field] ?? "")));
    if (Object.keys(changes).length) await act({ action: "update_line_item", item_id: item.id, ...changes }, "Line item updated.");
    else { state.editingItemId = null; renderBudget(); status("No changes to save."); }
  } else if (form.dataset.form === "rename-category") {
    await act({ action: "rename_category", category_id: form.dataset.category, name: new FormData(form).get("name") }, "Category renamed.");
  }
}));

$("categories").addEventListener("click", guarded(async (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "edit-item") {
    state.editingItemId = button.dataset.item; state.renamingCategoryId = null; renderBudget();
    $("categories").querySelector("[data-form='edit-item'] input[name='name']")?.focus();
  } else if (action === "rename-category") {
    state.renamingCategoryId = button.dataset.category; state.editingItemId = null; renderBudget();
    $("categories").querySelector("[data-form='rename-category'] input[name='name']")?.select();
  } else if (action === "cancel-edit") {
    state.editingItemId = null; state.renamingCategoryId = null; renderBudget();
  } else if (action === "remove-item") {
    const item = findItem(button.dataset.item);
    if (confirm(`Remove "${item.name}" (${formatMoney(item.price_cents)})?`)) await act({ action: "remove_line_item", item_id: item.id }, "Line item removed.");
  } else if (action === "remove-category") {
    const category = state.budget.categories.find((row) => row.id === button.dataset.category);
    const warning = category.items.length ? ` and its ${count(category.items.length, "line item")} (${formatMoney(category.total_cents)})` : "";
    if (confirm(`Remove the "${category.name}" category${warning}?`)) await act({ action: "remove_category", category_id: category.id }, "Category removed.");
  }
}));

guarded(async () => {
  await load();
  const requested = new URLSearchParams(window.location.search).get("budget");
  if (requested) await openBudget(requested);
})();
