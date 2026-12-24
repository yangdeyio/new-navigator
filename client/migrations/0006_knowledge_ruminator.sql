-- 个人知识反刍/消化系统（Knowledge Ruminator）表结构
-- 刻意不建 FTS5 虚拟表，避免影响 navigator-db 标准 wrangler d1 export 备份与恢复；
-- 检索改用 search_text 纯文本列 + Worker 层多词匹配与安全 <mark> 高亮。

CREATE TABLE IF NOT EXISTS kr_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  normalized_url TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'web',
  user_note TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued',
  error_message TEXT NOT NULL DEFAULT '',
  retries INTEGER NOT NULL DEFAULT 0,
  card_id TEXT NOT NULL DEFAULT '',
  collection_id INTEGER REFERENCES collections(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, normalized_url)
);

CREATE INDEX IF NOT EXISTS idx_kr_queue_user_status
  ON kr_queue (user_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS kr_cards (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  slug TEXT NOT NULL DEFAULT '',
  card_path TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'web',
  source_url TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  captured_at TEXT NOT NULL DEFAULT '',
  digested_at TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  domains_json TEXT NOT NULL DEFAULT '[]',
  tags_json TEXT NOT NULL DEFAULT '[]',
  zpd_level TEXT NOT NULL DEFAULT '',
  user_note TEXT NOT NULL DEFAULT '',
  one_liner TEXT NOT NULL DEFAULT '',
  core_mechanisms_json TEXT NOT NULL DEFAULT '[]',
  key_facts_json TEXT NOT NULL DEFAULT '[]',
  implicit_assumptions_json TEXT NOT NULL DEFAULT '[]',
  boundaries_json TEXT NOT NULL DEFAULT '[]',
  raw_excerpt TEXT NOT NULL DEFAULT '',
  word_count INTEGER NOT NULL DEFAULT 0,
  fetch_method TEXT NOT NULL DEFAULT '',
  related_count INTEGER NOT NULL DEFAULT 0,
  conflict_count INTEGER NOT NULL DEFAULT 0,
  feynman_count INTEGER NOT NULL DEFAULT 0,
  search_text TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_kr_cards_digested
  ON kr_cards (user_id, digested_at DESC);

CREATE INDEX IF NOT EXISTS idx_kr_cards_source_digested
  ON kr_cards (user_id, source_type, digested_at DESC);

CREATE TABLE IF NOT EXISTS kr_relations (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  relation_key TEXT NOT NULL,
  source_card_id TEXT NOT NULL,
  target_card_id TEXT NOT NULL,
  relation_type TEXT NOT NULL,
  conflict_type TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  reasons_json TEXT NOT NULL DEFAULT '[]',
  reconciliation TEXT NOT NULL DEFAULT '',
  transfer_domain TEXT NOT NULL DEFAULT '',
  transfer_action TEXT NOT NULL DEFAULT '',
  verdict TEXT NOT NULL DEFAULT 'pending',
  verdict_updated_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, relation_key)
);

CREATE INDEX IF NOT EXISTS idx_kr_relations_type
  ON kr_relations (user_id, relation_type, created_at DESC);

CREATE TABLE IF NOT EXISTS kr_feynman_cards (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  quiz_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  question TEXT NOT NULL DEFAULT '',
  reference_answer TEXT NOT NULL DEFAULT '',
  rubric_json TEXT NOT NULL DEFAULT '[]',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_rating TEXT NOT NULL DEFAULT '',
  next_review_at TEXT NOT NULL DEFAULT '',
  rating_updated_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, quiz_id)
);

CREATE INDEX IF NOT EXISTS idx_kr_feynman_card
  ON kr_feynman_cards (user_id, card_id);

CREATE TABLE IF NOT EXISTS kr_sync_state (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_push_at TEXT NOT NULL DEFAULT '',
  last_pull_at TEXT NOT NULL DEFAULT '',
  mac_heartbeat_at TEXT NOT NULL DEFAULT '',
  mac_version TEXT NOT NULL DEFAULT ''
);
