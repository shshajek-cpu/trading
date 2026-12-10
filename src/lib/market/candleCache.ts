/**
 * 봉 캐시 — 종목·주기를 바꿨다가 돌아오거나 앱을 다시 열 때 받아 둔 봉으로 차트를 바로 그리고, 뒤에서 새로 받아 잇는다.
 *  - 메모리: 최근 본 (종목, 주기) MEMORY_KEYS 개. 같은 세션 안의 전환은 여기서 바로 나온다.
 *  - IndexedDB: 앱을 닫아도 남는다. 최근 DISK_KEYS 개만 두고 오래된 것부터 지운다.
 *  - 미리 받기(prefetchCandles): 관심 목록 행·주기 버튼에 마우스를 올린 동안 받아 두어 누르는 순간 바로 보인다.
 *
 * 넣는 쪽(useKlines)은 거래소에서 막 받았거나 실시간으로 이어 온 봉만 넣는다. 저장할 때 진행 중이던 마지막 봉은
 * 그 봉이 끝난 뒤 꺼내면 버린다(값이 덜 찼다). 너무 오래된 묶음은 쓰지 않는다 — 옛 차트를 잠깐 보였다가 통째로 바뀌면 더 어지럽다.
 * 이 기기에만 둔다(동기화 대상이 아니다). 푸시 워커는 이 파일을 쓰지 않는다.
 */
import { INTERVAL_SECONDS } from '../intervals'
import { barEnd } from './bars'
import { marketOf, supportsInterval } from './ids'
import { fetchCandles, rateLimitedUntil } from './index'
import type { Candle, Interval } from './types'

/** 메모리에 두는 (종목, 주기) 수와 묶음마다 남기는 봉 수(스크롤로 더 불러온 먼 과거는 버린다). */
const MEMORY_KEYS = 32
const MEMORY_BARS = 3000
/** 디스크에 두는 (종목, 주기) 수와 묶음마다 남기는 봉 수. 봉 하나가 48바이트라 묶음 하나는 약 70KB. */
const DISK_KEYS = 24
const DISK_BARS = 1500
/** 마지막 봉이 이보다 많은 봉만큼 지났으면 쓰지 않는다 — 새로 받는 1000봉과 겹쳐야 끊김 없이 이어진다. */
const MAX_AGE_BARS = 900
/** 디스크 쓰기를 미루는 시간 — 봉이 닫힐 때마다 바로 쓰지 않는다. */
const DISK_DELAY_MS = 2000
/** 이 안에 받은 묶음은 미리 받기를 다시 하지 않는다. */
const PREFETCH_FRESH_MS = 30_000
/** 한꺼번에 미리 받는 요청 수. */
const PREFETCH_PARALLEL = 2
/** 봉 하나를 디스크에 펴 넣는 숫자 수(time, open, high, low, close, volume). */
const FIELDS = 6

interface Entry {
  candles: Candle[]
  /** 이 봉들이 거래소 값과 맞던 시각(ms) — 받은 때, 또는 실시간으로 이어 온 마지막 때. */
  savedAt: number
}

const memory = new Map<string, Entry>()

export function candleKey(symbol: string, interval: Interval): string {
  return `${symbol}|${interval}`
}

function intervalOf(key: string): Interval {
  return key.slice(key.lastIndexOf('|') + 1) as Interval
}

/** 지금 써도 되는 봉 목록. 너무 오래됐으면 null, 저장 때 진행 중이던 마지막 봉이 그 사이 끝났으면 그 봉을 뺀다. */
function usable(entry: Entry, interval: Interval, now: number): Candle[] | null {
  const { candles } = entry
  const last = candles[candles.length - 1]
  if (!last) return null
  const nowSec = now / 1000
  if (nowSec - last.time > MAX_AGE_BARS * INTERVAL_SECONDS[interval]) return null
  const end = barEnd(interval, last.time)
  const out = entry.savedAt / 1000 < end && nowSec >= end ? candles.slice(0, -1) : candles
  return out.length > 0 ? out : null
}

function touch(key: string, entry: Entry): void {
  memory.delete(key)
  memory.set(key, entry)
  while (memory.size > MEMORY_KEYS) {
    const oldest = memory.keys().next().value
    if (oldest === undefined) break
    memory.delete(oldest)
  }
}

/** 메모리에 있으면 바로 준다(동기). 없거나 못 쓰면 null. */
export function peekCandles(symbol: string, interval: Interval): Candle[] | null {
  const entry = memory.get(candleKey(symbol, interval))
  return entry ? usable(entry, interval, Date.now()) : null
}

/** 메모리에 없으면 디스크에서 읽는다. 없거나 못 쓰면 null. */
export async function readCandles(symbol: string, interval: Interval): Promise<Candle[] | null> {
  const key = candleKey(symbol, interval)
  const inMemory = memory.get(key)
  if (inMemory) return usable(inMemory, interval, Date.now())
  const entry = await diskRead(key)
  if (!entry) return null
  // 읽는 사이 새로 받은 값이 들어왔으면 그쪽이 맞다.
  if (!memory.has(key)) touch(key, entry)
  return usable(memory.get(key) ?? entry, interval, Date.now())
}

/**
 * 거래소 값과 맞는 봉을 넣는다. savedAt 은 그 봉들이 맞던 시각(ms).
 * key 는 candleKey — 봉과 함께 들고 다니는 값을 그대로 받아, 다른 종목의 봉이 섞여 들어갈 틈을 없앤다.
 */
export function rememberCandles(key: string, candles: Candle[], savedAt: number): void {
  if (candles.length === 0) return
  const kept = candles.length > MEMORY_BARS ? candles.slice(-MEMORY_BARS) : candles
  touch(key, { candles: kept, savedAt })
  scheduleDiskWrite(key)
}

/* ── 미리 받기 ─────────────────────────────────────────────── */

const inflight = new Map<string, Promise<Candle[] | null>>()

/**
 * 곧 볼 것 같은 (종목, 주기)를 미리 받아 둔다. 바이낸스만 — 업비트는 다섯 쪽을 차례로, 야후는 프록시를 거쳐 받아
 * 올려 두기만 한 종목에 쓰기엔 무겁다. 방금 받았거나 받는 중이거나 요청 한도에 걸려 있으면 아무것도 하지 않는다.
 */
export function prefetchCandles(symbol: string, interval: Interval): void {
  const market = marketOf(symbol)
  if (market !== 'binance' && market !== 'bspot') return
  if (!supportsInterval(symbol, interval)) return
  const key = candleKey(symbol, interval)
  if (inflight.has(key) || inflight.size >= PREFETCH_PARALLEL) return
  const entry = memory.get(key)
  if (entry && Date.now() - entry.savedAt < PREFETCH_FRESH_MS) return
  if (rateLimitedUntil(symbol) > Date.now()) return
  const request = fetchCandles(symbol, interval)
    .then(
      (candles) => {
        if (candles.length === 0) return null
        rememberCandles(key, candles, Date.now())
        return candles
      },
      () => null,
    )
    .finally(() => inflight.delete(key))
  inflight.set(key, request)
}

/** 미리 받는 중인 요청(없으면 undefined). 차트가 같은 봉을 한 번 더 요청하지 않고 이 결과를 기다린다. */
export function pendingPrefetch(symbol: string, interval: Interval): Promise<Candle[] | null> | undefined {
  return inflight.get(candleKey(symbol, interval))
}

/**
 * 지금 보는 칸의 종목·주기(App 이 알려 준다). 관심 목록 행은 이 주기로, 주기 버튼은 이 종목으로 미리 받는다 —
 * 그 값을 버튼마다 내려보내지 않으려고 여기 둔다.
 */
let view: { symbol: string; interval: Interval } | null = null

export function setPrefetchView(symbol: string, interval: Interval): void {
  view = { symbol, interval }
}

/** 마우스를 올린 채 이만큼 머물러야 받는다 — 목록 위를 훑고 지나갈 때마다 요청하지 않는다. */
const HOVER_DWELL_MS = 90
let hoverTimer = 0

function cancelHover(): void {
  window.clearTimeout(hoverTimer)
}

function onHover(run: () => void): { onPointerEnter: () => void; onPointerLeave: () => void } {
  return {
    onPointerEnter: () => {
      window.clearTimeout(hoverTimer)
      hoverTimer = window.setTimeout(run, HOVER_DWELL_MS)
    },
    onPointerLeave: cancelHover,
  }
}

/** 종목을 고르는 행·버튼에 펼쳐 넣는다: 올려 두면 그 종목을 지금 주기로 미리 받는다. */
export function prefetchSymbolOnHover(symbol: string) {
  return onHover(() => {
    if (view && symbol !== view.symbol) prefetchCandles(symbol, view.interval)
  })
}

/** 주기를 고르는 버튼에 펼쳐 넣는다: 올려 두면 지금 종목을 그 주기로 미리 받는다. */
export function prefetchIntervalOnHover(interval: Interval) {
  return onHover(() => {
    if (view && interval !== view.interval) prefetchCandles(view.symbol, interval)
  })
}

/* ── 디스크(IndexedDB) ─────────────────────────────────────── */

const DB_NAME = 'trading.candles'
const STORE = 'bars'

interface DiskRow {
  key: string
  at: number
  bars: Float64Array
}

let dbPromise: Promise<IDBDatabase | null> | null = null

/** 사생활 보호 모드·저장 공간 부족 등으로 못 열면 null — 캐시 없이 돈다. */
function openDb(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null)
        return
      }
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: 'key' }).createIndex('at', 'at')
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

function pack(candles: Candle[]): Float64Array {
  const bars = new Float64Array(candles.length * FIELDS)
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]
    const at = i * FIELDS
    bars[at] = c.time
    bars[at + 1] = c.open
    bars[at + 2] = c.high
    bars[at + 3] = c.low
    bars[at + 4] = c.close
    bars[at + 5] = c.volume
  }
  return bars
}

/** 디스크 행 → 봉 목록. 모양이 틀리거나 시각이 늘어나지 않으면(깨진 값) null. */
function unpack(row: unknown): Entry | null {
  if (typeof row !== 'object' || row === null) return null
  const { at, bars } = row as Partial<DiskRow>
  if (typeof at !== 'number' || !(bars instanceof Float64Array) || bars.length % FIELDS !== 0) return null
  const candles: Candle[] = []
  let prevTime = -Infinity
  for (let i = 0; i < bars.length; i += FIELDS) {
    const time = bars[i]
    if (!(time > prevTime)) return null
    prevTime = time
    candles.push({ time, open: bars[i + 1], high: bars[i + 2], low: bars[i + 3], close: bars[i + 4], volume: bars[i + 5] })
  }
  return candles.length > 0 ? { candles, savedAt: at } : null
}

async function diskRead(key: string): Promise<Entry | null> {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key)
      request.onsuccess = () => resolve(unpack(request.result))
      request.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function diskWrite(key: string, entry: Entry): Promise<void> {
  // 못 쓸 만큼 오래된 묶음은 디스크에 둘 까닭이 없다.
  if (!usable(entry, intervalOf(key), Date.now())) return
  const db = await openDb()
  if (!db) return
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE)
    const row: DiskRow = { key, at: entry.savedAt, bars: pack(entry.candles.slice(-DISK_BARS)) }
    store.put(row)
    // 가장 오래전에 넣은 것부터 지워 DISK_KEYS 개만 남긴다.
    const count = store.count()
    count.onsuccess = () => {
      let extra = count.result - DISK_KEYS
      if (extra <= 0) return
      const walk = store.index('at').openCursor()
      walk.onsuccess = () => {
        const cursor = walk.result
        if (!cursor || extra <= 0) return
        cursor.delete()
        extra--
        cursor.continue()
      }
    }
  } catch {
    /* 저장 공간이 모자라거나 DB 가 닫혔다 — 메모리 캐시만으로 돈다 */
  }
}

const diskTimers = new Map<string, number>()

function scheduleDiskWrite(key: string): void {
  if (typeof window === 'undefined' || diskTimers.has(key)) return
  diskTimers.set(
    key,
    window.setTimeout(() => {
      diskTimers.delete(key)
      const entry = memory.get(key)
      if (entry) void diskWrite(key, entry)
    }, DISK_DELAY_MS),
  )
}
