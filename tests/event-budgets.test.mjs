import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.js';
import { createSponsorshipDb, DEMO_USERS } from './helpers/sponsorship-db.mjs';
import { sponsorHash } from '../functions/_lib/domain/sponsorships.js';
import { createDraftEventInstance } from '../functions/_lib/domain/event-planning.js';
import { updateBudgetLineItem } from '../functions/_lib/domain/event-budgets.js';

// Real SQLite with every migration applied, driven through the worker's routes.
async function setup(t) {
  const { db, close } = await createSponsorshipDb();
  t.after(close);
  for (const [name, userId] of Object.entries(DEMO_USERS)) {
    await db.prepare('INSERT INTO user_sessions(id,user_id,token_hash,created_at,expires_at) VALUES(?,?,?,?,?)')
      .bind(`session-${name}`, userId, await sponsorHash(`token-${name}`), '2026-01-01', '2099-01-01').run();
  }
  const draft = await createDraftEventInstance(db, { event_slug: 'hack-the-valley-2026', title: 'HTV 2027' }, { userId: DEMO_USERS.danny });
  return { env: { HTV_DB: db, HTV_AUTH_DEV_MODE: 'local' }, db, draft };
}

function call(env, path = '', { user = 'danny', method = 'GET', body, headers = {} } = {}) {
  return worker.fetch(new Request(`http://localhost:8788/api/admin/event-budgets${path}`, {
    method,
    headers: { ...(user ? { cookie: `htv_session=token-${user}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
}

async function startBudget(env, draft) {
  const response = await call(env, '', { method: 'POST', body: { event_instance_id: draft.id } });
  assert.equal(response.status, 201, await response.clone().text());
  return (await response.json()).budget;
}

async function act(env, budgetId, body, expectedStatus = 200) {
  const response = await call(env, `/${budgetId}`, { method: 'PATCH', body });
  assert.equal(response.status, expectedStatus, await response.clone().text());
  return await response.json();
}

test('budgets are limited to signed-in admins', async t => {
  const { env, db, draft } = await setup(t);
  assert.equal((await call(env, '', { user: null })).status, 401);
  assert.equal((await call(env, '', { user: 'member' })).status, 403);
  await db.prepare("INSERT INTO roles(id,user_id,role,scope_type,scope_id,created_at) VALUES('role-organizer',?,'organizer','global','*',?)").bind(DEMO_USERS.member, new Date().toISOString()).run();
  assert.equal((await call(env, '', { user: 'member' })).status, 403, 'organizers do not manage budgets');
  assert.equal((await call(env, '', { user: 'member', method: 'POST', body: { event_instance_id: draft.id } })).status, 403);
  const bootstrap = await call({ ...env, HTV_ADMIN_TOKEN: 'recovery', HTV_ADMIN_BOOTSTRAP_TOKEN_ENABLED: '1' }, '', { user: null, headers: { Authorization: 'Bearer recovery' } });
  assert.equal(bootstrap.status, 403, 'the recovery token is not a signed-in admin');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM event_budgets').first()).n, 0);
  for (const user of ['danny', 'alex']) assert.equal((await call(env, '', { user })).status, 200);
});

test('a budget starts from an event in planning, exactly once', async t => {
  const { env, db, draft } = await setup(t);
  let listing = await (await call(env)).json();
  assert.deepEqual(listing.budgets, []);
  assert.deepEqual(listing.eligibleEvents.map(event => [event.id, event.title, event.status]), [[draft.id, 'HTV 2027', 'draft']]);

  const budget = await startBudget(env, draft);
  assert.equal(budget.event_title, 'HTV 2027');
  assert.equal(budget.total_cents, 0);
  assert.deepEqual(budget.categories, []);

  const again = await call(env, '', { method: 'POST', body: { event_instance_id: draft.id } });
  assert.equal(again.status, 200);
  const repeated = await again.json();
  assert.equal(repeated.existing, true);
  assert.equal(repeated.budget.id, budget.id);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM event_budgets').first()).n, 1);

  listing = await (await call(env)).json();
  assert.deepEqual(listing.eligibleEvents, [], 'an event with a budget is no longer offered');
  assert.equal(listing.budgets.length, 1);

  assert.equal((await call(env, '', { method: 'POST', body: { event_instance_id: 'missing' } })).status, 404);
  assert.equal((await call(env, '', { method: 'POST', body: {} })).status, 400);
  const finished = await createDraftEventInstance(db, { event_slug: 'hack-the-valley-2026', title: 'Finished event' }, { userId: DEMO_USERS.danny });
  for (const status of ['closed', 'archived']) {
    await db.prepare('UPDATE event_instances SET status=? WHERE id=?').bind(status, finished.id).run();
    const refused = await call(env, '', { method: 'POST', body: { event_instance_id: finished.id } });
    assert.equal(refused.status, 409, status);
    assert.match((await refused.json()).error, /in planning/);
  }
  assert.equal((await call(env, '/missing')).status, 404);
});

test('categories and line items add up to category and budget totals', async t => {
  const { env, draft } = await setup(t);
  const { id } = await startBudget(env, draft);
  // The shape of the organizers' current budget spreadsheet.
  const sheet = {
    Venue: [['Venue rental', 'CSUB', 50000]],
    Food: [['Breakfast', 'Costco bagels/fruit/coffee, $5 × 75', 37500], ['Lunch', 'Pizza, $8 × 75', 60000], ['Dinner', 'Taco bar, $10 × 75', 75000], ['Snacks', 'Costco bulk, $4 × 75', 30000]],
    Swag: [['T-Shirts', 'Single-color print, $8.50 × 75', 63750], ['Buffer', 'Rounding/extras', 1250]],
  };
  let budget;
  for (const [category, items] of Object.entries(sheet)) {
    budget = (await act(env, id, { action: 'add_category', name: category })).budget;
    const categoryId = budget.categories.at(-1).id;
    for (const [name, description, price_cents] of items) {
      budget = (await act(env, id, { action: 'add_line_item', category_id: categoryId, name, description, price_cents })).budget;
    }
  }
  assert.deepEqual(budget.categories.map(category => [category.name, category.total_cents, category.items.length]), [['Venue', 50000, 1], ['Food', 202500, 4], ['Swag', 65000, 2]]);
  assert.equal(budget.total_cents, 317500);
  assert.deepEqual(budget.categories[1].items.map(item => item.name), ['Breakfast', 'Lunch', 'Dinner', 'Snacks'], 'items keep the order they were added in');
  assert.equal(budget.categories[1].items[1].description, 'Pizza, $8 × 75');

  const fetched = await (await call(env, `/${id}`)).json();
  assert.deepEqual(fetched.budget, budget);
  const [summary] = (await (await call(env)).json()).budgets;
  assert.deepEqual([summary.category_count, summary.line_item_count, summary.total_cents], [3, 7, 317500]);
});

test('line items can be repriced, edited, and removed; removing a category removes its items', async t => {
  const { env, db, draft } = await setup(t);
  const { id } = await startBudget(env, draft);
  let budget = (await act(env, id, { action: 'add_category', name: 'Food' })).budget;
  const food = budget.categories[0].id;
  budget = (await act(env, id, { action: 'add_line_item', category_id: food, name: 'Lunch', description: 'Pizza', price_cents: 60000 })).budget;
  budget = (await act(env, id, { action: 'add_line_item', category_id: food, name: 'Dinner', price_cents: 75000 })).budget;
  const [lunch, dinner] = budget.categories[0].items;
  assert.equal(dinner.description, null);

  budget = (await act(env, id, { action: 'update_line_item', item_id: lunch.id, price_cents: 64000 })).budget;
  assert.deepEqual([budget.categories[0].items[0].name, budget.categories[0].items[0].description, budget.categories[0].items[0].price_cents], ['Lunch', 'Pizza', 64000], 'only the supplied field changes');
  assert.equal(budget.total_cents, 139000);
  budget = (await act(env, id, { action: 'update_line_item', item_id: lunch.id, name: 'Lunch (pizza)', description: '' })).budget;
  assert.deepEqual([budget.categories[0].items[0].name, budget.categories[0].items[0].description], ['Lunch (pizza)', null]);

  budget = (await act(env, id, { action: 'remove_line_item', item_id: dinner.id })).budget;
  assert.equal(budget.total_cents, 64000);
  await act(env, id, { action: 'remove_line_item', item_id: dinner.id }, 404);

  budget = (await act(env, id, { action: 'rename_category', category_id: food, name: 'Food & drinks' })).budget;
  assert.equal(budget.categories[0].name, 'Food & drinks');
  budget = (await act(env, id, { action: 'remove_category', category_id: food })).budget;
  assert.deepEqual(budget.categories, []);
  assert.equal(budget.total_cents, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM event_budget_line_items').first()).n, 0);

  const actions = (await db.prepare("SELECT action, actor_user_id FROM audit_events WHERE scope_type='event_budget' AND scope_id=? ORDER BY rowid").bind(id).all()).results;
  assert.deepEqual(actions.map(row => row.action), ['event_budget.create', 'event_budget.category_add', 'event_budget.line_item_add', 'event_budget.line_item_add', 'event_budget.line_item_update', 'event_budget.line_item_update', 'event_budget.line_item_remove', 'event_budget.category_rename', 'event_budget.category_remove']);
  assert.ok(actions.every(row => row.actor_user_id === DEMO_USERS.danny));
});

test('invalid budget input is refused without changing the budget', async t => {
  const { env, db, draft } = await setup(t);
  const { id } = await startBudget(env, draft);
  const budget = (await act(env, id, { action: 'add_category', name: 'Food' })).budget;
  const food = budget.categories[0].id;

  await act(env, id, { action: 'add_category', name: '   ' }, 400);
  await act(env, id, { action: 'add_category', name: 'x'.repeat(121) }, 400);
  assert.match((await act(env, id, { action: 'add_category', name: ' food ' }, 409)).error, /already has a "food" category/);
  await act(env, id, { action: 'add_category', name: 'Venue' });
  await act(env, id, { action: 'rename_category', category_id: food, name: 'VENUE' }, 409);
  await act(env, id, { action: 'rename_category', category_id: food, name: 'FOOD' });

  for (const price_cents of [undefined, null, '600', 600.5, -1, Number.MAX_SAFE_INTEGER]) {
    await act(env, id, { action: 'add_line_item', category_id: food, name: 'Lunch', price_cents }, 400);
  }
  await act(env, id, { action: 'add_line_item', category_id: food, price_cents: 100 }, 400);
  await act(env, id, { action: 'add_line_item', category_id: 'missing', name: 'Lunch', price_cents: 100 }, 404);
  await act(env, id, { action: 'add_line_item', name: 'Lunch', price_cents: 100 }, 400);
  await act(env, id, { action: 'paint_it_blue' }, 400);
  await act(env, 'missing', { action: 'add_category', name: 'Food' }, 404);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM event_budget_line_items').first()).n, 0);
  assert.equal((await call(env, `/${id}`, { method: 'DELETE' })).status, 405);
});

test('a budget cannot change another budget’s categories or line items', async t => {
  const { env, db, draft } = await setup(t);
  const first = await startBudget(env, draft);
  const otherDraft = await createDraftEventInstance(db, { event_slug: 'hack-the-valley-2026', title: 'Hack Hours spring' }, { userId: DEMO_USERS.danny });
  const second = await startBudget(env, otherDraft);
  let budget = (await act(env, first.id, { action: 'add_category', name: 'Food' })).budget;
  const category = budget.categories[0].id;
  budget = (await act(env, first.id, { action: 'add_line_item', category_id: category, name: 'Lunch', price_cents: 60000 })).budget;
  const item = budget.categories[0].items[0].id;

  await act(env, second.id, { action: 'add_line_item', category_id: category, name: 'Sneaky', price_cents: 1 }, 404);
  await act(env, second.id, { action: 'rename_category', category_id: category, name: 'Renamed' }, 404);
  await act(env, second.id, { action: 'remove_category', category_id: category }, 404);
  await act(env, second.id, { action: 'update_line_item', item_id: item, price_cents: 1 }, 404);
  await act(env, second.id, { action: 'remove_line_item', item_id: item }, 404);
  await act(env, second.id, { action: 'add_category', name: 'Food' });
  assert.equal((await (await call(env, `/${first.id}`)).json()).budget.total_cents, 60000);
});

test('a retried line item add is stored once', async t => {
  const { env, db, draft } = await setup(t);
  const { id } = await startBudget(env, draft);
  const food = (await act(env, id, { action: 'add_category', name: 'Food' })).budget.categories[0].id;
  const add = { action: 'add_line_item', category_id: food, item_id: `budget_item_${'a1'.repeat(16)}`, name: 'Lunch', description: 'Pizza', price_cents: 60000 };

  const first = (await act(env, id, add)).budget;
  assert.equal(first.categories[0].items[0].id, add.item_id);
  // The response was lost, so the page sends the same add again.
  const retried = (await act(env, id, add)).budget;
  assert.deepEqual(retried, first);
  assert.equal(retried.total_cents, 60000, 'the expense is counted once');
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action='event_budget.line_item_add'").first()).n, 1);

  // A later edit is not undone by one more late retry of the original add.
  await act(env, id, { action: 'update_line_item', item_id: add.item_id, price_cents: 64000 });
  assert.equal((await act(env, id, add)).budget.total_cents, 64000);

  const otherDraft = await createDraftEventInstance(db, { event_slug: 'hack-the-valley-2026', title: 'Other event' }, { userId: DEMO_USERS.danny });
  const other = await startBudget(env, otherDraft);
  const otherCategory = (await act(env, other.id, { action: 'add_category', name: 'Food' })).budget.categories[0].id;
  await act(env, other.id, { ...add, category_id: otherCategory }, 409);
  for (const item_id of ['lunch', 'budget_item_XYZ', `budget_item_${'a1'.repeat(15)}`, "budget_item_' OR 1=1 --"]) {
    await act(env, id, { ...add, item_id }, 400);
  }
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM event_budget_line_items').first()).n, 1);
  const unnamed = (await act(env, id, { action: 'add_line_item', category_id: food, name: 'Dinner', price_cents: 75000 })).budget;
  assert.match(unnamed.categories[0].items[1].id, /^budget_item_[a-f0-9]{32}$/, 'an add without item_id still gets a server id');
});

test('editing one field of a line item never rewrites the others', async t => {
  const { env, db, draft } = await setup(t);
  const { id } = await startBudget(env, draft);
  const food = (await act(env, id, { action: 'add_category', name: 'Food' })).budget.categories[0].id;
  const item = (await act(env, id, { action: 'add_line_item', category_id: food, name: 'Lunch', description: 'Pizza', price_cents: 60000 })).budget.categories[0].items[0];

  // Another organizer reprices the item after this save has read it but
  // before it writes: the change lands in the gap just ahead of the batch.
  const racing = {
    prepare: sql => db.prepare(sql),
    async batch(statements) {
      await db.prepare('UPDATE event_budget_line_items SET price_cents = 70000 WHERE id = ?').bind(item.id).run();
      return db.batch(statements);
    },
  };
  const budget = await updateBudgetLineItem(racing, id, item.id, { description: 'Pizza and salad' }, { userId: DEMO_USERS.alex });
  assert.deepEqual([budget.categories[0].items[0].description, budget.categories[0].items[0].price_cents], ['Pizza and salad', 70000], 'the description edit keeps the newer price');

  const events = (await db.prepare("SELECT metadata_json FROM audit_events WHERE action='event_budget.line_item_update' ORDER BY rowid").all()).results.map(row => JSON.parse(row.metadata_json));
  assert.deepEqual(events.at(-1).fields, ['description']);
  await act(env, id, { action: 'update_line_item', item_id: item.id, name: 'Lunch', description: 'Pizza and salad', price_cents: 72000 });
  const latest = JSON.parse((await db.prepare("SELECT metadata_json FROM audit_events WHERE action='event_budget.line_item_update' ORDER BY rowid DESC LIMIT 1").first()).metadata_json);
  assert.deepEqual([latest.fields, latest.priceCentsFrom, latest.priceCentsTo], [['price_cents'], 70000, 72000], 'submitted fields that did not change are not written');
});
