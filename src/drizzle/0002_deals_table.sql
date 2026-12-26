DROP TABLE entries;
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
CREATE TABLE deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dedupe_key TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL,
  title TEXT NOT NULL,
  quota TEXT NOT NULL,
  kind TEXT NOT NULL,
  category TEXT NOT NULL,
  needs_card INTEGER,
  expires_at TEXT,
  value_score INTEGER NOT NULL DEFAULT 3,
  detail TEXT NOT NULL DEFAULT '',
  source_url TEXT,
  source_name TEXT,
  origin TEXT NOT NULL DEFAULT 'auto',
  claimed INTEGER NOT NULL DEFAULT 0,
  favorite INTEGER NOT NULL DEFAULT 0,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
