import { getDb, handleErrors, jsonResponse, methodNotAllowed, readJson, requireAdminSession } from "../../../_lib/event-platform.js";
import { createEventBudget, listBudgetableEventInstances, listEventBudgets } from "../../../_lib/domain/event-budgets.js";

export async function onRequestGet(context) {
  return handleErrors(async () => {
    await requireAdminSession(context.request, context.env);
    const db = getDb(context.env);
    return jsonResponse({ ok: true, budgets: await listEventBudgets(db), eligibleEvents: await listBudgetableEventInstances(db) });
  });
}

export async function onRequestPost(context) {
  return handleErrors(async () => {
    const access = await requireAdminSession(context.request, context.env);
    const input = await readJson(context.request);
    const { budget, created } = await createEventBudget(getDb(context.env), input.event_instance_id ?? input.eventInstanceId, { userId: access.user.id });
    return jsonResponse({ ok: true, budget, existing: !created }, { status: created ? 201 : 200 });
  });
}

export async function onRequest(context) { return methodNotAllowed(["GET", "POST"]); }
