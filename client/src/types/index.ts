// 领域类型：与 D1 schema（migrations/0001_init.sql ~ 0006_knowledge_ruminator.sql）及 API 返回结构对应

export interface User {
  id: number
  username: string
}

// 书签分类是动态的（可来自浏览器书签导入或手动新建的任意分类名）
export type BookmarkCategory = string

export interface Bookmark {
  id: number
  href: string
  value: string
  pinned?: 0 | 1
}

export type BookmarkGroups = Record<BookmarkCategory, Bookmark[]>

// SQLite 的 TEXT 时间戳（datetime('now')，UTC），解析见 utils/format.ts
export type DbTimestamp = string

export interface Collection {
  id: number
  href: string
  title: string
  note: string | null
  is_read: 0 | 1
  created_at: DbTimestamp
}

export interface Worklog {
  id: number
  content: string
  is_done: 0 | 1
  created_at: DbTimestamp
  updated_at?: DbTimestamp
}

// 导入接口的输入行（未落库，无 id）
export interface BookmarkImportItem {
  category: BookmarkCategory
  href: string
  value: string
}

export interface PageMeta {
  title: string
  icon: string
}

export interface ApiErrorResponse {
  error: string
}

// ============================================================
// 个人知识反刍系统（Knowledge Ruminator）类型
// ============================================================

export type KrSourceType =
  | 'x'
  | 'zhihu'
  | 'bilibili'
  | 'youtube'
  | 'douyin'
  | 'weixin'
  | 'github'
  | 'web'

export type KrQueueStatus = 'queued' | 'fetching' | 'digesting' | 'done' | 'failed'
export type KrRelationType = 'complement' | 'conflict' | 'transfer'
export type KrConflictType = 'premise_diff' | 'boundary_diff' | 'fact_opposite' | 'scale_diff' | ''
export type KrVerdict = 'pending' | 'coexist' | 'supersede'
export type KrFeynmanRating = 'mastered' | 'fuzzy' | 'missed'

export interface KrSyncState {
  last_push_at: string
  last_pull_at: string
  mac_heartbeat_at: string
  mac_version: string
}

export interface KrFacetCount {
  name: string
  count: number
}

export interface KrOverview {
  total_cards: number
  recent_7d_cards: number
  active_conflicts: number
  due_feynman: number
  total_feynman: number
  queued_count: number
  queue_breakdown: {
    queued: number
    processing: number
    done: number
    failed: number
  }
  domains: KrFacetCount[]
  platforms: KrFacetCount[]
  sync_state: KrSyncState | null
}

export interface KrCard {
  id: string
  slug: string
  card_path: string
  title: string
  source_type: string
  source_url: string
  author: string
  captured_at: string
  digested_at: string
  model: string
  domains: string[]
  tags: string[]
  zpd_level: string
  user_note: string
  one_liner: string
  core_mechanisms: string[]
  key_facts: string[]
  implicit_assumptions: string[]
  boundaries: string[]
  raw_excerpt: string
  word_count: number
  fetch_method: string
  related_count: number
  conflict_count: number
  active_conflict_count: number
  feynman_count: number
  updated_at: string
  title_highlight?: string
  snippet_html?: string
}

export interface KrCardRelation {
  relation_key: string
  source_card_id: string
  target_card_id: string
  relation_type: KrRelationType
  conflict_type: KrConflictType
  summary: string
  reasons: string[]
  reconciliation: string
  transfer_domain: string
  transfer_action: string
  verdict: KrVerdict
  verdict_updated_at: string
  created_at: string
  peer_card: KrCard | null
}

export interface KrFeynmanItem {
  quiz_id: string
  card_id: string
  question: string
  reference_answer: string
  rubric: string[]
  attempts: number
  last_rating: '' | KrFeynmanRating
  next_review_at: string
  rating_updated_at: string
  created_at: string
}

export interface KrReviewCard extends KrFeynmanItem {
  card_title: string
  card_one_liner: string
  card_domains: string[]
  card_source_type: string
  is_due: boolean
}

export interface KrReviewStats {
  total: number
  due: number
  missed: number
  fuzzy: number
  mastered: number
}

export interface KrCardDetail {
  card: KrCard
  relations: KrCardRelation[]
  conflicts: KrCardRelation[]
  feynman_cards: KrFeynmanItem[]
  prev_id: string | null
  next_id: string | null
}

export interface KrConflictPair {
  relation_key: string
  source_card_id: string
  target_card_id: string
  relation_type: KrRelationType
  conflict_type: KrConflictType
  summary: string
  reasons: string[]
  reconciliation: string
  transfer_domain: string
  transfer_action: string
  verdict: KrVerdict
  verdict_updated_at: string
  created_at: string
  source_card: KrCard
  target_card: KrCard | null
}

export interface KrConflictsResponse {
  conflicts: KrConflictPair[]
  relations: KrConflictPair[]
  stats: {
    total_conflicts: number
    pending: number
    coexist: number
    supersede: number
    total_relations: number
  }
}

export interface KrQueueItem {
  id: number
  url: string
  normalized_url: string
  source_type: string
  user_note: string
  title: string
  status: KrQueueStatus
  error_message: string
  retries: number
  card_id: string
  collection_id: number | null
  created_at: string
  updated_at: string
}
