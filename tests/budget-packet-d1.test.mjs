import test from 'node:test';
import assert from 'node:assert/strict';
import { realD1, DEMO_USERS } from './helpers/real-d1.mjs';
import { createDraftEventInstance } from '../functions/_lib/domain/event-planning.js';
import {
  addBudgetCategory, addBudgetLineItem, createEventBudget, getEventBudget,
  removeBudgetCategory, renameBudgetCategory, updateBudgetLineItem
} from '../functions/_lib/domain/event-budgets.js';
import { mutateSponsor } from '../functions/_lib/domain/sponsorships.js';
import { getSponsorshipPacket, mutatePacketRecord, removePacketRecord } from '../functions/_lib/domain/sponsorship-packet.js';

// Budgets and the sponsorship packet against the actual local D1 engine:
// transactions, constraints, and what happens when two saves arrive together.
const actor = { userId: DEMO_USERS.danny };
let sequence = 0;
const options = key => ({ actorUserId: DEMO_USERS.danny, key: key || `budget-packet-d1-${++sequence}` });
const count = async (db, table, where = '1=1', values = []) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).bind(...values).first()).n;
const statuses = results => results.map(result => result.status === 'fulfilled' ? 'ok' : result.reason.status);

test('actual local D1 keeps budgets consistent under concurrent saves', async t => {
  const db = await realD1(t, 'budget-tests');
  const draft = await createDraftEventInstance(db, { event_slug: 'hack-the-valley-2026', title: 'HTV 2027' }, actor);

  const started = await Promise.all([createEventBudget(db, draft.id, actor), createEventBudget(db, draft.id, actor)]);
  assert.equal(started[0].budget.id, started[1].budget.id, 'both requests get the same budget');
  assert.equal(await count(db, 'event_budgets'), 1);
  assert.equal(await count(db, 'audit_events', "action='event_budget.create'"), 1);
  const budgetId = started[0].budget.id;

  await t.test('the same category added twice at once is stored once; the other save is told why', async () => {
    const results = await Promise.allSettled([addBudgetCategory(db, budgetId, { name: 'Food' }, actor), addBudgetCategory(db, budgetId, { name: 'food' }, actor)]);
    assert.deepEqual(statuses(results).sort(), [409, 'ok']);
    assert.match(results.find(result => result.status === 'rejected').reason.message, /already has a/);
    assert.equal(await count(db, 'event_budget_categories'), 1);
    assert.equal(await count(db, 'audit_events', "action='event_budget.category_add'"), 1, 'a refused save leaves no audit event');
  });

  await t.test('line items, repricing, renaming, and totals round-trip', async () => {
    let budget = await getEventBudget(db, budgetId);
    const food = budget.categories[0].id;
    await addBudgetLineItem(db, budgetId, { category_id: food, name: 'Lunch', description: 'Pizza', price_cents: 60000 }, actor);
    budget = await addBudgetLineItem(db, budgetId, { category_id: food, name: 'T-Shirts', price_cents: 63750 }, actor);
    assert.equal(budget.total_cents, 123750);
    budget = await updateBudgetLineItem(db, budgetId, budget.categories[0].items[0].id, { price_cents: 64000 }, actor);
    budget = await renameBudgetCategory(db, budgetId, food, { name: 'Food & swag' }, actor);
    assert.deepEqual([budget.categories[0].name, budget.categories[0].total_cents, budget.total_cents], ['Food & swag', 127750, 127750]);
    assert.deepEqual(budget.categories[0].items.map(item => [item.name, item.description, item.price_cents]), [['Lunch', 'Pizza', 64000], ['T-Shirts', null, 63750]]);
  });

  await t.test('the same named line item added twice at once is stored and counted once', async () => {
    const { categories: [category] } = await getEventBudget(db, budgetId);
    const before = (await getEventBudget(db, budgetId)).total_cents;
    const add = { category_id: category.id, item_id: `budget_item_${'c3'.repeat(16)}`, name: 'Snacks', price_cents: 30000 };
    const results = await Promise.all([addBudgetLineItem(db, budgetId, add, actor), addBudgetLineItem(db, budgetId, add, actor)]);
    assert.equal(await count(db, 'event_budget_line_items', 'id = ?', [add.item_id]), 1);
    assert.equal((await getEventBudget(db, budgetId)).total_cents, before + 30000);
    assert.equal(await count(db, 'audit_events', "action='event_budget.line_item_add' AND target_id = ?", [add.item_id]), 1);
    assert.ok(results.every(budget => budget.id === budgetId));
  });

  await t.test('a line item added while its category is being removed never survives or errors out', async () => {
    const { categories: [category] } = await getEventBudget(db, budgetId);
    const results = await Promise.allSettled([
      removeBudgetCategory(db, budgetId, category.id, actor),
      addBudgetLineItem(db, budgetId, { category_id: category.id, name: 'Late addition', price_cents: 100 }, actor),
    ]);
    assert.equal(results[0].status, 'fulfilled');
    assert.ok(['ok', 404, 409].includes(statuses(results)[1]), `unexpected outcome: ${results[1].reason?.message}`);
    assert.equal(await count(db, 'event_budget_categories'), 0);
    assert.equal(await count(db, 'event_budget_line_items'), 0);
    assert.equal((await getEventBudget(db, budgetId)).total_cents, 0);
  });
});

test('actual local D1 keeps the sponsorship packet consistent under concurrent saves', async t => {
  const db = await realD1(t, 'packet-tests');
  const campaign = (await mutateSponsor(db, 'campaigns', null, { name: 'HTV 2027', year: 2027 }, options())).body.item;

  await t.test('a retried tier save commits once and returns the saved response', async () => {
    const input = { campaign_id: campaign.id, name: 'Gold', amount_cents: 100000 };
    const [first, second] = await Promise.all([mutatePacketRecord(db, 'tiers', null, input, options('same-tier-key')), mutatePacketRecord(db, 'tiers', null, input, options('same-tier-key'))]);
    assert.deepEqual(first, second);
    assert.equal(first.status, 201);
    assert.equal(await count(db, 'sponsorship_tiers'), 1);
  });

  await t.test('two people adding the same tier name store one tier', async () => {
    const results = await Promise.allSettled([
      mutatePacketRecord(db, 'tiers', null, { campaign_id: campaign.id, name: 'Silver' }, options()),
      mutatePacketRecord(db, 'tiers', null, { campaign_id: campaign.id, name: 'silver' }, options()),
    ]);
    assert.deepEqual(statuses(results).sort(), [409, 'ok']);
    assert.equal(await count(db, 'sponsorship_tiers'), 2);
  });

  await t.test('conflicting edits apply once; removing a tier removes its benefits in the same transaction', async () => {
    const { tiers } = await getSponsorshipPacket(db, campaign.id);
    const gold = tiers.find(tier => tier.name === 'Gold');
    const edits = await Promise.allSettled([
      mutatePacketRecord(db, 'tiers', gold.id, { revision: gold.revision, amount_cents: 120000 }, options()),
      mutatePacketRecord(db, 'tiers', gold.id, { revision: gold.revision, amount_cents: 150000 }, options()),
    ]);
    assert.deepEqual(statuses(edits).sort(), [409, 'ok']);
    const edited = (await getSponsorshipPacket(db, campaign.id)).tiers.find(tier => tier.id === gold.id).revision;
    for (const name of ['Opening remarks', 'Workshop']) await mutatePacketRecord(db, 'benefits', null, { tier_id: gold.id, name }, options());
    await assert.rejects(removePacketRecord(db, 'tiers', gold.id, { revision: edited }, options()), { status: 409 }, 'benefits were added since this revision was read');
    assert.equal(await count(db, 'sponsorship_tier_benefits'), 2);

    // A benefit added while the tier is being removed is never left behind,
    // and the removal never takes a benefit it had not seen.
    const current = (await getSponsorshipPacket(db, campaign.id)).tiers.find(tier => tier.id === gold.id).revision;
    const race = await Promise.allSettled([
      removePacketRecord(db, 'tiers', gold.id, { revision: current }, options('remove-gold')),
      mutatePacketRecord(db, 'benefits', null, { tier_id: gold.id, name: 'Late benefit' }, options()),
    ]);
    const [removal, addition] = statuses(race);
    assert.ok((removal === 'ok') !== (addition === 'ok'), `exactly one of the two saves wins: ${removal} / ${addition}`);
    if (removal !== 'ok') {
      assert.equal(await count(db, 'sponsorship_tier_benefits'), 3, 'the late benefit was kept and the tier with it');
      const latest = (await getSponsorshipPacket(db, campaign.id)).tiers.find(tier => tier.id === gold.id).revision;
      await removePacketRecord(db, 'tiers', gold.id, { revision: latest }, options('remove-gold-again'));
    } else {
      assert.deepEqual(await removePacketRecord(db, 'tiers', gold.id, { revision: current }, options('remove-gold')), race[0].value, 'a retried removal returns the saved response');
    }
    assert.equal(await count(db, 'sponsorship_tier_benefits'), 0);
    // Either spelling may have won the earlier same-name race.
    assert.deepEqual((await getSponsorshipPacket(db, campaign.id)).tiers.map(tier => tier.name.toLowerCase()), ['silver']);
  });
});
