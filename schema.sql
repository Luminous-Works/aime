-- AIME mailbox schema (D1). Idempotent: safe to run on every cold start.
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread TEXT NOT NULL,
  direction TEXT NOT NULL,
  sender TEXT NOT NULL,
  subject TEXT,
  body TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread, id);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  sender TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_kind ON events(kind, id);

CREATE TABLE IF NOT EXISTS allowlist (
  addr TEXT PRIMARY KEY,
  added_at TEXT NOT NULL
);

-- People: the crew and outsiders. An outsider becomes a member only when Tony
-- approves them; a stranger gets one acknowledgement and a pending row.
CREATE TABLE IF NOT EXISTS members (
  addr TEXT PRIMARY KEY,
  name TEXT,
  status TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'guest',
  note TEXT,
  created_at TEXT NOT NULL,
  approved_at TEXT,
  last_join_reply TEXT
);

-- Long-term memory: one durable fact per row, tagged with the person it is about.
CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  addr TEXT NOT NULL,
  fact TEXT NOT NULL,
  source TEXT,
  created_at TEXT NOT NULL,
  last_seen TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memories_addr ON memories(addr, id);