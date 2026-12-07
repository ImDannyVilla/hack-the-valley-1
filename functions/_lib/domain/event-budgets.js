// Event Budget domain: one budget per EventInstance, organizer-named
// categories, and priced line items. Totals are derived from line items on
// every read, so there is no stored total to drift. Each change is written in
// one D1 batch together with its audit event.
import { generateId } from "../event-platform.js";
import { stringOrNull } from "./shared.js";
import { auditEventStatement, buildAuditEvent } from "./audit.js";

// "In planning" means the occurrence has not finished: a draft or an open one.
const PLANNING_STATUSES = ["draft", "open"];
const MAX_PRICE_CENTS = 1_000_000_000_00;
const NAME_MAX = 120;
const DESCRIPTION_MAX = 2000;

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function isoTimestamp(now) {
  return new Date(now).toISOString();
}

function actorId(actor) {
  return stringOrNull(actor?.userId ?? actor?.user_id ?? actor?.id ?? actor);
}

function requiredText(value, label, max = NAME_MAX) {
  const text = stringOrNull(value);
  if (!text) fail(`${label} is required`);
  if (text.length > max) fail(`${label} must be ${max} characters or fewer`);
  return text;
}

function optionalText(value, label, max = DESCRIPTION_MAX) {
  const text = stringOrNull(value);
  if (text && text.length > max) fail(`${label} must be ${max} characters or fewer`);
  return text;
}

function priceCents(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_PRICE_CENTS) fail("price_cents must be a whole, nonnegative number of cents");
  return value;
}

async function first(db, sql, ...binds) {
  return await db.prepare(sql).bind(...binds).first();
}

async function all(db, sql, ...binds) {
  return (await db.prepare(sql).bind(...binds).all()).results || [];
}

function audit(db, action, actor, budgetId, targetType, targetId, metadata, createdAt) {
  return auditEventStatement(db, buildAuditEvent({
    action: `event_budget.${action}`,
    actorUserId: actorId(actor),
    targetType,
    targetId,
    scopeType: "event_budget",
    scopeId: budgetId,
    metadata: { source: "admin-event-budgets", ...metadata },
    createdAt
  }));
}

// Runs one budget change with its audit event and bumps the budget's
// updated_at, all in a single transaction.
async function commit(db, budgetId, statements, auditStatement, timestamp) {
  try {
    await db.batch([
      ...statements,
      db.prepare("UPDATE event_budgets SET updated_at = ? WHERE id = ?").bind(timestamp, budgetId),
      auditStatement
    ]);
  } catch (error) {
    // Someone else changed the budget between the checks above and this write:
    // the same category name was just added, or the category was just removed.
    if (/UNIQUE constraint/i.test(error.message)) fail("This budget already has a category with that name", 409);
    if (/FOREIGN KEY constraint/i.test(error.message)) fail("This budget changed while you were saving. Reload it and try again.", 409);
    throw error;
  }
}

async function requireBudget(db, budgetId) {
  const budget = await first(db, "SELECT id FROM event_budgets WHERE id = ?", budgetId);
  if (!budget) fail("Budget not found", 404);
  return budget;
}

async function requireCategory(db, budgetId, categoryId) {
  const id = requiredText(categoryId, "category_id", 200);
  const category = await first(db, "SELECT * FROM event_budget_categories WHERE id = ? AND budget_id = ?", id, budgetId);
  if (!category) fail("Category not found in this budget", 404);
  return category;
}

async function requireLineItem(db, budgetId, itemId) {
  const id = requiredText(itemId, "item_id", 200);
  const item = await first(db, `SELECT item.* FROM event_budget_line_items item
    JOIN event_budget_categories category ON category.id = item.category_id
    WHERE item.id = ? AND category.budget_id = ?`, id, budgetId);
  if (!item) fail("Line item not found in this budget", 404);
  return item;
}

async function assertCategoryNameFree(db, budgetId, name, exceptCategoryId = null) {
  const taken = await first(db, "SELECT id FROM event_budget_categories WHERE budget_id = ? AND name = ? COLLATE NOCASE AND id IS NOT ?", budgetId, name, exceptCategoryId);
  if (taken) fail(`This budget already has a "${name}" category`, 409);
}

const BUDGET_SELECT = `SELECT budget.id, budget.event_instance_id, budget.created_at, budget.updated_at,
    COALESCE(instance.title, series.title) AS event_title, instance.event_slug, instance.starts_at AS event_starts_at, instance.status AS event_status
  FROM event_budgets budget
  JOIN event_instances instance ON instance.id = budget.event_instance_id
  JOIN events series ON series.slug = instance.event_slug`;

export async function listEventBudgets(db) {
  return await all(db, `SELECT summary.*,
      (SELECT COUNT(*) FROM event_budget_categories category WHERE category.budget_id = summary.id) AS category_count,
      (SELECT COUNT(*) FROM event_budget_line_items item JOIN event_budget_categories category ON category.id = item.category_id WHERE category.budget_id = summary.id) AS line_item_count,
      (SELECT COALESCE(SUM(item.price_cents), 0) FROM event_budget_line_items item JOIN event_budget_categories category ON category.id = item.category_id WHERE category.budget_id = summary.id) AS total_cents
    FROM (${BUDGET_SELECT}) summary ORDER BY summary.created_at DESC, summary.id`);
}

// Event occurrences still in planning that do not have a budget yet.
export async function listBudgetableEventInstances(db) {
  return await all(db, `SELECT instance.id, COALESCE(instance.title, series.title) AS title, instance.event_slug, instance.starts_at, instance.status
    FROM event_instances instance JOIN events series ON series.slug = instance.event_slug
    WHERE instance.status IN (${PLANNING_STATUSES.map(() => "?").join(", ")})
      AND NOT EXISTS (SELECT 1 FROM event_budgets budget WHERE budget.event_instance_id = instance.id)
    ORDER BY instance.starts_at IS NULL DESC, instance.starts_at, instance.created_at`, ...PLANNING_STATUSES);
}

export async function getEventBudget(db, budgetId) {
  const budget = await first(db, `${BUDGET_SELECT} WHERE budget.id = ?`, budgetId);
  if (!budget) return null;
  const categories = await all(db, "SELECT id, name, created_at, updated_at FROM event_budget_categories WHERE budget_id = ? ORDER BY created_at, rowid", budgetId);
  const items = await all(db, `SELECT item.id, item.category_id, item.name, item.description, item.price_cents, item.created_at, item.updated_at
    FROM event_budget_line_items item JOIN event_budget_categories category ON category.id = item.category_id
    WHERE category.budget_id = ? ORDER BY item.created_at, item.rowid`, budgetId);
  const withItems = categories.map((category) => {
    const own = items.filter((item) => item.category_id === category.id);
    return { ...category, items: own, total_cents: own.reduce((sum, item) => sum + item.price_cents, 0) };
  });
  return { ...budget, categories: withItems, total_cents: withItems.reduce((sum, category) => sum + category.total_cents, 0) };
}

// Starting a budget twice for the same occurrence returns the one that exists,
// so a retried request can never create a second budget.
export async function createEventBudget(db, eventInstanceId, actor = null, { now = new Date() } = {}) {
  const instanceId = requiredText(eventInstanceId, "event_instance_id", 200);
  const existing = async () => await first(db, "SELECT id FROM event_budgets WHERE event_instance_id = ?", instanceId);
  const found = await existing();
  if (found) return { budget: await getEventBudget(db, found.id), created: false };
  const instance = await first(db, "SELECT id, status FROM event_instances WHERE id = ?", instanceId);
  if (!instance) fail("Event instance not found", 404);
  if (!PLANNING_STATUSES.includes(instance.status)) fail("A budget can only be started for an event that is still in planning (draft or open)", 409);
  const id = generateId("event_budget");
  const timestamp = isoTimestamp(now);
  try {
    await db.batch([
      db.prepare("INSERT INTO event_budgets (id, event_instance_id, created_at, updated_at, created_by_user_id) VALUES (?, ?, ?, ?, ?)")
        .bind(id, instanceId, timestamp, timestamp, actorId(actor)),
      audit(db, "create", actor, id, "event_budget", id, { eventInstanceId: instanceId }, timestamp)
    ]);
  } catch (error) {
    const raced = await existing();
    if (raced) return { budget: await getEventBudget(db, raced.id), created: false };
    throw error;
  }
  return { budget: await getEventBudget(db, id), created: true };
}

export async function addBudgetCategory(db, budgetId, input = {}, actor = null, { now = new Date() } = {}) {
  await requireBudget(db, budgetId);
  const name = requiredText(input.name, "Category name");
  await assertCategoryNameFree(db, budgetId, name);
  const id = generateId("budget_category");
  const timestamp = isoTimestamp(now);
  await commit(db, budgetId, [
    db.prepare("INSERT INTO event_budget_categories (id, budget_id, name, created_at, updated_at, created_by_user_id) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, budgetId, name, timestamp, timestamp, actorId(actor))
  ], audit(db, "category_add", actor, budgetId, "event_budget_category", id, { name }, timestamp), timestamp);
  return await getEventBudget(db, budgetId);
}

export async function renameBudgetCategory(db, budgetId, categoryId, input = {}, actor = null, { now = new Date() } = {}) {
  const category = await requireCategory(db, budgetId, categoryId);
  const name = requiredText(input.name, "Category name");
  if (name !== category.name) {
    await assertCategoryNameFree(db, budgetId, name, category.id);
    const timestamp = isoTimestamp(now);
    await commit(db, budgetId, [
      db.prepare("UPDATE event_budget_categories SET name = ?, updated_at = ? WHERE id = ?").bind(name, timestamp, category.id)
    ], audit(db, "category_rename", actor, budgetId, "event_budget_category", category.id, { from: category.name, to: name }, timestamp), timestamp);
  }
  return await getEventBudget(db, budgetId);
}

// Removing a category removes its line items with it.
export async function removeBudgetCategory(db, budgetId, categoryId, actor = null, { now = new Date() } = {}) {
  const category = await requireCategory(db, budgetId, categoryId);
  const removed = await first(db, "SELECT COUNT(*) AS line_items, COALESCE(SUM(price_cents), 0) AS total_cents FROM event_budget_line_items WHERE category_id = ?", category.id);
  const timestamp = isoTimestamp(now);
  await commit(db, budgetId, [
    db.prepare("DELETE FROM event_budget_line_items WHERE category_id = ?").bind(category.id),
    db.prepare("DELETE FROM event_budget_categories WHERE id = ?").bind(category.id)
  ], audit(db, "category_remove", actor, budgetId, "event_budget_category", category.id, { name: category.name, lineItems: removed.line_items, totalCents: removed.total_cents }, timestamp), timestamp);
  return await getEventBudget(db, budgetId);
}

export async function addBudgetLineItem(db, budgetId, input = {}, actor = null, { now = new Date() } = {}) {
  const category = await requireCategory(db, budgetId, input.category_id ?? input.categoryId);
  const name = requiredText(input.name, "Line item name");
  const description = optionalText(input.description, "Description");
  const price = priceCents(input.price_cents ?? input.priceCents);
  const id = generateId("budget_item");
  const timestamp = isoTimestamp(now);
  await commit(db, budgetId, [
    db.prepare("INSERT INTO event_budget_line_items (id, category_id, name, description, price_cents, created_at, updated_at, created_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, category.id, name, description, price, timestamp, timestamp, actorId(actor))
  ], audit(db, "line_item_add", actor, budgetId, "event_budget_line_item", id, { categoryId: category.id, name, priceCents: price }, timestamp), timestamp);
  return await getEventBudget(db, budgetId);
}

// Only the fields present in the input change.
export async function updateBudgetLineItem(db, budgetId, itemId, input = {}, actor = null, { now = new Date() } = {}) {
  const item = await requireLineItem(db, budgetId, itemId);
  const rawPrice = input.price_cents ?? input.priceCents;
  const name = input.name === undefined ? item.name : requiredText(input.name, "Line item name");
  const description = input.description === undefined ? item.description : optionalText(input.description, "Description");
  const price = rawPrice === undefined ? item.price_cents : priceCents(rawPrice);
  if (name !== item.name || description !== item.description || price !== item.price_cents) {
    const timestamp = isoTimestamp(now);
    await commit(db, budgetId, [
      db.prepare("UPDATE event_budget_line_items SET name = ?, description = ?, price_cents = ?, updated_at = ? WHERE id = ?").bind(name, description, price, timestamp, item.id)
    ], audit(db, "line_item_update", actor, budgetId, "event_budget_line_item", item.id, { name, priceCentsFrom: item.price_cents, priceCentsTo: price }, timestamp), timestamp);
  }
  return await getEventBudget(db, budgetId);
}

export async function removeBudgetLineItem(db, budgetId, itemId, actor = null, { now = new Date() } = {}) {
  const item = await requireLineItem(db, budgetId, itemId);
  const timestamp = isoTimestamp(now);
  await commit(db, budgetId, [
    db.prepare("DELETE FROM event_budget_line_items WHERE id = ?").bind(item.id)
  ], audit(db, "line_item_remove", actor, budgetId, "event_budget_line_item", item.id, { name: item.name, priceCents: item.price_cents }, timestamp), timestamp);
  return await getEventBudget(db, budgetId);
}
