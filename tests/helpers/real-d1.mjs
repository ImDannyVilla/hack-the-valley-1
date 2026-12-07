import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Miniflare, Log, LogLevel } from 'miniflare';
import { unstable_splitSqlQuery as splitSql } from 'wrangler';
import { compatibilityFixtureSql, userFixtureSql } from '../../scripts/sponsorship-fixtures.mjs';
export { DEMO_USERS } from '../../scripts/sponsorship-fixtures.mjs';

// The fast tests use node:sqlite. This helper gives a test the actual
// workerd/Miniflare D1 implementation used by local Wrangler, with every
// migration applied and the demo users seeded.
export async function realD1(t, name = 'real-d1-tests') {
  const runtime = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("local D1 test"); } };',
    compatibilityDate: '2026-02-17',
    d1Databases: { HTV_DB: name },
    log: new Log(LogLevel.ERROR),
  });
  t.after(() => runtime.dispose());
  const db = await runtime.getD1Database('HTV_DB');
  const execute = async sql => db.batch(splitSql(sql).map(statement => db.prepare(statement)));
  const directory = fileURLToPath(new URL('../../migrations/', import.meta.url));
  for (const file of readdirSync(directory).filter(file => file.endsWith('.sql')).sort()) {
    await execute(readFileSync(`${directory}/${file}`, 'utf8'));
    if (file === '0013_event_project_awards.sql') await execute(compatibilityFixtureSql());
  }
  await execute(userFixtureSql());
  return db;
}
