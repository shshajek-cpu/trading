import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchCandles, fetchOlder, rateLimitedUntil } from '../lib/market'
import { candleKey, peekCandles, pendingPrefetch, readCandles, rememberCandles } from '../lib/market/candleCache'
import { RateLimitError, type Candle, type Interval } from '../lib/market/types'
import { INTERVAL_SECONDS } from '../lib/intervals'

export interface UseKlinesResult {
  candles: Candle[]
  /**
   * 지금 보이는 봉이 캐시에서 꺼낸 것뿐이고 아직 거래소에서 새로 받지 못했다. 차트는 바로 그리되,
   * "지금 봉"이 맞아야 하는 일(리플레이 스냅샷 등)은 새로 받을 때까지 기다린다.
   */
  stale: boolean
  loading: boolean
  error: Error | null
  /** 수동 재조회(갭 메우기 등). */
  reload: () => Promise<void>
  /** 더 오래된 캔들을 앞에 붙인다. */
  loadOlder: () => Promise<void>
  loadingOlder: boolean
  /** 거래소에 더 이상 과거가 없음. */
  exhausted: boolean
  /**
   * 실시간으로 끝난 봉을 목록에 확정한다(같은 시각이면 바꾸고, 바로 다음 봉이면 붙인다).
   * 사이에 빠진 봉이 있으면(끊겨 있던 동안) 붙이지 않고 다시 받아 메운다.
   */
  commit: (candle: Candle) => void
}

const MAX_ATTEMPTS = 4
const BASE_DELAY_MS = 700
/** 캐시에서 꺼낸 봉만 보이는 채로 새로 받기에 실패했을 때 다시 두드리는 간격. */
const STALE_RETRY_MS = 8000

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
  })

/**
 * 다시 받은 최신 구간을 이미 가진 캔들 뒤에 잇는다.
 * 통째로 갈아끼우면 스크롤해서 불러온 과거가 사라지고 보던 위치가 다른 날짜로 튄다
 * (탭에 돌아올 때·웹소켓이 잠깐 끊겨 재조회할 때). 오래 떠나 있어 틈이 생기면 새 구간으로 바꾼다.
 */
function mergeLatest(prev: Candle[], fresh: Candle[], step: number): Candle[] {
  if (prev.length === 0 || fresh.length === 0) return fresh
  const first = fresh[0].time
  const cut = prev.findIndex((c) => c.time >= first)
  const older = cut === -1 ? prev : prev.slice(0, cut)
  const lastOlder = older[older.length - 1]
  if (!lastOlder || first - lastOlder.time > step * 1.5) return fresh
  return [...older, ...fresh]
}

/** 늘 같은 빈 목록 — 비어 있는 동안 차트·지표가 새 배열로 착각해 다시 계산하지 않게 한다. */
const EMPTY: Candle[] = []

/**
 * 봉 목록과 그 봉의 (종목, 주기)를 한 덩어리로 든다. 따로 들면 종목을 바꾼 직후 옛 종목의 봉이 새 종목 이름으로
 * 차트·캐시에 넘어갈 틈이 생긴다.
 */
interface Series {
  key: string
  candles: Candle[]
  stale: boolean
  /** 이 봉들이 거래소 값과 맞던 시각(ms) — 캐시에 함께 적는다. */
  at: number
}

/** 종목·주기를 막 열었을 때: 캐시에 있으면 그 봉으로 바로 시작한다. */
function openSeries(symbol: string, interval: Interval): Series {
  const cached = peekCandles(symbol, interval)
  return { key: candleKey(symbol, interval), candles: cached ?? EMPTY, stale: cached !== null, at: 0 }
}

/**
 * 차트 한 칸의 봉 목록 — 최신 limit 개를 받고, 왼쪽 끝에 닿으면 과거를 한 묶음씩 앞에 붙인다.
 * 시장(바이낸스·업비트·야후)은 lib/market 이 가른다. 전에 받아 둔 봉(lib/market/candleCache)이 있으면 먼저 보이고
 * 뒤에서 새로 받아 잇는다.
 */
export function useKlines(
  symbol: string,
  interval: Interval,
  limit = 1000,
): UseKlinesResult {
  const key = candleKey(symbol, interval)
  const [series, setSeries] = useState<Series>(() => openSeries(symbol, interval))
  // 종목·주기가 바뀐 그 렌더에서 바로 갈아끼운다 — 이펙트를 기다리면 한 번은 옛 봉이 새 종목 차트로 넘어간다.
  let current = series
  if (series.key !== key) {
    current = openSeries(symbol, interval)
    setSeries(current)
  }
  const candles = current.candles
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [exhausted, setExhausted] = useState(false)
  const reloadRef = useRef<(() => void) | null>(null)
  // 상태가 아니라 ref 로 가진다 — 스크롤 중 연달아 불려도 중복 요청을 막아야 한다.
  const busyRef = useRef(false)
  const seriesKeyRef = useRef(key)
  seriesKeyRef.current = key
  const olderControllerRef = useRef<AbortController | null>(null)
  // 자동 재시도 타이머 — 429/418 쿨다운이 끝날 때 한 번, 또는 캐시만 보이는 채 실패했을 때 STALE_RETRY_MS 뒤.
  const rateTimerRef = useRef<number | undefined>(undefined)
  const candlesRef = useRef<Candle[]>([])
  candlesRef.current = candles
  const staleRef = useRef(current.stale)
  staleRef.current = current.stale

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      const key = candleKey(symbol, interval)

      // 모바일에선 화면 전환·신호 끊김으로 한 번씩 실패한다. 몇 번 더 두드려본다.
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
          // 마우스를 올렸을 때 미리 받기 시작한 요청이 있으면 그 결과를 쓴다(같은 봉을 두 번 받지 않는다).
          const prefetched = attempt === 1 ? await pendingPrefetch(symbol, interval) : null
          const data = prefetched ?? (await fetchCandles(symbol, interval, limit, signal))
          // 받는 사이 종목·주기가 바뀌었으면 버린다(다른 차트 캔들이 섞이지 않게).
          if (signal?.aborted || seriesKeyRef.current !== key) return
          const at = Date.now()
          setSeries((prev) =>
            prev.key === key ? { key, candles: mergeLatest(prev.candles, data, INTERVAL_SECONDS[interval]), stale: false, at } : prev,
          )
          setError(null)
          setLoading(false)
          return
        } catch (err) {
          if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
          // 한도 초과는 재시도로 두드려도 소용없다 — 쿨다운이 끝날 때 딱 한 번만 다시 받는다.
          if (err instanceof RateLimitError) {
            if (seriesKeyRef.current !== key) return
            setError(err)
            setLoading(false)
            window.clearTimeout(rateTimerRef.current)
            const wait = Math.max(0, err.until - Date.now()) + 250 + Math.random() * 500
            rateTimerRef.current = window.setTimeout(() => {
              if (!signal?.aborted) void load(signal)
            }, wait)
            return
          }
          if (attempt === MAX_ATTEMPTS) {
            setError(err instanceof Error ? err : new Error(String(err)))
            setLoading(false)
            // 캐시에서 꺼낸 봉만 보이는 중이면 조금 뒤 다시 받는다. 빈 차트와 달리 '다시 시도' 버튼이 없어, 그만두면
            // 최근 봉이 빠진 차트가 그대로 남는다. 화면이 가려져 있으면 돌아올 때(visibilitychange) 받는다.
            if (staleRef.current && seriesKeyRef.current === key && document.visibilityState === 'visible') {
              window.clearTimeout(rateTimerRef.current)
              rateTimerRef.current = window.setTimeout(() => {
                if (!signal?.aborted) void load(signal)
              }, STALE_RETRY_MS)
            }
            return
          }
          try {
            await sleep(BASE_DELAY_MS * 2 ** (attempt - 1), signal)
          } catch {
            return
          }
        }
      }
    },
    [symbol, interval, limit],
  )

  useEffect(() => {
    const controller = new AbortController()
    olderControllerRef.current?.abort()
    olderControllerRef.current = null
    busyRef.current = false
    setLoadingOlder(false)
    setExhausted(false)
    void load(controller.signal)
    reloadRef.current = () => void load(controller.signal)
    // 메모리에 없던 묶음은 디스크(앱을 닫기 전에 본 것)에서 찾는다. 거래소 응답이 먼저 왔으면 그쪽이 맞다.
    if (candlesRef.current.length === 0) {
      const key = candleKey(symbol, interval)
      void readCandles(symbol, interval).then((cached) => {
        if (!cached || controller.signal.aborted) return
        setSeries((prev) => (prev.key === key && prev.candles.length === 0 ? { key, candles: cached, stale: true, at: 0 } : prev))
      })
    }
    return () => {
      controller.abort()
      olderControllerRef.current?.abort()
      olderControllerRef.current = null
      reloadRef.current = null
      window.clearTimeout(rateTimerRef.current)
    }
  }, [load, symbol, interval])

  // 거래소 값과 맞는 봉(막 받았거나 실시간으로 이어 온 것)만 캐시에 적는다. 캐시에서 꺼내기만 한 봉은 다시 적지 않는다 —
  // 적으면 "맞던 시각"이 지금으로 바뀌어 덜 찬 마지막 봉이 끝난 봉 행세를 한다.
  useEffect(() => {
    if (!series.stale && series.at > 0) rememberCandles(series.key, series.candles, series.at)
  }, [series])

  // 화면으로 돌아오거나 망이 살아나면 스스로 복구한다 — 사용자가 누르게 두지 않는다.
  useEffect(() => {
    const retry = () => {
      // 한도 초과 중엔 두드리지 않는다 — 쿨다운이 끝나면 load 가 스스로 재시도한다.
      if (document.visibilityState === 'visible' && rateLimitedUntil(symbol) <= Date.now()) reloadRef.current?.()
    }
    document.addEventListener('visibilitychange', retry)
    window.addEventListener('online', retry)
    return () => {
      document.removeEventListener('visibilitychange', retry)
      window.removeEventListener('online', retry)
    }
  }, [symbol])

  const loadOlder = useCallback(async () => {
    if (busyRef.current || exhausted || rateLimitedUntil(symbol) > Date.now()) return
    const oldest = candlesRef.current[0]
    if (!oldest) return

    // 받아오는 사이에 종목·주기가 바뀔 수 있다. 그때 온 것을 그대로 앞에 붙이면
    // 다른 주기의 캔들이 섞여 시간 순서가 깨진다.
    const token = candleKey(symbol, interval)
    const controller = new AbortController()
    olderControllerRef.current = controller
    busyRef.current = true
    setLoadingOlder(true)
    try {
      const page = await fetchOlder(symbol, interval, oldest.time, controller.signal)
      if (controller.signal.aborted || seriesKeyRef.current !== token) return
      const current = candlesRef.current[0]
      // 그 사이 새로 불러왔다면 기준점이 달라졌다는 뜻이다. 버린다.
      if (!current || current.time !== oldest.time) return

      const fresh = page.candles.filter((c) => c.time < oldest.time)
      if (fresh.length > 0) {
        setSeries((prev) => (prev.key === token ? { ...prev, candles: [...fresh, ...prev.candles] } : prev))
      }
      // 더 받을 과거가 없거나(상장 첫 봉·공급자 보관 한도) 아무것도 오지 않으면 그만 부른다.
      if (page.done || fresh.length === 0) setExhausted(true)
    } catch {
      /* 과거 로딩 실패는 조용히 넘긴다 — 이미 보고 있는 차트는 멀쩡하다. */
    } finally {
      if (olderControllerRef.current === controller) {
        olderControllerRef.current = null
        busyRef.current = false
        setLoadingOlder(false)
      }
    }

  }, [symbol, interval, exhausted])

  const reload = useCallback(() => load(), [load])

  const commit = useCallback(
    (candle: Candle) => {
      const last = candlesRef.current[candlesRef.current.length - 1]
      if (!last || candle.time < last.time) return
      if (candle.time - last.time > INTERVAL_SECONDS[interval] * 1.5) {
        // 붙이면 그 사이 봉이 빠진 채 이어져 가격이 뚝 끊겨 보인다 — 다시 받아 메운다.
        if (rateLimitedUntil(symbol) <= Date.now()) reloadRef.current?.()
        return
      }
      const key = candleKey(symbol, interval)
      setSeries((prev) => {
        if (prev.key !== key) return prev
        const tail = prev.candles[prev.candles.length - 1]
        if (!tail || candle.time < tail.time) return prev
        const next = candle.time === tail.time ? [...prev.candles.slice(0, -1), candle] : [...prev.candles, candle]
        // 캐시에서 꺼낸 봉에 이어 붙인 것이면 아직 거래소 값으로 확인되지 않았다 — at 을 건드리지 않는다.
        return { ...prev, candles: next, at: prev.stale ? prev.at : Date.now() }
      })
    },
    [symbol, interval],
  )

  return { candles, stale: current.stale, loading, error, reload, loadOlder, loadingOlder, exhausted, commit }
}
