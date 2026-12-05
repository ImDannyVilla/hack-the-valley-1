// Fixture-only HTTP server for real admin event and walk-in browser QA.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import worker from '../../worker.js';
import { createSponsorshipDb, DEMO_USERS } from './sponsorship-db.mjs';
import { sponsorHash } from '../../functions/_lib/domain/sponsorships.js';

const { db, sqlite } = await createSponsorshipDb();
await db.prepare('INSERT INTO user_sessions(id,user_id,token_hash,created_at,expires_at) VALUES (?,?,?,?,?)')
  .bind('events-browser-owner', DEMO_USERS.danny, await sponsorHash('events-browser-owner'), '2026-01-01', '2099-01-01').run();
await db.prepare('INSERT INTO user_sessions(id,user_id,token_hash,created_at,expires_at) VALUES (?,?,?,?,?)')
  .bind('events-browser-organizer', DEMO_USERS.member, await sponsorHash('events-browser-organizer'), '2026-01-01', '2099-01-01').run();
await db.prepare("INSERT INTO roles(id,user_id,role,scope_type,scope_id,created_at) VALUES('events-browser-role',?,'organizer','event','older','2026-01-01')").bind(DEMO_USERS.member).run();
for (const [slug, title, start] of [
  ['older', 'Earlier build day', '2026-06-20T17:00:00Z'],
  ['hack-hours', 'Hack Hours', '2026-12-05T17:00:00Z'],
  ['undated', 'Planning pending', null]
]) {
  await db.prepare("INSERT INTO events(slug,title,status,starts_at,created_at,updated_at) VALUES (?,?, 'open', ?, '2026-01-01', '2026-01-01')").bind(slug, title, start).run();
  await db.prepare("INSERT INTO event_instances(id,event_slug,instance_key,status,starts_at,created_at,updated_at) VALUES (?,?,?,'open',?,'2026-01-01','2026-01-01')").bind(`inst_${slug}`, slug, slug, start).run();
}
await db.prepare("INSERT INTO signups(id,event_slug,event_instance_id,user_id,name,created_at,updated_at) VALUES ('fixture-rsvp','hack-hours','inst_hack-hours',?,'Member Demo','2026-01-01','2026-01-01')").bind(DEMO_USERS.member).run();
await db.prepare("INSERT INTO users(id,email,name,created_at,updated_at) VALUES ('fixture_member_two','other-member@example.com','Member Demo','2026-01-01','2026-01-01')").run();
const env = { HTV_DB: db };
const assets = new Map([
  ['/admin', ['../../public/admin.html', 'text/html; charset=utf-8']],
  ['/organizer', ['../../public/organizer.html', 'text/html; charset=utf-8']],
  ['/organizer.js', ['../../public/organizer.js', 'text/javascript']],
  ['/walkin-picker.js', ['../../public/walkin-picker.js', 'text/javascript']],
  ['/admin-message-draft.js', ['../../public/admin-message-draft.js', 'text/javascript']],
  ['/admin-blog-posts.js', ['../../public/admin-blog-posts.js', 'text/javascript']]
]);
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://127.0.0.1:8801').pathname;
    if (assets.has(path)) {
      const [file, type] = assets.get(path);
      res.writeHead(200, { 'Content-Type': type, ...(['/admin', '/organizer'].includes(path) ? { 'Set-Cookie': `htv_session=${path === '/admin' ? 'events-browser-owner' : 'events-browser-organizer'}; Path=/; SameSite=Lax` } : {}) });
      res.end(readFileSync(new URL(file, import.meta.url))); return;
    }
    if (!path.startsWith('/api/')) { res.writeHead(404); res.end('Not found'); return; }
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const response = await worker.fetch(new Request(`http://127.0.0.1:8801${req.url}`, {
      method: req.method, headers: req.headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks)
    }), env);
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) { console.error(error); res.writeHead(500); res.end('Fixture error'); }
});
server.listen(8801, '127.0.0.1', () => console.log('HTV event fixture ready http://127.0.0.1:8801/admin#events'));
process.on('SIGTERM', () => { server.close(); sqlite.close(); });
