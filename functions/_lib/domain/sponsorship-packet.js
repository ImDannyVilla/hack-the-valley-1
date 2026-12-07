// Sponsorship Packet domain: the tiers a SponsorshipCampaign offers and the
// benefits each tier includes. Writes reuse the sponsorship conventions: an
// Idempotency-Key receipt, a revision check, and an audit event, all committed
// in one D1 batch. Archiving a campaign freezes its packet.
import { commitMutation, idempotentMutation, sponsorError, sponsorWrites } from './sponsorships.js';

const { id, insert, update, revisionGuard, existenceGuard, auditStatement, text, required, cents } = sponsorWrites;

const RESOURCES = {
  tiers: { table: 'sponsorship_tiers', prefix: 'sti', label: 'Tier' },
  benefits: { table: 'sponsorship_tier_benefits', prefix: 'stb', label: 'Benefit' },
};

export function validateTier(input) {
  return { campaign_id: required(input.campaign_id, 'Campaign'), name: required(input.name, 'Tier name'), amount_cents: cents(input.amount_cents, true) };
}
export function validateBenefit(input) {
  return { tier_id: required(input.tier_id, 'Tier'), name: required(input.name, 'Benefit'), description: text(input.description, 2000) };
}

function resourceConfig(resource) {
  const config = RESOURCES[resource];
  if (!config) throw sponsorError('Unknown packet resource', 404);
  return config;
}
async function getRow(db, config, rowId) {
  const row = await db.prepare(`SELECT * FROM ${config.table} WHERE id=?`).bind(rowId).first();
  if (!row) throw sponsorError(`${config.label} not found`, 404);
  return row;
}

// A campaign's packet: its tiers in the order they were added, each with its benefits.
export async function getSponsorshipPacket(db, campaignId) {
  const campaign = await db.prepare('SELECT id,name,year,archived_at FROM sponsorship_campaigns WHERE id=?').bind(campaignId).first();
  if (!campaign) throw sponsorError('Campaign not found', 404);
  const tiers = (await db.prepare('SELECT * FROM sponsorship_tiers WHERE campaign_id=? ORDER BY created_at,rowid').bind(campaignId).all()).results;
  const benefits = (await db.prepare(`SELECT b.* FROM sponsorship_tier_benefits b JOIN sponsorship_tiers t ON t.id=b.tier_id
    WHERE t.campaign_id=? ORDER BY b.created_at,b.rowid`).bind(campaignId).all()).results;
  return { ok: true, campaign, tiers: tiers.map(tier => ({ ...tier, benefits: benefits.filter(benefit => benefit.tier_id === tier.id) })) };
}

// Creates (no rowId) or updates (rowId plus the current revision) a tier or a benefit.
export function mutatePacketRecord(db, resource, rowId, input, options) {
  const config = resourceConfig(resource);
  return idempotentMutation(db, `packet.${resource}:${rowId || 'create'}`, input, options, c => savePacketRecord(db, resource, config, rowId, input, c));
}

const ARCHIVED = 'This campaign is archived, so its packet can no longer be changed';

// The campaign a tier belongs to, refused if it is archived. Returns the
// statements that recheck "still active" inside the write batch, because a
// campaign can be archived after this read.
async function requireActiveCampaign(db, campaignId) {
  const campaign = await db.prepare('SELECT archived_at FROM sponsorship_campaigns WHERE id=?').bind(campaignId).first();
  if (!campaign) throw sponsorError('Campaign not found', 404);
  if (campaign.archived_at) throw sponsorError(ARCHIVED, 409);
  return existenceGuard(db, 'SELECT 1 FROM sponsorship_campaigns WHERE id=? AND archived_at IS NULL', [campaignId]);
}

// A tier's revision also covers its benefits: every benefit change advances
// it. A page that loaded the tier before that change holds a stale revision,
// so it cannot remove the tier and take the newer benefit with it.
function advanceTier(db, tierId, actorUserId, now) {
  return db.prepare('UPDATE sponsorship_tiers SET revision=revision+1,updated_at=?,updated_by_user_id=? WHERE id=?').bind(now, actorUserId, tierId);
}

async function savePacketRecord(db, resource, config, rowId, input, c) {
  const previous = rowId ? await getRow(db, config, rowId) : null;
  if (previous && input.revision !== previous.revision) throw sponsorError('Record changed. Refresh and review your draft.', 409);
  const merged = { ...previous, ...input };
  const statements = [];
  let values;
  if (resource === 'tiers') {
    values = validateTier(merged);
    if (previous && values.campaign_id !== previous.campaign_id) throw sponsorError('Create a new tier to change its campaign');
    statements.push(...await requireActiveCampaign(db, values.campaign_id));
    const taken = await db.prepare('SELECT id FROM sponsorship_tiers WHERE campaign_id=? AND name=? COLLATE NOCASE AND id IS NOT ?').bind(values.campaign_id, values.name, previous?.id ?? null).first();
    if (taken) throw sponsorError(`This campaign already has a "${values.name}" tier`, 409);
  } else {
    values = validateBenefit(merged);
    if (previous && values.tier_id !== previous.tier_id) throw sponsorError('Create a new benefit to move it to another tier');
    const tier = await getRow(db, RESOURCES.tiers, values.tier_id);
    statements.push(...await requireActiveCampaign(db, tier.campaign_id));
  }
  const now = new Date().toISOString();
  const row = { ...(previous || {}), ...values, id: previous?.id || id(config.prefix), revision: (previous?.revision || 0) + 1, created_at: previous?.created_at || now, updated_at: now, created_by_user_id: previous ? previous.created_by_user_id : c.actorUserId, updated_by_user_id: c.actorUserId };
  if (previous) statements.push(...revisionGuard(db, config.table, previous.id, input.revision), update(db, config.table, row, input.revision));
  else statements.push(insert(db, config.table, row));
  if (resource === 'benefits') statements.push(advanceTier(db, row.tier_id, c.actorUserId, now));
  statements.push(auditStatement(db, { actorUserId: c.actorUserId, operation: `packet.${resource}.${previous ? 'update' : 'create'}`, targetId: row.id, now }));
  return commitMutation(db, c, statements, { status: previous ? 200 : 201, body: { ok: true, item: row } }, now);
}

// Removes a tier (with its benefits) or a single benefit. The caller supplies
// the revision it last saw. For a tier that revision also covers the tier's
// benefits, so a stale page cannot remove a benefit someone else just added
// or edited.
export function removePacketRecord(db, resource, rowId, input, options) {
  const config = resourceConfig(resource);
  return idempotentMutation(db, `packet.${resource}:${rowId}:delete`, input, options, c => deletePacketRecord(db, resource, config, rowId, input, c));
}

async function deletePacketRecord(db, resource, config, rowId, input, c) {
  const previous = await getRow(db, config, rowId);
  if (input.revision !== previous.revision) throw sponsorError('Record changed. Refresh and review before removing it.', 409);
  const tier = resource === 'tiers' ? previous : await getRow(db, RESOURCES.tiers, previous.tier_id);
  const now = new Date().toISOString();
  const statements = [...await requireActiveCampaign(db, tier.campaign_id), ...revisionGuard(db, config.table, rowId, input.revision)];
  if (resource === 'tiers') statements.push(db.prepare('DELETE FROM sponsorship_tier_benefits WHERE tier_id=?').bind(rowId));
  statements.push(db.prepare(`DELETE FROM ${config.table} WHERE id=? AND revision=?`).bind(rowId, input.revision));
  if (resource === 'benefits') statements.push(advanceTier(db, tier.id, c.actorUserId, now));
  statements.push(auditStatement(db, { actorUserId: c.actorUserId, operation: `packet.${resource}.delete`, targetId: rowId, now }));
  return commitMutation(db, c, statements, { status: 200, body: { ok: true, deleted: true, id: rowId } }, now);
}
