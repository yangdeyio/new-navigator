import { reactive } from 'vue'
import axios from 'axios'
import type {
  Bookmark,
  BookmarkCategory,
  BookmarkGroups,
  BookmarkImportItem,
  Collection,
  KrOverview,
  KrQueueItem,
  PageMeta,
  User,
  Worklog
} from '../types'

interface StoreState {
  ready: boolean
  user: User | null
  // 分类是动态的（可来自浏览器书签导入或手动新建），key 为分类名，value 为该分类书签列表
  bookmarks: BookmarkGroups
  activeCategory: BookmarkCategory
  loadingBookmarks: boolean
  bookmarksError: boolean
  worklogs: Worklog[]
  loadingWorklogs: boolean
  worklogsLoaded: boolean
  worklogsError: boolean
  collections: Collection[]
  loadingCollections: boolean
  collectionsLoaded: boolean
  collectionsError: boolean
  krOverview: KrOverview | null
  loadingKrOverview: boolean
  krOverviewLoaded: boolean
  krOverviewError: boolean
  krQueue: KrQueueItem[]
  loadingKrQueue: boolean
  krQueueLoaded: boolean
  krCollectionCards: Record<number, string>
}

export const store = reactive<StoreState>({
  ready: false,
  user: null,
  bookmarks: {},
  activeCategory: 'document',
  loadingBookmarks: false,
  bookmarksError: false,
  worklogs: [],
  loadingWorklogs: false,
  worklogsLoaded: false,
  worklogsError: false,
  collections: [],
  loadingCollections: false,
  collectionsLoaded: false,
  collectionsError: false,
  krOverview: null,
  loadingKrOverview: false,
  krOverviewLoaded: false,
  krOverviewError: false,
  krQueue: [],
  loadingKrQueue: false,
  krQueueLoaded: false,
  krCollectionCards: {}
})

// 从 hash 路由（形如 #/collect?x=1）中解析出当前路径，供 401 跳转时携带 redirect
function currentHashPath(): string {
  return (location.hash || '#/').slice(1).split('?')[0] || '/'
}

// 排除登录/注册/改密接口自身的业务校验失败，避免输入错误密码把已登录用户踢出
const IGNORE_401_URLS = ['/api/auth/login', '/api/auth/register', '/api/auth/password']

function resetUserDataState(): void {
  store.bookmarks = {}
  store.bookmarksError = false
  store.worklogs = []
  store.worklogsLoaded = false
  store.worklogsError = false
  store.collections = []
  store.collectionsLoaded = false
  store.collectionsError = false
  store.krOverview = null
  store.loadingKrOverview = false
  store.krOverviewLoaded = false
  store.krOverviewError = false
  store.krQueue = []
  store.loadingKrQueue = false
  store.krQueueLoaded = false
  store.krCollectionCards = {}
}

axios.interceptors.response.use(
  (res) => res,
  (err) => {
    const reqUrl = String(err?.config?.url || '')
    const ignored = IGNORE_401_URLS.some((prefix) => reqUrl.startsWith(prefix))
    if (err.response && err.response.status === 401 && !ignored && !location.hash.startsWith('#/login')) {
      store.user = null
      resetUserDataState()
      location.hash = `#/login?redirect=${encodeURIComponent(currentHashPath())}`
    }
    return Promise.reject(err)
  }
)

// 鉴权完成后非阻塞并发拉取业务数据，先放行路由渲染壳体与静态骨架屏（UI-05）
function kickOffInitialData(): void {
  store.loadingBookmarks = true
  store.loadingWorklogs = true
  store.loadingCollections = true
  store.loadingKrOverview = true
  void Promise.allSettled([loadBookmarks(), loadWorklogs(), loadCollections(), loadKrOverview()])
}

// 并发调用 initAuth 时复用同一请求，避免重复打 /api/auth/me
let initPromise: Promise<User | null> | null = null

export async function initAuth(): Promise<User | null> {
  if (store.ready) return store.user
  if (initPromise) return initPromise
  initPromise = (async () => {
    const prevUserId = store.user?.id ?? null
    try {
      const { data } = await axios.get<{ user: User | null }>('/api/auth/me')
      if (!data.user || (prevUserId !== null && data.user.id !== prevUserId)) {
        resetUserDataState()
      }
      store.user = data.user
    } catch {
      store.user = null
      resetUserDataState()
    } finally {
      store.ready = true
    }
    if (store.user) kickOffInitialData()
    return store.user
  })().finally(() => {
    initPromise = null
  })
  return initPromise
}

export async function loadBookmarks(): Promise<void> {
  store.loadingBookmarks = true
  store.bookmarksError = false
  try {
    const { data } = await axios.get<{ bookmarks: BookmarkGroups }>('/api/bookmarks')
    // 完整替换而不是 Object.assign，避免已删空的旧分类键残留
    store.bookmarks = data.bookmarks || {}
  } catch (e) {
    store.bookmarksError = true
    throw e
  } finally {
    store.loadingBookmarks = false
  }
}

export async function login(username: string, password: string): Promise<User | null> {
  const { data } = await axios.post<{ user: User }>('/api/auth/login', { username, password })
  resetUserDataState()
  store.user = data.user
  store.ready = true
  kickOffInitialData()
  return store.user
}

export async function register(username: string, password: string): Promise<User | null> {
  const { data } = await axios.post<{ user: User }>('/api/auth/register', { username, password })
  resetUserDataState()
  store.user = data.user
  store.ready = true
  kickOffInitialData()
  return store.user
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await axios.post('/api/auth/password', { currentPassword, newPassword })
}

export async function logout(): Promise<void> {
  try {
    await axios.post('/api/auth/logout')
  } finally {
    store.user = null
    resetUserDataState()
  }
}

export async function addBookmark(
  category: BookmarkCategory,
  href: string,
  value: string,
  pinned: boolean = false
): Promise<Bookmark> {
  const { data } = await axios.post<{ bookmark: Bookmark }>('/api/bookmarks', {
    category,
    href,
    value,
    pinned: pinned ? 1 : 0
  })
  if (!store.bookmarks[category]) store.bookmarks[category] = []
  store.bookmarks[category].unshift(data.bookmark)
  return data.bookmark
}

export interface BookmarkUpdateInput {
  href?: string
  value?: string
  category?: BookmarkCategory
  pinned?: boolean
}

export async function updateBookmark(
  fromCategory: BookmarkCategory,
  id: number,
  patch: BookmarkUpdateInput
): Promise<void> {
  const payload: Record<string, unknown> = {}
  if (patch.href !== undefined) payload.href = patch.href
  if (patch.value !== undefined) payload.value = patch.value
  if (patch.category !== undefined) payload.category = patch.category
  if (patch.pinned !== undefined) payload.pinned = patch.pinned ? 1 : 0

  await axios.put(`/api/bookmarks/${id}`, payload)

  const srcList = store.bookmarks[fromCategory]
  if (!srcList) return
  const idx = srcList.findIndex((item) => item.id === id)
  if (idx === -1) return

  const updated: Bookmark = {
    ...srcList[idx],
    ...(patch.href !== undefined ? { href: patch.href } : {}),
    ...(patch.value !== undefined ? { value: patch.value } : {}),
    ...(patch.pinned !== undefined ? { pinned: patch.pinned ? 1 : 0 } : {})
  }

  const targetCategory = patch.category && patch.category !== fromCategory ? patch.category : fromCategory
  if (targetCategory !== fromCategory) {
    srcList.splice(idx, 1)
    if (srcList.length === 0) delete store.bookmarks[fromCategory]
    if (!store.bookmarks[targetCategory]) store.bookmarks[targetCategory] = []
    store.bookmarks[targetCategory].unshift(updated)
  } else {
    srcList[idx] = updated
  }
}

export async function removeBookmark(category: BookmarkCategory, id: number): Promise<void> {
  await axios.delete(`/api/bookmarks/${id}`)
  const list = store.bookmarks[category]
  if (!list) return
  const idx = list.findIndex((item) => item.id === id)
  if (idx !== -1) list.splice(idx, 1)
  if (list.length === 0) delete store.bookmarks[category]
}

export async function reorderBookmarks(category: BookmarkCategory, ordered: Bookmark[]): Promise<void> {
  const prev = [...(store.bookmarks[category] || [])]
  store.bookmarks[category] = ordered
  try {
    await axios.post('/api/bookmarks/reorder', {
      category,
      ids: ordered.map((item) => item.id)
    })
  } catch (e) {
    store.bookmarks[category] = prev
    throw e
  }
}

export async function renameCategory(from: BookmarkCategory, to: BookmarkCategory): Promise<void> {
  await axios.put('/api/bookmarks/categories', { from, to })
  await loadBookmarks()
  if (store.activeCategory === from) store.activeCategory = to
}

export async function deleteCategory(category: BookmarkCategory): Promise<void> {
  await axios.delete(`/api/bookmarks/categories?name=${encodeURIComponent(category)}`)
  delete store.bookmarks[category]
}

export async function batchDeleteBookmarks(ids: number[]): Promise<void> {
  await axios.post('/api/bookmarks/batch', { action: 'delete', ids })
  await loadBookmarks()
}

export async function batchMoveBookmarks(ids: number[], category: BookmarkCategory): Promise<void> {
  await axios.post('/api/bookmarks/batch', { action: 'move', ids, category })
  await loadBookmarks()
}

export async function importBookmarks(items: BookmarkImportItem[]): Promise<number> {
  const { data } = await axios.post<{ imported: number }>('/api/bookmarks/import', { bookmarks: items })
  await loadBookmarks()
  return data.imported
}

// 服务端元信息代理（抓取标题与 Favicon，带内存级去重缓存）
const metaCache = new Map<string, PageMeta>()

export async function fetchPageMeta(url: string): Promise<PageMeta> {
  const cached = metaCache.get(url)
  if (cached) return cached
  const { data } = await axios.get<PageMeta>(`/api/meta?url=${encodeURIComponent(url)}`)
  metaCache.set(url, data)
  return data
}

export async function loadWorklogs(): Promise<void> {
  store.loadingWorklogs = true
  store.worklogsError = false
  try {
    const { data } = await axios.get<{ worklogs: Worklog[] }>('/api/worklogs')
    store.worklogs = data.worklogs
    store.worklogsLoaded = true
  } catch (e) {
    store.worklogsError = true
    throw e
  } finally {
    store.loadingWorklogs = false
  }
}

export async function addWorklog(content: string): Promise<Worklog> {
  const { data } = await axios.post<{ worklog: Worklog }>('/api/worklogs', { content })
  store.worklogs.unshift(data.worklog)
  return data.worklog
}

export async function updateWorklog(id: number, content: string): Promise<Worklog> {
  const { data } = await axios.put<{ worklog: Worklog }>(`/api/worklogs/${id}`, { content })
  const idx = store.worklogs.findIndex((item) => item.id === id)
  if (idx !== -1) store.worklogs[idx] = { ...store.worklogs[idx], ...data.worklog }
  return data.worklog
}

export async function toggleWorklog(id: number, isDone: boolean): Promise<Worklog> {
  const { data } = await axios.put<{ worklog: Worklog }>(`/api/worklogs/${id}`, { is_done: isDone })
  const idx = store.worklogs.findIndex((item) => item.id === id)
  if (idx !== -1) store.worklogs[idx] = { ...store.worklogs[idx], ...data.worklog }
  store.worklogs.sort((a, b) => Number(a.is_done) - Number(b.is_done))
  return data.worklog
}

export async function removeWorklog(id: number): Promise<void> {
  await axios.delete(`/api/worklogs/${id}`)
  const idx = store.worklogs.findIndex((item) => item.id === id)
  if (idx !== -1) store.worklogs.splice(idx, 1)
}

export async function loadCollections(): Promise<void> {
  store.loadingCollections = true
  store.collectionsError = false
  try {
    const { data } = await axios.get<{ collections: Collection[] }>('/api/collections')
    store.collections = data.collections
    store.collectionsLoaded = true
  } catch (e) {
    store.collectionsError = true
    throw e
  } finally {
    store.loadingCollections = false
  }
}

export interface CollectionInput {
  href: string
  title: string
  note?: string
}

export async function addCollection({ href, title, note }: CollectionInput): Promise<Collection> {
  const { data } = await axios.post<{ collection: Collection }>('/api/collections', { href, title, note })
  store.collections.unshift(data.collection)
  return data.collection
}

export async function updateCollection(id: number, input: CollectionInput): Promise<Collection> {
  const { data } = await axios.put<{ collection: Collection }>(`/api/collections/${id}`, input)
  const idx = store.collections.findIndex((item) => item.id === id)
  if (idx !== -1) store.collections[idx] = { ...store.collections[idx], ...data.collection }
  return data.collection
}

export async function toggleCollection(id: number, isRead: boolean): Promise<Collection> {
  const { data } = await axios.put<{ collection: Collection }>(`/api/collections/${id}`, { is_read: isRead })
  const idx = store.collections.findIndex((item) => item.id === id)
  if (idx !== -1) store.collections[idx] = { ...store.collections[idx], ...data.collection }
  store.collections.sort((a, b) => Number(a.is_read) - Number(b.is_read))
  return data.collection
}

export async function removeCollection(id: number): Promise<void> {
  await axios.delete(`/api/collections/${id}`)
  const idx = store.collections.findIndex((item) => item.id === id)
  if (idx !== -1) store.collections.splice(idx, 1)
}

export async function loadKrOverview(): Promise<KrOverview> {
  store.loadingKrOverview = true
  store.krOverviewError = false
  try {
    const { data } = await axios.get<KrOverview>('/api/kr/overview')
    store.krOverview = data
    store.krOverviewLoaded = true
    return data
  } catch (e) {
    store.krOverviewError = true
    throw e
  } finally {
    store.loadingKrOverview = false
  }
}

export async function loadKrQueue(): Promise<KrQueueItem[]> {
  store.loadingKrQueue = true
  try {
    const { data } = await axios.get<{ items: KrQueueItem[] }>('/api/kr/queue')
    store.krQueue = data.items || []
    store.krQueueLoaded = true
    for (const item of store.krQueue) {
      if (item.collection_id && item.card_id) {
        store.krCollectionCards[item.collection_id] = item.card_id
      }
    }
    return store.krQueue
  } finally {
    store.loadingKrQueue = false
  }
}

export interface KrEnqueueInput {
  url: string
  note?: string
  title?: string
  collection_id?: number
}

export async function enqueueKrItem(input: KrEnqueueInput): Promise<KrQueueItem> {
  const { data } = await axios.post<{ item: KrQueueItem }>('/api/kr/queue', input)
  store.krQueue.unshift(data.item)
  if (data.item.collection_id && data.item.card_id) {
    store.krCollectionCards[data.item.collection_id] = data.item.card_id
  }
  void loadKrOverview().catch(() => {})
  return data.item
}

export async function retryKrQueueItem(id: number): Promise<KrQueueItem> {
  const { data } = await axios.post<{ item: KrQueueItem }>(`/api/kr/queue/${id}/retry`)
  const idx = store.krQueue.findIndex((item) => item.id === id)
  if (idx !== -1) store.krQueue[idx] = data.item
  void loadKrOverview().catch(() => {})
  return data.item
}
