-- v0.3 升级迁移：
-- 1. users.token_version：修改密码后递增，令其他设备的既有 7 天会话立即失效
-- 2. bookmarks.pinned：支持常用书签置顶（快捷键 1-4 速开）
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE bookmarks ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_bookmarks_pinned ON bookmarks (user_id, pinned DESC, sort DESC, id DESC);
