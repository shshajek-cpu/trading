import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chart, type PaneInfo, type CompareInfo } from './Chart'
import { CoinIcon } from './CoinIcon'
import { useKlines } from '../hooks/useKlines'
import { useLiveCandles } from '../hooks/useLiveCandles'
import { useTicker24h } from '../hooks/useTicker24h'
import { useSymbols } from '../hooks/useSymbols'
import type { Candle, Interval } from '../lib/market/types'
import { rateLimitedUntil } from '../lib/market'
import { candleKey } from '../lib/market/candleCache'
import { exchangeLabel, shortSymbol } from '../lib/symbols'
import { marketOf } from '../lib/market/ids'
import type { ChartSettings } from '../lib/chartSettings'
import type { ChartType, ScaleMode } from '../lib/chartTypes'
import { INTERVAL_INFO, INTERVAL_SECONDS } from '../lib/intervals'
import type { IndicatorInstance } from '../lib/indicatorConfig'
import { indicatorTitle } from '../lib/indicatorConfig'
import type { PriceAlert } from '../lib/alertRules'
import type { Drawing, DrawingTool, MagnetMode, NewDrawing } from '../lib/drawings'
import type { Pin } from '../lib/pins'
import { computeFeatures, MIN_HISTORY, type FeatureSet } from '../lib/features'
import { CHART_PALETTES } from '../lib/theme'
import { computeIndicator, displayParts, indicatorLegend, type ComputedIndicator } from '../chart/compute'
import { formatPrice, formatVolume, barCloseTime, makeTimeFormatter } from '../chart/format'
import { createLiveFeed, type LiveBar } from '../chart/liveFeed'
import { getChart } from '../lib/chartRegistry'
import { setPaneCollapsed, useCollapsedPanes } from '../lib/paneView'
import { dataWindowStore, type DataWindowSection } from '../lib/dataWindow'
import type { Time } from 'lightweight-charts'
import type { ChartMenuRequest } from '../lib/chartMenu'
import { tip } from '../lib/tooltip'
import './chart.css'
import './indicators.css'

/** 웹소켓 틱이 이보다 오래 없으면 REST 재조회로 차트를 따라잡는다. */
const STALE_MS = 15000
/** 업비트는 체결로만 봉이 움직인다 — 거래가 뜸한 종목에서 헛 재조회를 하지 않게 길게 둔다. */
const UPBIT_STALE_MS = 120000

/**
 * 범례·지표·그리기 오버레이가 읽는 실시간 봉(React 상태)을 올리는 간격.
 * 차트의 끝 봉·현재가 선·배지는 이와 별개로 틱마다(한 프레임에 한 번) 통로로 바로 그린다.
 */
const LIVE_STATE_MS = 200

/** 리플레이 속도(봉당 ms). */
const REPLAY_SPEEDS: { label: string; ms: number }[] = [
  { label: '0.1초', ms: 100 },
  { label: '0.3초', ms: 300 },
  { label: '1초', ms: 1000 },
  { label: '3초', ms: 3000 },
]

/** 리플레이 스냅샷 — 진입(또는 도중 종목·주기 변경) 시점의 봉과 그 봉의 종목·주기. */
interface ReplayBase {
  key: string
  interval: Interval
  candles: Candle[]
}
/** 늘 같은 빈 목록 — 비워 둘 때 차트·지표가 새 배열로 착각해 다시 계산하지 않게 한다. */
const EMPTY_CANDLES: Candle[] = []

/** 시각 오름차순 봉 목록에서 그 시각의 봉(없으면 null). 십자선을 옮길 때마다 불린다. */
function barAt(candles: Candle[], time: number): Candle | null {
  let lo = 0
  let hi = candles.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const t = candles[mid].time
    if (t === time) return candles[mid]
    if (t < time) lo = mid + 1
    else hi = mid - 1
  }
  return null
}

/**
 * 범례 지표 줄을 접어 두었는가 — 칸마다(PiP 는 따로) 기기에 기억한다. 안 기억하면 새로고침·종목·주기를
 * 바꿀 때마다 도로 펼쳐지거나 접혀 매번 다시 눌러야 한다. 처음(기억한 값이 없을 때)은 접은 채 시작한다 —
 * 지표가 많으면 이름 줄이 차트를 가린다(특히 폰·분할 칸). 접혀 있으면 화살표 옆에 지표 개수를 보인다.
 */
const LEGEND_COLLAPSED_KEY = 'trading.legendCollapsed.v1'

function legendCollapsedSlot(cellIndex: number | null): string {
  return cellIndex === null ? 'pip' : String(cellIndex)
}

function loadLegendCollapsed(cellIndex: number | null): boolean {
  try {
    const all = JSON.parse(localStorage.getItem(LEGEND_COLLAPSED_KEY) ?? '{}') as Record<string, unknown>
    const saved = all[legendCollapsedSlot(cellIndex)]
    return typeof saved === 'boolean' ? saved : true
  } catch {
    return true
  }
}

function saveLegendCollapsed(cellIndex: number | null, collapsed: boolean) {
  try {
    const all = JSON.parse(localStorage.getItem(LEGEND_COLLAPSED_KEY) ?? '{}') as Record<string, unknown>
    all[legendCollapsedSlot(cellIndex)] = collapsed
    localStorage.setItem(LEGEND_COLLAPSED_KEY, JSON.stringify(all))
  } catch {
    /* 저장 못 해도 이번 화면에서는 접힌 채로 둔다 */
  }
}

export interface ChartCellProps {
  cellIndex: number | null
  symbol: string
  description: string
  interval: Interval
  /** 심볼 가격 소수 자릿수(셸이 priceDecimals(symbol, infos)로 준다). */
  pricePrecision: number
  chartType: ChartType
  scaleMode: ScaleMode
  autoScale: boolean
  onAutoScaleChange: (v: boolean) => void
  invertScale: boolean
  /** "시간 기준 세로 커서 고정" 시각(없으면 null). */
  lockedTime: number | null
  compare: string[]
  onCompareChange: (next: string[]) => void
  indicators: IndicatorInstance[]
  onIndicatorsChange: (next: IndicatorInstance[]) => void
  settings: ChartSettings
  alerts: PriceAlert[]
  drawings: Drawing[]
  drawingTool: DrawingTool
  magnet: MagnetMode
  stayInDrawingMode: boolean
  drawingsLocked: boolean
  drawingsHidden: boolean
  onCreateDrawing: (d: NewDrawing) => string
  onUpdateDrawing: (id: string, patch: Partial<Omit<Drawing, 'id'>>, opts?: { history?: boolean }) => void
  onRemoveDrawing: (id: string) => void
  onToolDone: () => void
  pinMode: boolean
  pins: Pin[]
  onAddPin: (input: { time: number; price: number; features: FeatureSet }) => void
  onPinFail: (reason: string) => void
  onLiveFeatures?: (f: FeatureSet | null) => void
  replay: boolean
  onReplayExit: () => void
  active: boolean
  highlightActive: boolean
  onActivate: () => void
  onPrice: (symbol: string, price: number) => void
  gridStyle?: React.CSSProperties
  /** 우클릭 메뉴 요청. PiP 창처럼 메뉴가 없는 곳은 넘기지 않는다. */
  onContextMenu?: (req: ChartMenuRequest) => void
  /** 범례의 🔔 — 그 지표로 알림 만들기. */
  onIndicatorAlert?: (instanceId: string) => void
  /** 범례의 ⚙(또는 지표 이름 두 번 누르기) — 그 지표의 설정 창을 연다. */
  onEditIndicator?: (instanceId: string) => void
  /** 폰: 시간축 오른쪽 모서리의 ⚙ — 가격 축 시트를 연다. */
  onScaleMenu?: () => void
  /** 사용자에게 짧게 알릴 말(예: 날짜로 이동이 그 날짜까지 닿지 못함). */
  onNotice?: (message: string) => void
  /** 켜면 다른 분할 칸과 십자선을 맞춘다(같은 종목 칸은 가로선 가격까지). 분할 칸은 늘 켜고, PiP 창은 끈다. */
  syncCrosshair?: boolean
  /** 켜면 다른 분할 칸과 시간축(스크롤·확대)을 맞춘다. PiP 창은 끈다. */
  syncTime?: boolean
  /** 밖(객체 트리)에서 고른 그림 — 이 칸에 있으면 선택한다. */
  drawingSelectRequest?: { id: string; nonce: number } | null
  /** 오른쪽 가격 축을 보일지(폰 설정). */
  priceAxisVisible?: boolean
  /** 켜면 이 칸의 값(십자선이 가리키는 봉 — 시고저종·거래량·지표)을 데이터 창에 올린다. 데이터 창이 열린 동안의 활성 칸만 켠다. */
  dataWindow?: boolean
}

/** 범례 조작용 소형 아이콘(직접 그린 SVG). */
function Ctl({ name }: { name: 'eye' | 'eyeOff' | 'gear' | 'caret' | 'close' | 'bell' | 'pick' | 'up' | 'down' | 'maximize' | 'fold' }) {
  const p: Record<typeof name, string> = {
    eye: 'M8 3.5C4.5 3.5 2 8 2 8s2.5 4.5 6 4.5S14 8 14 8 11.5 3.5 8 3.5Zm0 7A2.5 2.5 0 1 1 8 5.5a2.5 2.5 0 0 1 0 5Z',
    eyeOff: 'M2 2l12 12M6 6.2A2.5 2.5 0 0 0 9.8 9.8M8 3.5c3.5 0 6 4.5 6 4.5a12 12 0 0 1-1.8 2.3M4 4.6A12 12 0 0 0 2 8s2.5 4.5 6 4.5',
    gear: 'M8 5.5A2.5 2.5 0 1 0 8 10.5 2.5 2.5 0 0 0 8 5.5Zm5.4 2.5-1.3-.4a4 4 0 0 0-.4-1l.7-1.2-1-1-1.2.7a4 4 0 0 0-1-.4L8.9 2.6H7.1L6.8 3.9a4 4 0 0 0-1 .4L4.6 3.6l-1 1 .7 1.2a4 4 0 0 0-.4 1l-1.3.4v1.6l1.3.4a4 4 0 0 0 .4 1l-.7 1.2 1 1 1.2-.7a4 4 0 0 0 1 .4l.3 1.3h1.8l.3-1.3a4 4 0 0 0 1-.4l1.2.7 1-1-.7-1.2a4 4 0 0 0 .4-1l1.3-.4Z',
    caret: 'M4 6l4 4 4-4',
    close: 'M3 3l10 10M13 3 3 13',
    bell: 'M8 2.5a3.5 3.5 0 0 0-3.5 3.5v2.6L3 11h10l-1.5-2.4V6A3.5 3.5 0 0 0 8 2.5ZM6.6 12.8a1.5 1.5 0 0 0 2.8 0',
    pick: 'M8 2v12M2 8h4M4.5 6.5 6 8l-1.5 1.5M14 8h-4M11.5 6.5 10 8l1.5 1.5',
    up: 'M8 13V3M4 7l4-4 4 4',
    down: 'M8 3v10M4 9l4 4 4-4',
    maximize: 'M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3',
    fold: 'M3 8h10M5.5 2.5 8 5l2.5-2.5M5.5 13.5 8 11l2.5 2.5',
  }
  const stroke = name !== 'eye' && name !== 'gear'
  return (
    <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden="true">
      <path
        d={p[name]}
        fill={stroke ? 'none' : 'currentColor'}
        fillRule="evenodd"
        stroke={stroke ? 'currentColor' : 'none'}
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function ChartCell({
  cellIndex,
  symbol,
  description,
  interval,
  pricePrecision,
  chartType,
  scaleMode,
  autoScale,
  onAutoScaleChange,
  invertScale,
  lockedTime,
  compare,
  onCompareChange,
  indicators,
  onIndicatorsChange,
  settings,
  alerts,
  drawings,
  drawingTool,
  magnet,
  stayInDrawingMode,
  drawingsLocked,
  drawingsHidden,
  onCreateDrawing,
  onUpdateDrawing,
  onRemoveDrawing,
  onToolDone,
  pinMode,
  pins,
  onAddPin,
  onPinFail,
  onLiveFeatures,
  replay,
  onReplayExit,
  active,
  highlightActive,
  onActivate,
  onPrice,
  gridStyle,
  onContextMenu,
  onIndicatorAlert,
  onEditIndicator,
  onScaleMenu,
  onNotice,
  syncCrosshair,
  syncTime,
  drawingSelectRequest,
  priceAxisVisible,
  dataWindow,
}: ChartCellProps) {
  const [liveState, setLiveState] = useState<LiveBar | null>(null)
  const [hoverTime, setHoverTime] = useState<number | null>(null)
  const [collapsed, setCollapsed] = useState(() => loadLegendCollapsed(cellIndex))
  // 손가락으로 지표 줄을 눌러 조작 버튼을 편 지표(마우스는 올리기만 해도 보인다).
  const [ctlOpenFor, setCtlOpenFor] = useState<string | null>(null)
  const [panes, setPanes] = useState<{ list: PaneInfo[]; axisWidth: number }>({ list: [], axisWidth: 64 })
  const [compareInfo, setCompareInfo] = useState<CompareInfo[]>([])
  // 지표 칸 보기: 접은 칸은 기기에 기억하고 모든 분할 칸이 함께 쓴다. 최대화는 이 칸에서만, 새로고침하면 풀린다.
  const collapsedPanes = useCollapsedPanes()
  const [maximizedPane, setMaximizedPane] = useState<string | null>(null)
  const [narrow, setNarrow] = useState(false)
  const chartWrapRef = useRef<HTMLDivElement>(null)

  // 리플레이 상태.
  const [replayStart, setReplayStart] = useState<number | null>(null)
  const [replayPos, setReplayPos] = useState(0)
  const [replayPlaying, setReplayPlaying] = useState(false)
  const [replaySpeed, setReplaySpeed] = useState(1000)
  const [speedOpen, setSpeedOpen] = useState(false)
  const [replayBase, setReplayBase] = useState<ReplayBase | null>(null)

  const ticker = useTicker24h(symbol)
  const { candles, stale, loading, error, reload, loadOlder, loadingOlder, exhausted, commit } = useKlines(symbol, interval)
  const infos = useSymbols([symbol, ...compare])
  const symbolInfo = infos.find((i) => i.symbol === symbol)
  // 이 칸이 지금 보는 종목·주기. 실시간 봉에 붙여 두고, 다른 종목·주기의 봉이 늦게 와도 섞지 않는다.
  const seriesKey = candleKey(symbol, interval)
  const liveCandle = liveState?.key === seriesKey ? liveState.candle : null

  const lastTickRef = useRef(0)
  const onPriceRef = useRef(onPrice)
  onPriceRef.current = onPrice
  const lastRestCandleRef = useRef<Candle | null>(null)
  lastRestCandleRef.current = candles[candles.length - 1] ?? null

  // 봉(약 250ms)·체결(거래마다) 이벤트는 초당 수십 번 온다. 가장 최신 값만 모아 한 프레임에 한 번 반영한다.
  //  - 차트(끝 봉·현재가 선·배지)에는 통로(liveFeed)로 바로 넣는다 — React 를 거치지 않는다.
  //  - 범례·지표·그리기 오버레이가 읽는 React 상태는 LIVE_STATE_MS 에 한 번만 올린다.
  //  - 알림 검사(onPrice)는 250ms에 한 번이면 충분하다.
  const [liveFeed] = useState(createLiveFeed)
  const pendingRef = useRef<LiveBar | null>(null)
  const liveRef = useRef<LiveBar | null>(null)
  const frameRef = useRef(0)
  const priceSentAtRef = useRef(0)
  const stateSentAtRef = useRef(0)
  const stateTimerRef = useRef(0)
  /** 지금 실시간 봉을 React 상태에 올린다. */
  const publishLive = useCallback(() => {
    window.clearTimeout(stateTimerRef.current)
    stateTimerRef.current = 0
    stateSentAtRef.current = performance.now()
    if (liveRef.current) setLiveState(liveRef.current)
  }, [])
  const flushLive = useCallback(() => {
    frameRef.current = 0
    const next = pendingRef.current
    pendingRef.current = null
    if (!next || next.key !== seriesKey) return
    liveRef.current = next
    liveFeed.push(next)
    // 마지막으로 올린 지 LIVE_STATE_MS 가 지났으면 바로, 아니면 그때 한 번(그 사이 온 값 중 마지막 것이 올라간다).
    const wait = stateSentAtRef.current + LIVE_STATE_MS - performance.now()
    if (wait <= 0) publishLive()
    else if (!stateTimerRef.current) stateTimerRef.current = window.setTimeout(publishLive, wait)
    const now = Date.now()
    if (now - priceSentAtRef.current >= 250) {
      priceSentAtRef.current = now
      onPriceRef.current(symbol, next.candle.close)
    }
  }, [symbol, seriesKey, liveFeed, publishLive])
  const scheduleFlush = useCallback(() => {
    if (!frameRef.current) frameRef.current = requestAnimationFrame(flushLive)
  }, [flushLive])

  const handleCandle = useCallback(
    (candle: Candle) => {
      lastTickRef.current = Date.now()
      const held = pendingRef.current ?? liveRef.current
      const current = held?.key === seriesKey ? held.candle : null
      const bar: LiveBar = { key: seriesKey, candle }
      if (!current || candle.time <= current.time) {
        pendingRef.current = bar
        scheduleFlush()
        return
      }
      // 새 봉이 시작됐다 — 방금 끝난 봉을 목록에 확정한다. 차트에는 받아 둔 목록 + 진행 중인 봉 하나만 얹히므로,
      // 확정하지 않으면 지켜보는 동안 끝난 봉들이 사라지고 새 봉이 한참 전 봉 옆에 붙어 가격이 뚝 끊겨 보인다.
      commit(current)
      // 끝난 봉의 마지막 값과 새 봉을 차트에 바로 넣고, 새 봉은 React 상태에도 지금 올린다 — 확정한 봉과 같은 렌더에 그려진다.
      // LIVE_STATE_MS 뒤로 미루면 그 사이 확정한 봉이 상태에 남아 있던 옛 틱으로 덮인다.
      cancelAnimationFrame(frameRef.current)
      frameRef.current = 0
      pendingRef.current = null
      liveFeed.push({ key: seriesKey, candle: current })
      liveRef.current = bar
      liveFeed.push(bar)
      publishLive()
    },
    [seriesKey, scheduleFlush, commit, liveFeed, publishLive],
  )

  // 체결로 현재 봉의 종가·고가·저가·거래량을 바로 움직인다. 봉 이벤트가 오면 그 값으로 바로잡힌다.
  const handleTrade = useCallback(
    (price: number, qty: number, timeMs: number) => {
      lastTickRef.current = Date.now()
      const held = pendingRef.current ?? liveRef.current
      const base = (held?.key === seriesKey ? held.candle : null) ?? lastRestCandleRef.current
      if (!base) return
      const t = Math.floor(timeMs / 1000)
      // 봉의 마감(월봉은 28~31일 가변)을 넘긴 체결은 현재 봉에 섞지 않는다.
      if (t < base.time || t >= barCloseTime(base.time, interval)) return
      pendingRef.current = {
        key: seriesKey,
        candle: {
          ...base,
          close: price,
          high: Math.max(base.high, price),
          low: Math.min(base.low, price),
          volume: base.volume + qty,
        },
      }
      scheduleFlush()
    },
    [seriesKey, interval, scheduleFlush],
  )

  // 종목·주기가 바뀌거나 칸이 사라지면 쌓아 둔 실시간 값을 버린다.
  useEffect(
    () => () => {
      cancelAnimationFrame(frameRef.current)
      frameRef.current = 0
      window.clearTimeout(stateTimerRef.current)
      stateTimerRef.current = 0
      pendingRef.current = null
      liveRef.current = null
    },
    [symbol, interval],
  )

  const status = useLiveCandles(symbol, interval, {
    onCandle: handleCandle,
    onTrade: handleTrade,
    onReconnect: () => void reload(),
  })

  useEffect(() => {
    if (ticker) onPriceRef.current(ticker.symbol, ticker.lastPrice)
  }, [ticker])

  // 업비트는 체결이 뜸한 종목이면 조용한 게 정상이라 오래 기다린다(재조회는 원본 봉 여러 쪽을 받는다).
  // 야후는 폴링 자체가 재조회라 따로 따라잡지 않는다(장이 닫히면 새 봉이 없는 게 정상이다).
  const market = marketOf(symbol)
  const staleMs = market === 'upbit' ? UPBIT_STALE_MS : STALE_MS
  useEffect(() => {
    if (market === 'yahoo') return
    const timer = window.setInterval(() => {
      // 레이트리밋(429/418) 쿨다운 중엔 REST 를 건드리지 않는다 — getJson 이 즉시 던져 봤자 낭비다.
      if (rateLimitedUntil(symbol) > Date.now()) return
      if (Date.now() - lastTickRef.current > staleMs && !loading) void reload()
    }, staleMs)
    return () => window.clearInterval(timer)
  }, [reload, loading, symbol, staleMs, market])

  // 좁은 칸(범례 컨테이너 < 520px, 예: 폰)에서는 OHLC 를 한 줄로 접는다.
  useEffect(() => {
    const el = chartWrapRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setNarrow(e.contentRect.width < 520)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const seriesKeyRef = useRef(seriesKey)
  // 종목·주기를 바꾼 순간의 봉 목록 — 비어 있거나 캐시에서 꺼낸 봉이다. 거래소에서 새로 받으면 목록이 바뀐다.
  const staleCandlesRef = useRef<Candle[] | null>(null)
  if (seriesKeyRef.current !== seriesKey) {
    seriesKeyRef.current = seriesKey
    staleCandlesRef.current = candles
  }
  // 지금 종목·주기의 봉을 거래소에서 받았는가. 캐시에서 꺼낸 봉(stale)은 차트에는 바로 그리지만,
  // 최근 봉이 빠져 있을 수 있어 리플레이 스냅샷에는 쓰지 않는다.
  const candlesFresh = !stale && candles !== staleCandlesRef.current

  const mergedCandles = useMemo(() => {
    if (candles.length === 0 || !liveCandle) return candles
    const last = candles[candles.length - 1]
    if (liveCandle.time < last.time) return candles
    if (liveCandle.time === last.time) return [...candles.slice(0, -1), liveCandle]
    return [...candles, liveCandle]
  }, [candles, liveCandle])

  const replayPicking = replay && replayStart === null
  // 지금 종목·주기로 찍어 둔 리플레이 봉(아직 없으면 빈 목록).
  const replayBars = replay && replayBase?.key === seriesKey ? replayBase.candles : EMPTY_CANDLES

  // 리플레이 진입/이탈. 둘 다 스냅샷을 비운다 — 진입하면 아래 이펙트가 지금 봉으로 새로 찍는다.
  // 이탈하면 TradingView처럼 실시간 끝으로 돌아간다.
  const wasReplayRef = useRef(false)
  useEffect(() => {
    setReplayBase(null)
    setReplayStart(null)
    setReplayPos(0)
    setReplayPlaying(false)
    setSpeedOpen(false)
    if (!replay && wasReplayRef.current && cellIndex !== null) {
      // 전체 캔들이 다시 그려진 뒤에 옮겨야 한다.
      window.setTimeout(() => getChart(cellIndex)?.scrollToRealtime(), 50)
    }
    wasReplayRef.current = replay
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replay])

  // 스냅샷 찍기 — 진입 직후(또는 시작점 다시 선택), 그리고 리플레이 도중 종목·주기를 바꿔 새 봉이 온 뒤.
  // 옛 종목 봉은 새 종목에 섞지 않는다. 도중에 바꿨으면 새 봉이 시작점을 품을 때 보던 시점을 이어 가고,
  // 품지 못하면 시작점을 다시 고르게 한다.
  useEffect(() => {
    if (!replay || replayBase?.key === seriesKey) return
    if (!candlesFresh || mergedCandles.length === 0) return
    setReplayBase({ key: seriesKey, interval, candles: mergedCandles })
    const prevBars = replayBase?.candles ?? EMPTY_CANDLES
    const prevBar = prevBars[Math.min(replayPos, prevBars.length - 1)]
    if (!replayBase || !prevBar || replayStart === null) {
      setReplayPos(0)
      return
    }
    // 리플레이의 "지금" = 보이던 마지막 봉이 끝나는 시각. 새 주기에선 그때까지 끝난 봉만 보여 준다(미래가 새지 않게).
    const now = barCloseTime(prevBar.time, replayBase.interval)
    let idx = mergedCandles.length - 1
    while (idx >= 0 && barCloseTime(mergedCandles[idx].time, interval) > now) idx--
    if (mergedCandles[0].time > replayStart || idx < 0) {
      setReplayStart(null)
      setReplayPos(0)
      setReplayPlaying(false)
      return
    }
    setReplayPos(idx)
  }, [replay, replayBase, seriesKey, interval, candlesFresh, mergedCandles, replayStart, replayPos])

  // 재생: 일정 간격으로 한 봉씩 전진.
  const replayTotal = replayBars.length
  useEffect(() => {
    if (replayTotal === 0 || replayStart === null || !replayPlaying) return
    const timer = window.setInterval(() => {
      setReplayPos((pos) => {
        if (pos >= replayTotal - 1) {
          setReplayPlaying(false)
          return pos
        }
        return pos + 1
      })
    }, replaySpeed)
    return () => window.clearInterval(timer)
  }, [replayTotal, replayStart, replayPlaying, replaySpeed])

  // 차트에 넘길 캔들 — 리플레이 중엔 잘라서, 아니면 실시간 병합본.
  const chartCandles = useMemo(() => {
    if (!replay) return mergedCandles
    if (replayBars.length === 0) {
      // 아직 안 찍었다. 진입 직후엔 곧 찍을 지금 봉을, 도중에 종목·주기를 바꿨으면 새 스냅샷 전까지 비운다.
      return !replayBase && candlesFresh ? mergedCandles : EMPTY_CANDLES
    }
    if (replayStart === null) return replayBars
    return replayBars.slice(0, Math.max(1, replayPos + 1))
  }, [replay, replayBars, replayBase, candlesFresh, replayStart, replayPos, mergedCandles])

  const palette = CHART_PALETTES[settings.theme]

  // 지표 계산: 봉 수·첫 봉이 바뀌면(새 봉·과거 불러오기·리플레이) 바로, 진행 중인 봉은 1초에 한 번
  // 다시 계산한다(요건: ≤1/s). 거래량 급증처럼 봉이 끝나기 전에 보여야 하는 지표가 실시간으로 따라간다.
  // 봉과 그 봉의 종목·주기를 함께 든다 — 받아 둔 봉으로 바로 넘어가면 종목만 다르고 봉 수·첫 봉 시각이 같을 수 있다
  // (그러면 옛 종목 봉으로 계산한 선이 새 종목 차트에 1초 가까이 남는다).
  const [indicatorSource, setIndicatorSource] = useState({ key: seriesKey, candles: chartCandles })
  if (
    indicatorSource.key !== seriesKey ||
    chartCandles.length !== indicatorSource.candles.length ||
    chartCandles[0]?.time !== indicatorSource.candles[0]?.time
  ) {
    setIndicatorSource({ key: seriesKey, candles: chartCandles })
  }
  const indicatorCandles = indicatorSource.candles
  const latestSourceRef = useRef(indicatorSource)
  if (latestSourceRef.current.key !== seriesKey || latestSourceRef.current.candles !== chartCandles) {
    latestSourceRef.current = { key: seriesKey, candles: chartCandles }
  }
  useEffect(() => {
    const timer = window.setInterval(() => {
      const latest = latestSourceRef.current
      setIndicatorSource((prev) => (prev.key === latest.key && prev.candles === latest.candles ? prev : latest))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])
  const computed = useMemo<ComputedIndicator[]>(
    () =>
      indicators
        .filter((i) => i.visible)
        .map((i) => computeIndicator(i, indicatorCandles, palette)),
    [indicatorCandles, indicators, palette],
  )
  // 차트·범례는 부분 단위로 다룬다 — 세트 지표는 이평선(가격 칸)·거래량 급증·RSI(각자 칸)로 펴진다.
  const parts = useMemo(() => computed.flatMap(displayParts), [computed])
  const partById = useMemo(() => {
    const map: Record<string, ComputedIndicator> = {}
    for (const c of parts) map[c.instanceId] = c
    return map
  }, [parts])

  // 범례에 쓸 봉 — 크로스헤어를 올렸으면 그 봉, 아니면 마지막.
  const legendCandle = useMemo(() => {
    if (hoverTime !== null) {
      const found = barAt(chartCandles, hoverTime)
      if (found) return found
    }
    return chartCandles[chartCandles.length - 1] ?? null
  }, [hoverTime, chartCandles])
  const legendUp = legendCandle ? legendCandle.close >= legendCandle.open : true
  const legendChange = legendCandle ? legendCandle.close - legendCandle.open : 0
  const legendChangePct =
    legendCandle && legendCandle.open > 0 ? (legendChange / legendCandle.open) * 100 : 0

  // 핀 클릭/리플레이 클릭 라우팅.
  const handleChartClick = useCallback(
    (time: number, price: number) => {
      if (replayPicking) {
        // 스냅샷 전(종목·주기를 막 바꿈)엔 replayBars 가 비어 고를 봉이 없다.
        const idx = replayBars.findIndex((c) => c.time === time)
        if (idx >= 0) {
          setReplayStart(time)
          setReplayPos(idx)
        }
        return
      }
      if (pinMode) {
        const idx = mergedCandles.findIndex((c) => c.time === time)
        if (idx < 0) return onPinFail('캔들을 찾지 못했습니다.')
        if (idx < MIN_HISTORY)
          return onPinFail(
            `지표를 계산하려면 앞쪽 캔들이 ${MIN_HISTORY}개 이상 필요합니다. 왼쪽으로 밀어 과거를 더 불러오세요.`,
          )
        const features = computeFeatures(mergedCandles, idx)
        if (!features) return onPinFail('이 지점은 지표를 계산할 수 없습니다.')
        onAddPin({ time, price, features })
      }
    },
    [replayPicking, replayBars, pinMode, mergedCandles, onAddPin, onPinFail],
  )

  // 맨 끝 봉 기준 실시간 지표(핀 자동 판정용).
  useEffect(() => {
    if (!onLiveFeatures) return
    if (mergedCandles.length <= MIN_HISTORY) {
      onLiveFeatures(null)
      return
    }
    onLiveFeatures(computeFeatures(mergedCandles, mergedCandles.length - 1))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mergedCandles.length, symbol, interval, onLiveFeatures])

  const symbolAlerts = useMemo(() => alerts.filter((a) => a.symbol === symbol && a.active), [alerts, symbol])
  const symbolDrawings = useMemo(() => drawings.filter((d) => d.symbol === symbol), [drawings, symbol])

  const overlayEnabled = active && !pinMode && !replayPicking

  const toggleVisible = useCallback(
    (id: string) => onIndicatorsChange(indicators.map((i) => (i.id === id ? { ...i, visible: !i.visible } : i))),
    [indicators, onIndicatorsChange],
  )
  const removeIndicator = useCallback(
    (id: string) => onIndicatorsChange(indicators.filter((i) => i.id !== id)),
    [indicators, onIndicatorsChange],
  )
  // 볼륨 프로파일 POC — 스크롤·확대마다 바뀌므로 React 상태를 거치지 않고, 차트가 알릴 때 범례 글자를 바로 고친다.
  // 값은 따로 들고 있다가 범례 줄이 새로 그려질 때 채운다.
  const pocPricesRef = useRef(new Map<string, number | null>())
  const pocElsRef = useRef(new Map<string, HTMLElement>())
  const onVolumeProfilePoc = useCallback(
    (id: string, price: number | null) => {
      pocPricesRef.current.set(id, price)
      const el = pocElsRef.current.get(id)
      if (el) el.textContent = price === null ? '—' : formatPrice(price, pricePrecision)
    },
    [pricePrecision],
  )
  // Chart 는 memo 다 — 십자선을 옮겨 범례만 바뀔 때 차트·그리기 오버레이까지 다시 그리지 않게, 넘기는 콜백을 고정한다.
  // 지표 칸을 가진 지표들 — 목록 순서가 곧 칸 순서다. 세트 지표는 칸이 여럿이어도 한 덩어리로 옮긴다.
  const paneOwners = useMemo(() => {
    const ids: string[] = []
    for (const c of parts) {
      if (c.overlay || c.isVolume) continue
      const owner = c.parentId ?? c.instanceId
      if (!ids.includes(owner)) ids.push(owner)
    }
    return ids
  }, [parts])
  /** 지표 칸을 위(-1)·아래(+1) 칸과 자리를 바꾼다 — 지표 목록에서 두 지표의 자리를 바꾸므로 모든 분할 칸에 같이 적용된다. */
  const movePane = useCallback(
    (ownerId: string, direction: -1 | 1) => {
      const at = paneOwners.indexOf(ownerId)
      const other = at < 0 ? undefined : paneOwners[at + direction]
      const a = indicators.findIndex((i) => i.id === ownerId)
      const b = indicators.findIndex((i) => i.id === other)
      if (a < 0 || b < 0) return
      const next = [...indicators]
      next[a] = indicators[b]
      next[b] = indicators[a]
      onIndicatorsChange(next)
    },
    [paneOwners, indicators, onIndicatorsChange],
  )
  // 최대화한 칸의 지표가 사라졌으면(삭제·숨김) 최대화도 없던 것으로 본다.
  const maxPane = maximizedPane !== null && partById[maximizedPane] ? maximizedPane : null
  const handleReachStart = useCallback(() => void loadOlder(), [loadOlder])
  const handlePanes = useCallback((list: PaneInfo[], axisWidth: number) => setPanes({ list, axisWidth }), [])
  // 미니창(PiP)은 보기 전용이다 — 설정·알림 창이 본 창에 뜨므로 범례 조작 버튼을 두지 않는다.
  const legendControls = cellIndex !== null

  // 가격 칸 범례 줄: 가격 칸에 그리는 부분마다 한 줄. 숨겼거나 아직 계산 전인 지표도 한 줄(“숨김”).
  type LegendRow = { inst: IndicatorInstance; part: ComputedIndicator | null }
  const mainRows = indicators.flatMap((inst): LegendRow[] => {
    const own = parts.filter((c) => (c.parentId ?? c.instanceId) === inst.id)
    if (own.length === 0) return [{ inst, part: null }]
    return own.filter((c) => c.overlay || c.isVolume).map((part) => ({ inst, part }))
  })
  const rowKeys = new Set([...indicators.map((i) => i.id), ...parts.map((c) => c.instanceId)])
  const ctlOpen = ctlOpenFor !== null && rowKeys.has(ctlOpenFor) ? ctlOpenFor : null

  const fmtPrice = (v: number) => formatPrice(v, pricePrecision)

  // 데이터 창 — 범례와 같은 봉·같은 형식의 값을 한 표로 올린다. 범례가 바뀌는 렌더마다 다시 올린다(열려 있을 때만).
  useEffect(() => {
    if (!dataWindow) return
    const sections: DataWindowSection[] = []
    if (legendCandle) {
      const color = legendUp ? settings.upColor : settings.downColor
      const sign = legendUp ? '+' : ''
      sections.push({
        title: '봉',
        entries: [
          { label: '시각', text: makeTimeFormatter(settings.timezone, INTERVAL_SECONDS[interval] < 86400)(legendCandle.time as Time) },
          { label: '시가', text: fmtPrice(legendCandle.open), color },
          { label: '고가', text: fmtPrice(legendCandle.high), color },
          { label: '저가', text: fmtPrice(legendCandle.low), color },
          { label: '종가', text: fmtPrice(legendCandle.close), color },
          { label: '변동', text: `${sign}${fmtPrice(legendChange)} (${sign}${legendChangePct.toFixed(2)}%)`, color },
          { label: '거래량', text: formatVolume(legendCandle.volume) },
        ],
      })
    }
    for (const part of parts) {
      const legend = indicatorLegend(part, hoverTime, fmtPrice)
      // 이름 없는 선이 여럿이면(멀티 이동평균) 순서 번호를 붙인다 — 값의 색이 선 색이고, 순서는 제목의 기간 순서다.
      const unnamed = legend.filter((e) => !e.label).length
      let nth = 0
      const entries = legend.map((e) => ({ label: e.label ?? (unnamed > 1 ? `선 ${++nth}` : '값'), text: e.text, color: e.color }))
      if (entries.length > 0) sections.push({ title: part.title, entries })
    }
    if (compareInfo.length > 0) {
      sections.push({
        title: '비교',
        entries: compareInfo.map((c) => ({
          label: shortSymbol(c.symbol),
          text: `${c.changePct >= 0 ? '+' : ''}${c.changePct.toFixed(2)}%`,
          color: c.color,
        })),
      })
    }
    dataWindowStore.set({
      title: `${description} · ${INTERVAL_INFO[interval].short}`,
      hovering: hoverTime !== null && legendCandle?.time === hoverTime,
      sections,
    })
  })
  useEffect(() => {
    if (!dataWindow) return
    return () => dataWindowStore.set(null)
  }, [dataWindow])

  /** POC 칸을 차트 알림과 잇는다. 글자는 React 가 아니라 이 함수와 onVolumeProfilePoc 가 채운다. */
  const bindPoc = (id: string, el: HTMLElement | null) => {
    if (!el) {
      pocElsRef.current.delete(id)
      return
    }
    pocElsRef.current.set(id, el)
    const price = pocPricesRef.current.get(id) ?? null
    el.textContent = price === null ? '—' : fmtPrice(price)
  }

  /**
   * 범례 한 줄. 조작 버튼(숨기기·설정·알림·삭제)은 원래 지표 전체에 건다 — 세트의 어느 줄에서 눌러도 같다.
   * ownPane 이면 지표 칸의 줄이다 — 칸 옮기기·최대화·접기 버튼을 더한다.
   */
  const renderIndicatorRow = (inst: IndicatorInstance, comp: ComputedIndicator | null, ownPane = false) => {
    const rowKey = comp?.instanceId ?? inst.id
    const paneAt = ownPane ? paneOwners.indexOf(inst.id) : -1
    const paneMax = ownPane && maxPane === rowKey
    const paneFolded = ownPane && collapsedPanes.includes(rowKey)
    const entries = comp && inst.visible ? indicatorLegend(comp, hoverTime, fmtPrice) : []
    const open = ctlOpen === rowKey
    return (
      // 줄을 누르면(터치) 조작 버튼을 펴고 접는다. 버튼 누름은 버튼이 처리한다.
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
      <div
        className={`tv-ind-row${open ? ' open' : ''}`}
        key={rowKey}
        onClick={(e) => {
          if (!legendControls || (e.target as Element).closest('button')) return
          setCtlOpenFor(open ? null : rowKey)
        }}
      >
        <span
          className="tv-ind-title"
          onDoubleClick={legendControls && onEditIndicator ? () => onEditIndicator(inst.id) : undefined}
        >
          {comp?.title ?? indicatorTitle(inst)}
        </span>
        {inst.visible ? (
          <>
            {entries.map((e, i) => (
              <span key={i} className="tv-ind-val" style={{ color: e.color }}>
                {e.label ? <em>{e.label}</em> : null}
                {e.text}
              </span>
            ))}
            {comp?.volumeProfile && (
              <span className="tv-ind-val" style={{ color: comp.volumeProfile.style.pocColor }}>
                <em>POC</em>
                <span ref={(el) => bindPoc(rowKey, el)} />
              </span>
            )}
          </>
        ) : (
          <span className="tv-ind-hidden">숨김</span>
        )}
        {legendControls && (
          <span className="tv-ind-ctl">
            <button
              type="button"
              {...tip(inst.visible ? '숨기기' : '표시', '지표를 지우지 않고 차트에서 잠시 감춥니다.')}
              aria-label={inst.visible ? '숨기기' : '표시'}
              onClick={() => toggleVisible(inst.id)}
            >
              <Ctl name={inst.visible ? 'eye' : 'eyeOff'} />
            </button>
            {onEditIndicator && (
              <button
                type="button"
                {...tip('설정', '기간·기준값·색 같은 이 지표의 설정을 바꿉니다. 이름이나 차트의 선을 두 번 눌러도 열립니다.')}
                aria-label="설정"
                onClick={() => onEditIndicator(inst.id)}
              >
                <Ctl name="gear" />
              </button>
            )}
            {/* 볼륨 프로파일은 봉마다의 값이 없어 알림을 걸 수 없다. */}
            {onIndicatorAlert && inst.kind !== 'vpvr' && (
              <button
                type="button"
                {...tip('알림 추가', '이 지표 값이 정한 조건에 닿으면 알려 줍니다.')}
                aria-label="이 지표에 알림 추가"
                onClick={() => onIndicatorAlert(inst.id)}
              >
                <Ctl name="bell" />
              </button>
            )}
            {ownPane && (
              <>
                <button
                  type="button"
                  className="pane-first"
                  {...tip('위로', '이 지표 칸을 한 칸 위로 옮깁니다. 모든 분할 칸에 같이 적용됩니다.')}
                  aria-label="칸을 위로"
                  disabled={paneAt <= 0}
                  onClick={() => movePane(inst.id, -1)}
                >
                  <Ctl name="up" />
                </button>
                <button
                  type="button"
                  {...tip('아래로', '이 지표 칸을 한 칸 아래로 옮깁니다. 모든 분할 칸에 같이 적용됩니다.')}
                  aria-label="칸을 아래로"
                  disabled={paneAt < 0 || paneAt >= paneOwners.length - 1}
                  onClick={() => movePane(inst.id, 1)}
                >
                  <Ctl name="down" />
                </button>
                <button
                  type="button"
                  className={paneMax ? 'active' : undefined}
                  {...tip('최대화', '이 지표 칸만 크게 봅니다. 한 번 더 누르면 돌아옵니다.')}
                  aria-label="칸 최대화"
                  aria-pressed={paneMax}
                  onClick={() => {
                    if (!paneMax) setPaneCollapsed(rowKey, false)
                    setMaximizedPane(paneMax ? null : rowKey)
                  }}
                >
                  <Ctl name="maximize" />
                </button>
                <button
                  type="button"
                  className={paneFolded ? 'active' : undefined}
                  {...tip('접기', '지표는 그대로 두고 이 칸을 이름 줄만 남게 접습니다. 한 번 더 누르면 펴집니다.')}
                  aria-label="칸 접기"
                  aria-pressed={paneFolded}
                  onClick={() => {
                    if (paneMax) setMaximizedPane(null)
                    setPaneCollapsed(rowKey, !paneFolded)
                  }}
                >
                  <Ctl name="fold" />
                </button>
              </>
            )}
            <button type="button" {...tip('삭제', '이 지표를 차트에서 뺍니다.')} aria-label="삭제" onClick={() => removeIndicator(inst.id)}>
              <Ctl name="close" />
            </button>
          </span>
        )}
      </div>
    )
  }

  return (
    // 칸 어디를 눌러도 활성 칸이 되게 하는 래퍼. 폰에서 차트를 끌면 mousedown 이 오지 않으므로 pointerdown 으로 잡는다.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
    <section
      className={`chart-cell${active ? ' active' : ''}${highlightActive && active ? ' highlight' : ''}`}
      style={gridStyle}
      onPointerDownCapture={onActivate}
    >
      <div className="cell-chart" ref={chartWrapRef}>
        <Chart
          symbol={symbol}
          interval={interval}
          candles={chartCandles}
          pricePrecision={pricePrecision}
          chartType={chartType}
          scaleMode={scaleMode}
          autoScale={autoScale}
          onAutoScaleChange={onAutoScaleChange}
          invertScale={invertScale}
          lockedTime={lockedTime}
          compare={compare}
          indicators={parts}
          settings={settings}
          alerts={symbolAlerts}
          drawings={symbolDrawings}
          pins={pins}
          cellIndex={cellIndex}
          drawingTool={drawingTool}
          magnet={magnet}
          stayInDrawingMode={stayInDrawingMode}
          drawingsLocked={drawingsLocked}
          drawingsHidden={drawingsHidden}
          overlayEnabled={overlayEnabled}
          onCreateDrawing={onCreateDrawing}
          onUpdateDrawing={onUpdateDrawing}
          onRemoveDrawing={onRemoveDrawing}
          onToolDone={onToolDone}
          onReachStart={handleReachStart}
          exhausted={exhausted}
          stale={stale}
          liveFeed={liveFeed}
          live={!replay}
          onHoverTime={setHoverTime}
          onPanes={handlePanes}
          replayPick={replayPicking}
          captureClicks={pinMode || replayPicking}
          onChartClick={handleChartClick}
          onCompareInfo={setCompareInfo}
          onContextMenu={onContextMenu}
          onNotice={onNotice}
          syncCrosshair={syncCrosshair}
          syncTime={syncTime}
          drawingSelectRequest={drawingSelectRequest}
          onEditIndicator={legendControls ? onEditIndicator : undefined}
          onVolumeProfilePoc={onVolumeProfilePoc}
          priceAxisVisible={priceAxisVisible}
          maximizedPane={maxPane}
          collapsedPanes={collapsedPanes}
        />

        {/* 트레이딩뷰식 범례(왼쪽 위). */}
        {/* 오실레이터 패널이 많아 메인 패널이 낮아지면 범례가 아래 패널을 덮지 않게 메인 패널 높이에서 자른다. */}
        <div className="tv-legend" style={panes.list[0] ? { maxHeight: Math.max(40, panes.list[0].top - 6), overflow: 'hidden' } : undefined}>
          {settings.showStatusLine && (
            <>
              <div className="tv-legend-head">
                <CoinIcon symbol={symbol} size={18} />
                <span className="tv-legend-title">{description}</span>
                <span className="tv-legend-meta">
                  · {INTERVAL_INFO[interval].short} · {exchangeLabel(symbol, infos)}
                  {symbolInfo?.delay ? ` · ${symbolInfo.delay}분 지연` : ''}
                </span>
                <span className={`tv-dot ${status === 'open' ? 'ok' : status === 'connecting' ? 'warn' : 'bad'}`} />
              </div>
              {settings.showLegendOhlc && legendCandle && !narrow && (
                <div className="tv-legend-ohlc" style={{ color: legendUp ? settings.upColor : settings.downColor }}>
                  {([
                    ['시', legendCandle.open],
                    ['고', legendCandle.high],
                    ['저', legendCandle.low],
                    ['종', legendCandle.close],
                  ] as const).map(([label, value]) => (
                    <span key={label}>
                      <em>{label}</em>
                      {fmtPrice(value)}
                    </span>
                  ))}
                  <span className="tv-legend-chg">
                    {legendUp ? '+' : ''}
                    {fmtPrice(legendChange)} ({legendUp ? '+' : ''}
                    {legendChangePct.toFixed(2)}%)
                  </span>
                </div>
              )}
              {settings.showLegendOhlc && legendCandle && narrow && (
                <div className="tv-legend-ohlc compact" style={{ color: legendUp ? settings.upColor : settings.downColor }}>
                  <span>
                    <em>C</em>
                    {fmtPrice(legendCandle.close)}
                  </span>
                  <span className="tv-legend-chg">
                    {legendUp ? '+' : ''}
                    {fmtPrice(legendChange)} ({legendUp ? '+' : ''}
                    {legendChangePct.toFixed(2)}%)
                  </span>
                </div>
              )}
            </>
          )}

          {settings.showIndicatorLegend && (mainRows.length > 0 || compare.length > 0) && (
            <div className="tv-legend-inds">
              <button
                type="button"
                className="tv-legend-collapse"
                {...tip(collapsed ? '지표 펼치기' : '지표 접기', '가격 칸의 지표 이름 줄을 접거나 폅니다.')}
                aria-expanded={!collapsed}
                onClick={() => {
                  const next = !collapsed
                  setCollapsed(next)
                  saveLegendCollapsed(cellIndex, next)
                }}
              >
                <span className={collapsed ? 'flip' : undefined}>
                  <Ctl name="caret" />
                </span>
                {collapsed && <span className="tv-legend-count">{mainRows.length + compare.length}</span>}
              </button>
              {!collapsed && (
                <div className="tv-legend-inds-list">
                  {mainRows.map(({ inst, part }) => renderIndicatorRow(inst, part))}
                  {compare.map((sym) => {
                    const info = compareInfo.find((c) => c.symbol === sym)
                    return (
                      <div className="tv-ind-row compare" key={sym}>
                        <span className="tv-ind-title" style={info ? { color: info.color } : undefined}>
                          {shortSymbol(sym)}
                        </span>
                        {info && (
                          <span className="tv-ind-val" style={{ color: info.color }}>
                            {info.changePct >= 0 ? '+' : ''}
                            {info.changePct.toFixed(2)}%
                          </span>
                        )}
                        <button
                          type="button"
                          {...tip('비교 제거', '겹쳐 보던 이 종목을 뺍니다.')}
                          aria-label="비교 제거"
                          onClick={() => onCompareChange(compare.filter((s) => s !== sym))}
                        >
                          <Ctl name="close" />
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 오실레이터 패널 범례 — 잰 패널 상단 위치에 놓는다. */}
        {settings.showIndicatorLegend &&
          panes.list.map((pane) => {
            const part = partById[pane.instanceId]
            const inst = part && indicators.find((i) => i.id === (part.parentId ?? part.instanceId))
            if (!part || !inst) return null
            return (
              <div className="tv-osc-legend" key={pane.instanceId} style={{ top: `${pane.top + 4}px` }}>
                {renderIndicatorRow(inst, part, true)}
              </div>
            )
          })}

        {onScaleMenu && (
          <button
            type="button"
            className="cell-scale-btn"
            // 가격 축을 끄면 폭이 0 이 된다 — 다시 켤 수 있게 손가락 크기는 남긴다.
            style={{ width: Math.max(panes.axisWidth, 44) }}
            aria-label="가격 축 설정"
            onClick={onScaleMenu}
          >
            <Ctl name="gear" />
          </button>
        )}

        {/* 받아 둔 봉을 먼저 그려 둔 채 새로 받는 동안 — 칸 맨 위의 얇은 진행 줄(금방 끝나면 보이지 않는다). */}
        {stale && loading && <div className="cell-loadbar" aria-hidden="true" />}
        {/* 새로 받지 못한 채 받아 둔 봉만 보이는 중 — 최근 봉이 빠져 있을 수 있음을 알린다(곧 다시 받는다). */}
        {stale && error && !loading && chartCandles.length > 0 && (
          <div className="cell-stale-note" role="status">
            최근 봉을 받지 못했습니다 · 다시 시도합니다
          </div>
        )}

        {loadingOlder && (
          <div className="loading-older">
            <span className="spinner" />
            과거 불러오는 중
          </div>
        )}

        {loading && chartCandles.length === 0 && (
          <div className="overlay">
            <span className="spinner lg" />
            불러오는 중
          </div>
        )}
        {error && chartCandles.length === 0 && (
          <div className="overlay error">
            <p>
              {error.message === 'Failed to fetch'
                ? '연결이 끊겼습니다. 네트워크를 확인해 주세요.'
                : `데이터를 불러오지 못했습니다: ${error.message}`}
            </p>
            <button type="button" className="cta" onClick={() => void reload()}>
              다시 시도
            </button>
          </div>
        )}

        {/* 리플레이 안내 + 컨트롤러. */}
        {replayPicking && <div className="replay-hint">리플레이 시작점을 선택하세요</div>}
        {replay && replayStart !== null && replayTotal > 0 && (
          <div className="replay-controller">
            <button
              type="button"
              {...tip('시작점 다시 선택', '재생을 멈추고 리플레이를 시작할 봉을 차트에서 새로 고릅니다.')}
              aria-label="시작점 다시 선택"
              onClick={() => {
                // 스냅샷도 비운다 — 진입 뒤 새로 생긴 봉·더 불러온 과거까지 포함해 다시 찍는다.
                setReplayBase(null)
                setReplayStart(null)
                setReplayPos(0)
                setReplayPlaying(false)
                setSpeedOpen(false)
              }}
            >
              <Ctl name="pick" />
            </button>
            <button
              type="button"
              {...tip('한 봉 뒤로', '마지막 봉 하나를 되돌려 감춥니다.')}
              aria-label="한 봉 뒤로"
              onClick={() => setReplayPos((p) => Math.max(0, p - 1))}
            >
              ⏮
            </button>
            <button
              type="button"
              {...tip(replayPlaying ? '일시정지' : '재생', '고른 시점부터 봉을 정한 속도로 하나씩 보여 줍니다.')}
              onClick={() => setReplayPlaying((v) => !v)}
            >
              {replayPlaying ? '⏸' : '▶'}
            </button>
            <button
              type="button"
              {...tip('한 봉 앞으로', '다음 봉 하나만 보여 줍니다.')}
              onClick={() => setReplayPos((p) => Math.min(replayTotal - 1, p + 1))}
            >
              ⏭
            </button>
            <div className="replay-speed">
              <button type="button" {...tip('재생 속도', '봉이 하나씩 나오는 간격')} onClick={() => setSpeedOpen((v) => !v)}>
                {REPLAY_SPEEDS.find((s) => s.ms === replaySpeed)?.label ?? '1초'}
              </button>
              {speedOpen && (
                <div className="replay-speed-menu">
                  {REPLAY_SPEEDS.map((s) => (
                    <button
                      key={s.ms}
                      type="button"
                      className={s.ms === replaySpeed ? 'active' : undefined}
                      onClick={() => {
                        setReplaySpeed(s.ms)
                        setSpeedOpen(false)
                      }}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button type="button" className="replay-live" {...tip('실시간으로', '리플레이를 끝내고 지금 시세로 돌아갑니다.')} onClick={onReplayExit}>
              실시간으로
            </button>
            <button type="button" {...tip('리플레이 종료')} aria-label="리플레이 종료" onClick={onReplayExit}>
              <Ctl name="close" />
            </button>
          </div>
        )}
      </div>
    </section>
  )
}
