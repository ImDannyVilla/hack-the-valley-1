import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker.js';
import { createSponsorshipDb, DEMO_USERS } from './helpers/sponsorship-db.mjs';
import { sponsorHash } from '../functions/_lib/domain/sponsorships.js';

const origin = 'http://localhost:8788';
const html = () => readFileSync(new URL('../public/admin.html', import.meta.url), 'utf8');

test('events are list-first with a closed editor, readable dates, and retained secondary actions', () => {
  const page = html();
  assert.match(page, /id="event-form"[^>]*hidden/);
  assert.match(page, /id="create-event"/);
  assert.match(page, /function eventInstanceRows[\s\S]*\.sort\(/);
  assert.match(page, /event_instance_id: editingInstanceId/);
  assert.match(page, /Intl\.DateTimeFormat/);
  for (const action of ['data-cockpit-row', 'data-edit-row', 'data-signups-row', 'data-checkins-row', 'data-export-row']) assert.match(page, new RegExp(action));
  assert.match(page, /id="walkin-form"/);
  assert.match(page, /id="walkin-toggle"/);
  const organizer = readFileSync(new URL('../public/organizer.html', import.meta.url), 'utf8');
  assert.match(organizer, /id="walkin-toggle"/);
  assert.match(organizer, /id="walkin-form" hidden/);
  assert.match(readFileSync(new URL('../public/organizer.js', import.meta.url), 'utf8'), /payload\.walk_in = true/);
});

test('walk-in creates direct attendance without signup, deduplicates email and retry, survives fresh readback', async t => {
  const { db, close } = await createSponsorshipDb(); t.after(close);
  await db.prepare('INSERT INTO user_sessions(id,user_id,token_hash,created_at,expires_at) VALUES (?,?,?,?,?)')
    .bind('walkin-session', DEMO_USERS.member, await sponsorHash('walkin-member'), '2026-01-01', '2099-01-01').run();
  await db.prepare('INSERT INTO user_sessions(id,user_id,token_hash,created_at,expires_at) VALUES (?,?,?,?,?)')
    .bind('walkin-admin-session', DEMO_USERS.alex, await sponsorHash('granular-alex'), '2026-01-01', '2099-01-01').run();
  await db.prepare("INSERT INTO roles(id,user_id,role,scope_type,scope_id,created_at) VALUES ('walkin-role',?,'organizer','event','synthetic-event','2026-01-01')").bind(DEMO_USERS.member).run();
  for (const slug of ['synthetic-event', 'other-event']) {
    await db.prepare("INSERT INTO events(slug,title,status,created_at,updated_at) VALUES(?,?,'open','2026-01-01','2026-01-01')").bind(slug, slug).run();
    await db.prepare("INSERT INTO event_instances(id,event_slug,instance_key,status,created_at,updated_at) VALUES(?,?,'one','open','2026-01-01','2026-01-01')").bind(`inst_${slug}`, slug).run();
  }
  await db.prepare("INSERT INTO signups(id,event_slug,event_instance_id,user_id,name,created_at,updated_at) VALUES('advance','synthetic-event','inst_synthetic-event',?,'Member Demo','2026-01-01','2026-01-01')").bind(DEMO_USERS.member).run();
  const adminEdit = await worker.fetch(new Request(`${origin}/api/events/synthetic-event`, { method: 'PATCH', headers: { Cookie: 'htv_session=granular-alex', Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Should not change', event_instance_id: 'inst_other-event' }) }), { HTV_DB: db });
  // A selected instance from another series must not partially update the parent.
  assert.equal(adminEdit.status, 404);
  assert.equal((await db.prepare("SELECT title FROM events WHERE slug='synthetic-event'").first()).title, 'synthetic-event');
  const call = (slug, body) => worker.fetch(new Request(`${origin}/api/events/${slug}/checkins`, { method: 'POST', headers: { Cookie: 'htv_session=walkin-member', Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { HTV_DB: db });
  const cockpit = async () => {
    const response = await worker.fetch(new Request(`${origin}/api/events/synthetic-event/instances/inst_synthetic-event/cockpit`, { headers: { Cookie: 'htv_session=walkin-member' } }), { HTV_DB: db });
    assert.equal(response.status, 200, await response.clone().text()); return response.json();
  };
  const base = { walk_in: true, event_instance_id: 'inst_synthetic-event', attendance_consent: true, emergency_contact_name: 'Safety Person', emergency_contact_phone: '555-123-4567' };
  assert.equal((await call('other-event', { ...base, email: 'new@example.com', name: 'New Person' })).status, 403);
  assert.equal((await call('synthetic-event', { ...base, event_instance_id: 'inst_other-event', email: 'new@example.com', name: 'New Person' })).status, 404);
  assert.equal((await call('synthetic-event', { ...base, attendance_consent: false, email: 'new@example.com', name: 'New Person' })).status, 400);
  assert.equal((await call('synthetic-event', { walk_in: true, event_instance_id: base.event_instance_id, attendance_consent: true, email: 'new@example.com', name: 'New Person' })).status, 400);
  const registered = await call('synthetic-event', { ...base, user_id: DEMO_USERS.member });
  assert.equal(registered.status, 201, await registered.clone().text());
  assert.equal((await cockpit()).summary.signed_up_count, 1);
  const fresh = await call('synthetic-event', { ...base, email: ' NEW@example.com ', name: 'New Person' });
  assert.equal(fresh.status, 201, await fresh.clone().text());
  const response = await fresh.json(); assert.equal(response.attendance.email, 'new@example.com');
  const repeat = await call('synthetic-event', { ...base, email: 'new@example.com', name: 'New Person' });
  assert.equal(repeat.status, 200, await repeat.clone().text());
  assert.equal((await repeat.json()).attendance.already_checked_in, true);
  const data = await cockpit();
  assert.equal(data.summary.signed_up_count, 1);
  assert.equal(data.summary.checked_in_count, 2);
  assert.equal(data.roster.length, 2);
  assert.equal(data.roster.find(row => row.email === 'new@example.com').is_signed_up, false);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM signups WHERE event_instance_id='inst_synthetic-event'").first()).n, 1);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM event_participant_events WHERE event_instance_id='inst_synthetic-event' AND event_type='checked_in'").first()).n, 2);
});
