import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.js';
import { createSponsorshipDb, DEMO_USERS } from './helpers/sponsorship-db.mjs';
import { sponsorHash } from '../functions/_lib/domain/sponsorships.js';

async function setup(t) {
  const { db, close } = await createSponsorshipDb();
  t.after(close);
  for (const [name, userId] of Object.entries(DEMO_USERS)) {
    await db.prepare('INSERT INTO user_sessions(id,user_id,token_hash,created_at,expires_at) VALUES(?,?,?,?,?)')
      .bind(`session-${name}`, userId, await sponsorHash(`token-${name}`), '2026-01-01', '2099-01-01').run();
  }
  const env = { HTV_DB: db, HTV_AUTH_DEV_MODE: 'local' };
  const campaign = await send(env, '/campaigns', { method: 'POST', body: { name: 'HTV 2027', year: 2027 } }, 201);
  return { env, db, campaign: campaign.item };
}

function call(env, path, { user = 'danny', method = 'GET', body, headers = {} } = {}) {
  const write = method !== 'GET';
  return worker.fetch(new Request(`http://localhost:8788/api/admin/sponsorships${path}`, {
    method,
    headers: { ...(user ? { cookie: `htv_session=token-${user}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(write ? { 'Idempotency-Key': crypto.randomUUID() } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
}

async function send(env, path, options, expectedStatus = 200) {
  const response = await call(env, path, options);
  assert.equal(response.status, expectedStatus, await response.clone().text());
  return await response.json();
}

const packet = (env, campaign) => send(env, `/campaigns/${campaign.id}/packet`);
const count = async (db, table) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;

test('a campaign packet holds named tiers and each tier’s benefits', async t => {
  const { env, campaign } = await setup(t);
  assert.deepEqual((await packet(env, campaign)).tiers, []);

  // The tiers on the current public sponsorship page.
  const tiers = {
    Bronze: [25000, [['Logo on website', 'Sponsors section placement'], ['Social media recognition', 'Tagged posts across platforms']]],
    Silver: [50000, [['All Bronze benefits included', ''], ['Recruiting table access', 'Connect directly with students'], ['Judge participation', 'Evaluate final projects']]],
    'In-kind partner': [null, []],
  };
  for (const [name, [amount_cents, benefits]] of Object.entries(tiers)) {
    const tier = (await send(env, '/tiers', { method: 'POST', body: { campaign_id: campaign.id, name, ...(amount_cents === null ? {} : { amount_cents }) } }, 201)).item;
    assert.equal(tier.revision, 1);
    for (const [benefit, description] of benefits) await send(env, '/benefits', { method: 'POST', body: { tier_id: tier.id, name: benefit, description } }, 201);
  }

  const saved = await packet(env, campaign);
  assert.equal(saved.campaign.name, 'HTV 2027');
  assert.deepEqual(saved.tiers.map(tier => [tier.name, tier.amount_cents, tier.benefits.map(benefit => benefit.name)]), [
    ['Bronze', 25000, ['Logo on website', 'Social media recognition']],
    ['Silver', 50000, ['All Bronze benefits included', 'Recruiting table access', 'Judge participation']],
    ['In-kind partner', null, []],
  ]);
  assert.equal(saved.tiers[0].benefits[0].description, 'Sponsors section placement');

  const other = (await send(env, '/campaigns', { method: 'POST', body: { name: 'Hack Hours 2027', year: 2027 } }, 201)).item;
  assert.deepEqual((await packet(env, other)).tiers, [], 'each campaign has its own packet');
  await send(env, '/tiers', { method: 'POST', body: { campaign_id: other.id, name: 'Bronze' } }, 201);
  await send(env, '/campaigns/missing/packet', {}, 404);
});

test('the packet follows sponsorship workspace access: organizers and admins only', async t => {
  const { env, db, campaign } = await setup(t);
  const body = { campaign_id: campaign.id, name: 'Gold' };
  assert.equal((await call(env, `/campaigns/${campaign.id}/packet`, { user: null })).status, 401);
  assert.equal((await call(env, `/campaigns/${campaign.id}/packet`, { user: 'member' })).status, 403);
  assert.equal((await call(env, '/tiers', { user: 'member', method: 'POST', body })).status, 403);
  assert.equal((await call(env, '/tiers', { method: 'POST', body, headers: { Origin: 'https://other.example' } })).status, 403);
  assert.equal(await count(db, 'sponsorship_tiers'), 0);
  await db.prepare("INSERT INTO roles(id,user_id,role,scope_type,scope_id,created_at) VALUES('role-organizer',?,'organizer','global','*',?)").bind(DEMO_USERS.member, new Date().toISOString()).run();
  const tier = (await send(env, '/tiers', { user: 'member', method: 'POST', body }, 201)).item;
  assert.equal(tier.created_by_user_id, DEMO_USERS.member);
  await send(env, `/campaigns/${campaign.id}/packet`, { user: 'member' });
});

test('packet edits need the current revision and a retried save is stored once', async t => {
  const { env, db, campaign } = await setup(t);
  const headers = { 'Idempotency-Key': 'packet-retry-key' };
  const body = { campaign_id: campaign.id, name: 'Gold', amount_cents: 100000 };
  const tier = (await send(env, '/tiers', { method: 'POST', body, headers }, 201)).item;
  assert.deepEqual((await send(env, '/tiers', { method: 'POST', body, headers }, 201)).item, tier, 'the retry returns the saved tier');
  assert.equal(await count(db, 'sponsorship_tiers'), 1);
  await send(env, '/tiers', { method: 'POST', body: { ...body, name: 'Platinum' }, headers }, 409);
  await send(env, '/tiers', { method: 'POST', body, headers: { 'Idempotency-Key': '' } }, 400);

  assert.match((await send(env, '/tiers', { method: 'POST', body: { campaign_id: campaign.id, name: ' gold ' } }, 409)).error, /already has a "gold" tier/);
  for (const invalid of [{ name: '' }, { name: 'Silver', amount_cents: 12.5 }, { name: 'Silver', amount_cents: -1 }, { name: 'Silver', amount_cents: '500' }]) {
    await send(env, '/tiers', { method: 'POST', body: { campaign_id: campaign.id, ...invalid } }, 400);
  }
  await send(env, '/tiers', { method: 'POST', body: { campaign_id: 'missing', name: 'Silver' } }, 404);
  await send(env, '/benefits', { method: 'POST', body: { tier_id: 'missing', name: 'Logo' } }, 404);
  await send(env, '/benefits', { method: 'POST', body: { tier_id: tier.id, name: '' } }, 400);

  await send(env, `/tiers/${tier.id}`, { method: 'PATCH', body: { name: 'Gold partner' } }, 409);
  const renamed = (await send(env, `/tiers/${tier.id}`, { method: 'PATCH', body: { revision: 1, name: 'Gold partner' } })).item;
  assert.deepEqual([renamed.name, renamed.amount_cents, renamed.revision], ['Gold partner', 100000, 2], 'fields that were not sent are kept');
  await send(env, `/tiers/${tier.id}`, { method: 'PATCH', body: { revision: 1, name: 'Stale edit' } }, 409);
  const cleared = (await send(env, `/tiers/${tier.id}`, { method: 'PATCH', body: { revision: 2, amount_cents: null } })).item;
  assert.equal(cleared.amount_cents, null);
  const second = (await send(env, '/campaigns', { method: 'POST', body: { name: 'Other', year: 2027 } }, 201)).item;
  await send(env, `/tiers/${tier.id}`, { method: 'PATCH', body: { revision: 3, campaign_id: second.id } }, 400);

  const benefit = (await send(env, '/benefits', { method: 'POST', body: { tier_id: tier.id, name: 'Opening remarks' } }, 201)).item;
  const edited = (await send(env, `/benefits/${benefit.id}`, { method: 'PATCH', body: { revision: 1, description: 'Address all participants' } })).item;
  assert.deepEqual([edited.name, edited.description, edited.revision], ['Opening remarks', 'Address all participants', 2]);
  const audited = (await db.prepare("SELECT action FROM audit_events WHERE action LIKE 'sponsorship.packet.%' ORDER BY rowid").all()).results.map(row => row.action);
  assert.deepEqual(audited, ['sponsorship.packet.tiers.create', 'sponsorship.packet.tiers.update', 'sponsorship.packet.tiers.update', 'sponsorship.packet.benefits.create', 'sponsorship.packet.benefits.update']);
});

test('removing a tier removes its benefits; stale removals are refused', async t => {
  const { env, db, campaign } = await setup(t);
  const gold = (await send(env, '/tiers', { method: 'POST', body: { campaign_id: campaign.id, name: 'Gold' } }, 201)).item;
  const silver = (await send(env, '/tiers', { method: 'POST', body: { campaign_id: campaign.id, name: 'Silver' } }, 201)).item;
  const remarks = (await send(env, '/benefits', { method: 'POST', body: { tier_id: gold.id, name: 'Opening remarks' } }, 201)).item;
  await send(env, '/benefits', { method: 'POST', body: { tier_id: gold.id, name: 'Workshop' } }, 201);
  const table = (await send(env, '/benefits', { method: 'POST', body: { tier_id: silver.id, name: 'Recruiting table' } }, 201)).item;

  await send(env, `/benefits/${remarks.id}`, { method: 'DELETE' }, 409);
  await send(env, `/benefits/${remarks.id}?revision=7`, { method: 'DELETE' }, 409);
  const headers = { 'Idempotency-Key': 'remove-remarks' };
  assert.deepEqual(await send(env, `/benefits/${remarks.id}?revision=1`, { method: 'DELETE', headers }), { ok: true, deleted: true, id: remarks.id });
  assert.deepEqual(await send(env, `/benefits/${remarks.id}?revision=1`, { method: 'DELETE', headers }), { ok: true, deleted: true, id: remarks.id }, 'a retried removal succeeds again');
  await send(env, `/benefits/${remarks.id}?revision=1`, { method: 'DELETE' }, 404);

  await send(env, `/tiers/${gold.id}?revision=1`, { method: 'DELETE' });
  const remaining = await packet(env, campaign);
  assert.deepEqual(remaining.tiers.map(tier => [tier.name, tier.benefits.map(benefit => benefit.id)]), [['Silver', [table.id]]]);
  assert.equal(await count(db, 'sponsorship_tier_benefits'), 1);
  await send(env, '/tiers', { method: 'POST', body: { campaign_id: campaign.id, name: 'Gold' } }, 201);
});

test('archived campaigns keep their packet but take no new tiers', async t => {
  const { env, campaign } = await setup(t);
  await send(env, '/tiers', { method: 'POST', body: { campaign_id: campaign.id, name: 'Gold' } }, 201);
  await send(env, `/campaigns/${campaign.id}`, { method: 'PATCH', body: { revision: campaign.revision, archived_at: new Date().toISOString() } });
  assert.match((await send(env, '/tiers', { method: 'POST', body: { campaign_id: campaign.id, name: 'Silver' } }, 400)).error, /active campaign/);
  const saved = await packet(env, campaign);
  assert.ok(saved.campaign.archived_at);
  assert.deepEqual(saved.tiers.map(tier => tier.name), ['Gold']);
});
