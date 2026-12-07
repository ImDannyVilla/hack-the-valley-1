import { getDb, handleErrors, jsonResponse, methodNotAllowed, readJson, requireAdminSession } from "../../../_lib/event-platform.js";
import {
  addBudgetCategory, addBudgetLineItem, getEventBudget, removeBudgetCategory,
  removeBudgetLineItem, renameBudgetCategory, updateBudgetLineItem
} from "../../../_lib/domain/event-budgets.js";

export async function onRequestGet(context) {
  return handleErrors(async () => {
    await requireAdminSession(context.request, context.env);
    const budget = await getEventBudget(getDb(context.env), context.params.id);
    if (!budget) throw Object.assign(new Error("Budget not found"), { status: 404 });
    return jsonResponse({ ok: true, budget });
  });
}

// Every action answers with the whole budget, so the page redraws from one
// response and its totals always match what was saved.
export async function onRequestPatch(context) {
  return handleErrors(async () => {
    const access = await requireAdminSession(context.request, context.env);
    const db = getDb(context.env);
    const input = await readJson(context.request);
    const action = String(input.action || "").trim();
    const budgetId = context.params.id;
    const actor = { userId: access.user.id };
    const categoryId = input.category_id ?? input.categoryId;
    const itemId = input.item_id ?? input.itemId;
    let budget;
    if (action === "add_category") budget = await addBudgetCategory(db, budgetId, input, actor);
    else if (action === "rename_category") budget = await renameBudgetCategory(db, budgetId, categoryId, input, actor);
    else if (action === "remove_category") budget = await removeBudgetCategory(db, budgetId, categoryId, actor);
    else if (action === "add_line_item") budget = await addBudgetLineItem(db, budgetId, input, actor);
    else if (action === "update_line_item") budget = await updateBudgetLineItem(db, budgetId, itemId, input, actor);
    else if (action === "remove_line_item") budget = await removeBudgetLineItem(db, budgetId, itemId, actor);
    else throw Object.assign(new Error("Unknown budget action."), { status: 400 });
    return jsonResponse({ ok: true, budget });
  });
}

export async function onRequest(context) { return methodNotAllowed(["GET", "PATCH"]); }
