import { reactive, watch } from 'vue'

export type ViewMode = 'grid' | 'list'
export type WallpaperMode = 'none' | 'ambient' | 'custom'
export type SearchModeKey = 'local' | 'bing' | 'baidu' | 'google' | 'github'

export interface UserPrefs {
  viewMode: ViewMode
  wallpaperMode: WallpaperMode
  customWallpaperUrl: string
  showBriefingRail: boolean
  defaultSearchMode: SearchModeKey
}

const STORAGE_KEY = 'navigator-prefs-v3'

const DEFAULTS: UserPrefs = {
  viewMode: 'grid',
  wallpaperMode: 'none',
  customWallpaperUrl: '',
  showBriefingRail: true,
  defaultSearchMode: 'local'
}

function loadPrefs(): UserPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULTS }
    const parsed = JSON.parse(raw) as Partial<UserPrefs>
    return {
      viewMode: parsed.viewMode === 'list' ? 'list' : 'grid',
      wallpaperMode:
        parsed.wallpaperMode === 'ambient' || parsed.wallpaperMode === 'custom' ? parsed.wallpaperMode : 'none',
      customWallpaperUrl: typeof parsed.customWallpaperUrl === 'string' ? parsed.customWallpaperUrl : '',
      showBriefingRail: typeof parsed.showBriefingRail === 'boolean' ? parsed.showBriefingRail : true,
      defaultSearchMode:
        parsed.defaultSearchMode === 'bing' ||
        parsed.defaultSearchMode === 'baidu' ||
        parsed.defaultSearchMode === 'google' ||
        parsed.defaultSearchMode === 'github'
          ? parsed.defaultSearchMode
          : 'local'
    }
  } catch {
    return { ...DEFAULTS }
  }
}

export const prefs = reactive<UserPrefs>(loadPrefs())

function applyWallpaperAttr(): void {
  if (typeof document === 'undefined') return
  const active =
    prefs.wallpaperMode === 'ambient' ||
    (prefs.wallpaperMode === 'custom' && /^https?:\/\//i.test(prefs.customWallpaperUrl.trim()))
  document.documentElement.setAttribute('data-wallpaper', active ? 'on' : 'off')
}

watch(
  prefs,
  () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
    } catch {
      // ignore storage errors
    }
    applyWallpaperAttr()
  },
  { deep: true }
)

applyWallpaperAttr()
