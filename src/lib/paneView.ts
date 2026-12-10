import { useSyncExternalStore } from 'react'

/**
 * 접어 둔 지표 칸(지표 부분 id). 기기마다 따로 기억하고(동기화하지 않는다 — 폰에서만 접어 두고 싶을 수 있다),
 * 지표를 모든 분할 칸이 함께 쓰므로 접힘도 모든 칸에 같이 보인다.
 */
const STORAGE_KEY = 'trading.paneCollapsed.v1'
/** 지운 지표의 id 가 끝없이 쌓이지 않게 최근 것만 남긴다. */
const MAX_IDS = 60

function load(): readonly string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as unknown
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string').slice(-MAX_IDS) : []
  } catch {
    return []
  }
}

let collapsed: readonly string[] = load()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): readonly string[] {
  return collapsed
}

export function useCollapsedPanes(): readonly string[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function setPaneCollapsed(id: string, on: boolean): void {
  if (collapsed.includes(id) === on) return
  collapsed = on ? [...collapsed, id].slice(-MAX_IDS) : collapsed.filter((v) => v !== id)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(collapsed))
  } catch {
    /* 저장 못 해도 이번 화면에서는 접힌 채로 둔다 */
  }
  for (const listener of listeners) listener()
}
