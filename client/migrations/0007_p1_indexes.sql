-- P1 D1 性能与查重索引迁移：
-- 1. kr_cards.normalized_source_url：将 enqueueKrUrl 查重从 O(N) 全表扫描优化为 O(1) 索引命中
--    （存量空值由 enqueueKrUrl 兼容回退并在 pushKrSync 增量回写）
-- 2. auth_attempts(window_started_at)：加速登录/注册限流记录过期清理，消除全表扫描
ALTER TABLE kr_cards ADD COLUMN normalized_source_url TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_kr_cards_user_norm_url
  ON kr_cards (user_id, normalized_source_url);

CREATE INDEX IF NOT EXISTS idx_auth_attempts_window
  ON auth_attempts (window_started_at);
