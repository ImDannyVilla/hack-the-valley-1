-- Sponsorship packet: the tiers a SponsorshipCampaign offers, and the benefits
-- each tier includes. Rows follow the sponsorship revision convention.
CREATE TABLE sponsorship_tiers (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES sponsorship_campaigns(id),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  amount_cents INTEGER CHECK (amount_cents IS NULL OR (typeof(amount_cents) = 'integer' AND amount_cents >= 0)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX idx_sponsorship_tiers_campaign_name ON sponsorship_tiers(campaign_id, name COLLATE NOCASE);

CREATE TABLE sponsorship_tier_benefits (
  id TEXT PRIMARY KEY,
  tier_id TEXT NOT NULL REFERENCES sponsorship_tiers(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  description TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX idx_sponsorship_tier_benefits_tier ON sponsorship_tier_benefits(tier_id, created_at);
