-- Event budgets: one budget per EventInstance, organizer-named categories, and
-- priced line items. Totals are always derived from line items, never stored.
CREATE TABLE event_budgets (
  id TEXT PRIMARY KEY,
  event_instance_id TEXT NOT NULL UNIQUE REFERENCES event_instances(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE event_budget_categories (
  id TEXT PRIMARY KEY,
  budget_id TEXT NOT NULL REFERENCES event_budgets(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX idx_event_budget_categories_name ON event_budget_categories(budget_id, name COLLATE NOCASE);

CREATE TABLE event_budget_line_items (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES event_budget_categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  description TEXT,
  price_cents INTEGER NOT NULL CHECK (typeof(price_cents) = 'integer' AND price_cents >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX idx_event_budget_line_items_category ON event_budget_line_items(category_id, created_at);
