import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
  createSeriesMarkers,
  createTextWatermark,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type ISeriesPrimitive,
  type ITextWatermarkPluginApi,
  type Logical,
  type LogicalRange,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts'
import { fetchCandles, OLDER_CHUNK } from '../lib/market'
import { candleKey } from '../lib/market/candleCache'
import type { Candle, Interval } from '../lib/market/types'
import { INTERVAL_SECONDS } from '../lib/intervals'
import { isChannelKind, isMoveKind, priceBand, PRICE_ALERT_KIND_LABELS, type PriceAlert } from '../lib/alertRules'
import { isPointerTool, type Drawing, type DrawingTool, type MagnetMode, type NewDrawing } from '../lib/drawings'
import type { Pin } from '../lib/pins'
import { SIDE_COLORS } from '../lib/pins'
import { CHART_PALETTES, INDICATOR_PALETTE } from '../lib/theme'
import { canvasFont, useFontVersion } from '../lib/fonts'
import type { ChartSettings } from '../lib/chartSettings'
import type { ChartType, ScaleMode } from '../lib/chartTypes'
import { registerChart, type ChartHandle } from '../lib/chartRegistry'
import type { ChartMenuRequest } from '../lib/chartMenu'
import { loadPaneSizes, savePaneSizes } from '../lib/layoutConfig'
import { DrawingOverlay } from '../chart/drawing/DrawingOverlay'
import { TradeOverlay } from '../chart/trade/TradeOverlay'
import { Coords } from '../chart/drawing/coords'
import { distToSegment, type Pt } from '../chart/drawing/geometry'
import {
  createMainSeries,
  emptyTail,
  fillMainSeries,
  putMainBar,
  putTailChange,
  type MainSeries,
  type MainSeriesColors,
  type SeriesTail,
} from '../chart/series'
import type { LiveBar, LiveFeed } from '../chart/liveFeed'
import { makeTickFormatter, makeTimeFormatter, formatCountdown, formatPrice, priceFormatter, barCloseTime } from '../chart/format'
import { BandFillPrimitive } from '../chart/bandFill'
import { ColumnHighlightPrimitive } from '../chart/columnHighlight'
import { VisibleRangeProfilePrimitive } from '../chart/volumeProfile'
import type { ComputedIndicator, LevelLine } from '../chart/compute'
import { applyPlotData, type AppliedLine, type IndicatorSeries } from '../chart/plotData'
import { publishCrosshair, subscribeCrosshair } from '../chart/crosshairSync'
import {
  claimTimeSync,
  isTimeSyncSource,
  logicalToTime,
  publishTimeRange,
  releaseTimeSync,
  subscribeTimeRange,
  timeToLogical,
  type TimeSyncMessage,
} from '../chart/timeSync'
import { tip } from '../lib/tooltip'

/** 오실레이터 패널의 상단 y 좌표 — ChartCell 이 그 자리에 범례 줄을 놓는다. */
export interface PaneInfo {
  instanceId: string
  top: number
}
export interface CompareInfo {
  symbol: string
  changePct: number
  color: string
}


export interface ChartProps {
  symbol: string
  interval: Interval
  candles: Candle[]
  /** 심볼 가격 소수 자릿수(틱 사이즈). 가격 포맷·축·범례에 쓴다. */
  pricePrecision: number
  chartType: ChartType
  scaleMode: ScaleMode
  autoScale: boolean
  onAutoScaleChange: (v: boolean) => void
  /** 가격 눈금 반전(Alt+I). */
  invertScale: boolean
  /** "시간 기준 세로 커서 고정" — 그 시각에 세로선을 고정해 둔다. */
  lockedTime: number | null
  compare: string[]
  indicators: ComputedIndicator[]
  settings: ChartSettings
  alerts: PriceAlert[]
  drawings: Drawing[]
  pins: Pin[]
  cellIndex: number | null
  /** 그리기 오버레이 배선. */
  drawingTool: DrawingTool
  magnet: MagnetMode
  stayInDrawingMode: boolean
  drawingsLocked: boolean
  drawingsHidden: boolean
  overlayEnabled: boolean
  onCreateDrawing: (d: NewDrawing) => string
  onUpdateDrawing: (id: string, patch: Partial<Omit<Drawing, 'id'>>, opts?: { history?: boolean }) => void
  onRemoveDrawing: (id: string) => void
  onToolDone: () => void
  /** 왼쪽 끝에서 과거 더 불러오기. */
  onReachStart?: () => void
  /** 거래소에 더 이상 과거가 없음 — 도달 못 하는 목표 구간을 무한정 좇지 않게 한다. */
  exhausted?: boolean
  /** 지금 봉이 캐시에서 꺼낸 것뿐이다(곧 새로 받은 봉으로 이어진다) — 기간 버튼이 요청한 구간을 그때 다시 맞춘다. */
  stale?: boolean
  /**
   * 실시간 봉 통로 — 틱은 React 상태를 거치지 않고 여기로 바로 와서 끝 봉·현재가 선·배지만 고친다.
   * candles 에 섞여 오는 실시간 봉은 그보다 드물게 바뀐다(범례·지표·그리기용).
   */
  liveFeed?: LiveFeed
  /** 통로로 온 실시간 봉을 그릴지 — 리플레이 중에는 끈다(candles 만 그린다). 기본 켬. */
  live?: boolean
  /** 크로스헤어가 가리키는 봉 시각(없으면 null). */
  onHoverTime?: (time: number | null) => void
  /** 오실레이터 패널 위치 + 가격축 너비. */
  onPanes?: (panes: PaneInfo[], axisWidth: number) => void
  /** 리플레이 시작점 미리보기 세로선. */
  replayPick?: boolean
  onReplayPreview?: (time: number | null) => void
  /** 핀/리플레이 클릭 캡처. */
  captureClicks?: boolean
  onChartClick?: (time: number, price: number) => void
  /** 비교 심볼의 최근 변동률 + 선 색을 범례에 쓰라고 올려 준다. */
  onCompareInfo?: (info: CompareInfo[]) => void
  /** 우클릭 메뉴 요청(차트 영역·그림·가격축·시간축). */
  onContextMenu?: (req: ChartMenuRequest) => void
  /** 사용자에게 짧게 알릴 말(예: 날짜로 이동이 그 날짜까지 닿지 못함). */
  onNotice?: (message: string) => void
  /** 켜면 다른 분할 칸과 십자선을 맞춘다(crosshairSync) — 같은 종목 칸은 가로선 가격까지, 다른 종목 칸은 세로선만. */
  syncCrosshair?: boolean
  /**
   * 켜면 다른 분할 칸과 시간축을 맞춘다(timeSync) — 사용자가 만진 칸의 오른쪽 끝 시각을 다른 칸이 따라가고,
   * 주기가 같은 칸은 확대(보이는 봉 수)까지 같아진다.
   */
  syncTime?: boolean
  /** 밖(객체 트리)에서 고른 그림 — DrawingOverlay 의 selectRequest 로 넘긴다. */
  drawingSelectRequest?: { id: string; nonce: number } | null
  /** 차트에서 지표 선·막대를 두 번 누르면 — 그 지표(설정 단위 id)의 설정 창을 연다. */
  onEditIndicator?: (instanceId: string) => void
  /**
   * 볼륨 프로파일(보이는 구간)의 POC 가격이 바뀌면(스크롤·확대·틱) — 없으면 null. 차트를 그리는 중에 불리므로
   * React 상태를 바꾸지 말고 범례 글자만 직접 고친다.
   */
  onVolumeProfilePoc?: (instanceId: string, price: number | null) => void
  /** 오른쪽 가격 축을 보일지(폰에서 끌 수 있다). 끄면 현재가·카운트다운 배지도 숨긴다 — 값은 범례에 있다. */
  priceAxisVisible?: boolean
  /** 최대화한 지표 칸(지표 부분 id) — 그 칸만 크게 보이고 가격 칸을 포함한 나머지는 띠로 줄어든다. 없으면 null. */
  maximizedPane?: string | null
  /** 접어 둔 지표 칸(지표 부분 id) — 이름 줄만 남는 띠로 줄인다. */
  collapsedPanes?: readonly string[]
}

const asTime = (t: number) => t as UTCTimestamp

/** 기간·날짜 목표를 좇아 과거를 더 불러오는 최대 횟수 — 1분봉 약 2주. 그 너머는 요청만 쌓인다. */
const MAX_BACKFILL_CHUNKS = 40
/** 지표 선을 두 번 누를 때 선 굵기 밖으로 더 봐 주는 거리(px). */
const LINE_HIT_SLOP = 4
/** 「최근 봉으로」가 끝 봉까지 옮겨 가는 시간(ms). */
const SCROLL_LATEST_MS = 280
/** 접거나 다른 칸을 최대화해 줄인 칸의 높이(px) — 이름 줄 하나가 들어간다. */
const PANE_STRIP_PX = 30
const NO_PANES: readonly string[] = []

/**
 * 오른쪽 가격 축 폭(px). 축을 껐다가 막 다시 켠 직후에는 차트가 축을 아직 만들지 않아 width() 가 던진다 —
 * 그때는 0 으로 보고, 다음 그리기·다음 틱에 제 폭을 얻는다.
 */
function rightAxisWidth(chart: IChartApi): number {
  try {
    return chart.priceScale('right').width()
  } catch {
    return 0
  }
}

/** 시각 오름차순 봉 목록에서 time 을 품는 봉(time 이하인 마지막 봉). 첫 봉보다 앞이면 null. */
function barAtOrBefore(candles: Candle[], time: number): Candle | null {
  let lo = 0
  let hi = candles.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (candles[mid].time <= time) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found >= 0 ? candles[found] : null
}

/**
 * 자석 십자선(MagnetOHLC)이 붙는 가격 — 라이브러리 자석과 같은 규칙: 가격 칸에 보이는 시리즈(겹침 눈금인 거래량 등 제외)의
 * 커서 봉 시가·고가·저가·종가(선은 값) 가운데 커서 y 에 가장 가까운 값. 붙을 값이 없으면 null.
 * 크로스헤어 이벤트는 커서 자리만 알려 주므로, 다른 칸에 보낼 가격을 여기서 같은 규칙으로 구한다.
 */
function magnetPrice(param: MouseEventParams, y: number): number | null {
  let best: number | null = null
  let bestDist = Infinity
  for (const [series, data] of param.seriesData) {
    const options = series.options()
    if (!options.visible || series.getPane().paneIndex() !== 0) continue
    const scaleId = options.priceScaleId
    if (scaleId !== undefined && scaleId !== 'right' && scaleId !== 'left') continue
    const values = 'open' in data ? [data.open, data.high, data.low, data.close] : 'value' in data ? [data.value] : []
    for (const value of values) {
      const cy = series.priceToCoordinate(value)
      if (cy === null) continue
      const dist = Math.abs(cy - y)
      if (dist < bestDist) {
        bestDist = dist
        best = value
      }
    }
  }
  return best
}

/** 십자선 가격 라벨 높이의 절반(px) — 12px 글씨 + 위아래 여백. */
const CROSS_LABEL_HALF = 11

/**
 * 십자선 가격 라벨(y)이 현재가 배지와 겹치면 배지를 숨긴다. 배지는 캔버스 위 HTML 이라 그대로 두면 캔버스에 그린 라벨을 가린다
 * (트레이딩뷰도 십자선 라벨이 현재가 라벨 위에 온다). y 가 null 이면 다시 보인다.
 */
function coverCountdown(el: HTMLElement | null, y: number | null): void {
  if (!el) return
  const top = parseFloat(el.style.top)
  const covered =
    y !== null && el.style.display !== 'none' && Number.isFinite(top) && y + CROSS_LABEL_HALF > top && y - CROSS_LABEL_HALF < top + el.offsetHeight
  el.classList.toggle('is-covered', covered)
}

/** 지표 한 개에 그어 둔 기준선과 그 모양(값·색·선 모양)·붙인 시리즈 — 같으면 다시 긋지 않는다. */
interface AppliedLevels {
  signature: string
  series: IndicatorSeries
  lines: IPriceLine[]
}

function levelSignature(levels: LevelLine[]): string {
  return levels.map((l) => `${l.price}:${l.color}:${l.lineStyle ?? ''}`).join('|')
}

/** 시리즈에 붙어, 차트가 그릴 때마다(틱·스크롤·확대·눈금 끌기·크기 변화) 콜백을 부르는 얇은 프리미티브. */
class PaintSyncPrimitive implements ISeriesPrimitive<Time> {
  private readonly onPaint: () => void
  constructor(onPaint: () => void) {
    this.onPaint = onPaint
  }
  updateAllViews(): void {
    this.onPaint()
  }
}

const SCALE_MODE_MAP: Record<ScaleMode, PriceScaleMode> = {
  normal: PriceScaleMode.Normal,
  log: PriceScaleMode.Logarithmic,
  percent: PriceScaleMode.Percentage,
  indexed: PriceScaleMode.IndexedTo100,
}

export const Chart = memo(function Chart({
  symbol,
  interval,
  candles,
  pricePrecision,
  chartType,
  scaleMode,
  autoScale,
  onAutoScaleChange,
  invertScale,
  lockedTime,
  compare,
  indicators,
  settings,
  alerts,
  drawings,
  pins,
  cellIndex,
  drawingTool,
  magnet,
  stayInDrawingMode,
  drawingsLocked,
  drawingsHidden,
  overlayEnabled,
  onCreateDrawing,
  onUpdateDrawing,
  onRemoveDrawing,
  onToolDone,
  onReachStart,
  exhausted,
  stale,
  liveFeed,
  live = true,
  onHoverTime,
  onPanes,
  replayPick,
  onReplayPreview,
  captureClicks,
  onChartClick,
  onCompareInfo,
  onContextMenu,
  onNotice,
  syncCrosshair,
  syncTime,
  drawingSelectRequest,
  onEditIndicator,
  onVolumeProfilePoc,
  priceAxisVisible = true,
  maximizedPane = null,
  collapsedPanes = NO_PANES,
}: ChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const [mainSeries, setMainSeries] = useState<MainSeries | null>(null)

  const palette = useMemo(() => CHART_PALETTES[settings.theme], [settings.theme])
  const colors: MainSeriesColors = useMemo(
    () => ({ up: settings.upColor, down: settings.downColor, palette }),
    [settings.upColor, settings.downColor, palette],
  )

  // ── 자주 바뀌는 콜백은 ref 로 잡아 이펙트 재실행을 막는다. ──
  const cbRef = useRef({ onReachStart, onHoverTime, onPanes, onAutoScaleChange, onReplayPreview, onChartClick, onCompareInfo, onNotice, onEditIndicator, onVolumeProfilePoc })
  cbRef.current = { onReachStart, onHoverTime, onPanes, onAutoScaleChange, onReplayPreview, onChartClick, onCompareInfo, onNotice, onEditIndicator, onVolumeProfilePoc }
  // 지표 두 번 누르기·패널 보고가 참조하지만 매초 바뀌어 이펙트를 재구독시키면 안 되므로 ref 로 잡는다.
  const indicatorsRef = useRef(indicators)
  indicatorsRef.current = indicators

  const candlesRef = useRef<Candle[]>([])
  candlesRef.current = candles
  const exhaustedRef = useRef(exhausted)
  exhaustedRef.current = exhausted
  const staleRef = useRef(stale)
  staleRef.current = stale
  const fittedRef = useRef(false)
  const firstTimeRef = useRef<number | null>(null)
  const prevDataRef = useRef<Candle[]>([])
  const lastSeriesRef = useRef<MainSeries | null>(null)

  // 이 칸이 지금 보는 종목·주기와, 시리즈에 실제로 들어 있는 봉의 종목·주기. 둘이 다르면(종목·주기를 막 바꿈)
  // 차트·시리즈는 그대로 두고 봉만 갈아 끼운다(3).
  const dataKey = candleKey(symbol, interval)
  const propKeyRef = useRef(dataKey)
  propKeyRef.current = dataKey
  const dataKeyRef = useRef(dataKey)
  const dataIntervalRef = useRef(interval)
  // 메인 시리즈 끝 봉의 기록(끝 봉만 고쳐 넣을 때 쓴다)과, 통로로 마지막에 온 실시간 봉.
  const tailRef = useRef<SeriesTail>(emptyTail())
  const liveRef = useRef<LiveBar | null>(null)
  const liveOnRef = useRef(live)
  liveOnRef.current = live
  /** 지금 차트 맨 끝 봉 — 통로로 온 실시간 봉이 목록의 마지막 봉과 같은 봉이거나 그 뒤면 그 봉, 아니면 목록의 마지막 봉. */
  const lastBar = useCallback((): Candle | undefined => {
    const list = candlesRef.current
    const last = list[list.length - 1]
    const bar = liveRef.current
    if (last && bar && liveOnRef.current && bar.key === propKeyRef.current && bar.candle.time >= last.time) return bar.candle
    return last
  }, [])

  const indicatorSeriesRef = useRef(new Map<string, IndicatorSeries>())
  const indicatorLevelsRef = useRef(new Map<string, AppliedLevels>())
  const appliedLinesRef = useRef(new Map<string, AppliedLine>())
  const bandPrimsRef = useRef(new Map<string, BandFillPrimitive>())
  const highlightPrimsRef = useRef(new Map<string, ColumnHighlightPrimitive>())
  const compositionRef = useRef<string>('')
  const compareSeriesRef = useRef(new Map<string, ISeriesApi<'Line'>>())
  const alertLinesRef = useRef(new Map<string, IPriceLine>())
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const watermarkRef = useRef<ITextWatermarkPluginApi<Time> | null>(null)
  const countdownRef = useRef<HTMLDivElement>(null)
  const replayLineRef = useRef<HTMLDivElement>(null)

  const effectiveScale: ScaleMode = compare.length > 0 ? 'percent' : scaleMode

  // ── 1) 차트 인스턴스: 마운트 시 한 번만. 종목·주기를 바꿔도 다시 만들지 않는다(봉만 갈아 끼운다 — 3). ──
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const chart = createChartWithDefaults(container)
    chartRef.current = chart
    const indicatorSeries = indicatorSeriesRef.current
    const indicatorLevels = indicatorLevelsRef.current
    const appliedLines = appliedLinesRef.current
    const compareSeries = compareSeriesRef.current
    const alertLines = alertLinesRef.current
    return () => {
      // 같은 언마운트 안에서 다른 이펙트 정리(시리즈 제거, 그리기 프리미티브 분리)가 이 차트를
      // 아직 건드린다. 먼저 remove() 하면 그 호출들이 폐기된 차트에 다시 그리기를 예약해
      // "Object is disposed" 예외가 난다. 모든 정리가 끝난 뒤에 폐기한다.
      queueMicrotask(() => chart.remove())
      chartRef.current = null
      setMainSeries(null)
      indicatorSeries.clear()
      indicatorLevels.clear()
      appliedLines.clear()
      compareSeries.clear()
      alertLines.clear()
      markersRef.current = null
      watermarkRef.current = null
      fittedRef.current = false
      firstTimeRef.current = null
      prevDataRef.current = []
      lastSeriesRef.current = null
      tailRef.current = emptyTail()
    }
  }, [])

  // ── 2) 메인 시리즈: 차트 종류/색이 바뀌면 통째로 갈아끼운다. ──────────
  const createKey = `${chartType}|${settings.theme}|${settings.upColor}|${settings.downColor}`
  // 어떤 차트 종류·색으로 만든 시리즈인지 기억한다. 종류·색을 바꾼 직후 한 번은 이미 지운 옛 시리즈가 상태에 남아 있는데,
  // 그때 새 종류의 데이터 모양(예: 히스토그램에 OHLC)을 넣으면 lightweight-charts 가 예외를 던진다.
  const seriesMadeForRef = useRef(new WeakMap<MainSeries, string>())
  // 시리즈를 갈아끼우면 시간축 보이는 구간이 데이터 밖으로 밀려 빈 차트가 된다.
  // 옛 시리즈를 지우기 직전 구간을 적어 두고, 새 시리즈에 데이터를 넣은 뒤 되돌린다(TradingView와 같은 동작).
  const swapRangeRef = useRef<LogicalRange | null>(null)
  // 기간 버튼(1일·3개월…)·날짜로 이동이 요청한 시간 구간. 과거 봉이 모자라면 더 불러오며 맞춘다.
  // limit: 과거를 더 불러올 최대 횟수 — 첫 봉이 있을 때 모자란 봉 수로 정한다(그 전엔 null).
  // target: 날짜로 이동한 시각. 거기까지 닿지 못하고 멈추면 알린다(기간 버튼은 null — 알리지 않는다).
  const pendingRangeRef = useRef<{
    from: number
    to: number
    attempts: number
    limit: number | null
    target: number | null
  } | null>(null)
  const applyPendingRange = useCallback(() => {
    const pending = pendingRangeRef.current
    const chart = chartRef.current
    const first = candlesRef.current[0]
    if (!pending || !chart || !first) return
    const from = Math.max(pending.from, first.time)
    // 날짜로 이동한 시각이 아직 안 불러온 과거면 끝이 시작보다 앞설 수 있다 — 그때는 가장 오래된 구간을 보여 준다.
    const to = pending.to > from ? pending.to : (candlesRef.current[Math.min(candlesRef.current.length - 1, 100)]?.time ?? from + 1)
    chart.timeScale().setVisibleRange({ from: from as Time, to: to as Time })
    if (pending.limit === null) {
      // 한 번에 약 OLDER_CHUNK 봉씩 받는다. 스크롤 쪽 요청과 겹쳐 무시되는 몫으로 두 번을 더 준다.
      const missingBars = (first.time - pending.from) / INTERVAL_SECONDS[interval]
      pending.limit = Math.min(MAX_BACKFILL_CHUNKS, Math.ceil(missingBars / OLDER_CHUNK) + 2)
    }
    // 목표에 닿았거나, 시도를 다 썼거나, 거래소에 더 이상 과거가 없으면(도달 불가) 목표를 버린다.
    // 버리지 않으면 이후 setData(차트 종류 변경·갭 재조회)마다 화면이 가장 오래된 봉으로 튄다.
    if (first.time <= pending.from || pending.attempts >= pending.limit || exhaustedRef.current) {
      // 캐시에서 꺼낸 봉만 있는 동안은 목표를 쥐고 있는다 — 끝이 '지금'인 기간(1일·1개월…)은 최근 봉이 아직 없어
      // 구간이 덜 맞는다. 새로 받은 봉이 오면 이 함수가 다시 불려 그 봉으로 맞추고 버린다.
      if (staleRef.current) return
      pendingRangeRef.current = null
      // 가장 오래된 구간을 목표 날짜로 잘못 읽지 않게 알린다.
      if (pending.target !== null && first.time > pending.target) {
        cbRef.current.onNotice?.(
          exhaustedRef.current ? '그 날짜에는 데이터가 없어 가장 오래된 봉을 보여 줍니다' : '해당 날짜까지 불러오지 못했습니다',
        )
      }
      return
    }
    pending.attempts++
    cbRef.current.onReachStart?.()
  }, [interval])
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const series = createMainSeries(chart, chartType, colors)
    // 차트 종류·색을 바꿔 다시 만든 시리즈는 지표 선들 위에 쌓인다. 그대로 두면 캔들이 이평선을 덮고, 가격 축 글자 형식도
    // 맨 아래 시리즈(이제는 지표 선)를 따라 천 단위 쉼표·자릿수가 사라진다 — 처음 그릴 때처럼 맨 아래에 둔다.
    try {
      series.setSeriesOrder(0)
    } catch {
      /* 순서를 못 바꿔도 차트는 그려진다 */
    }
    seriesMadeForRef.current.set(series, createKey)
    // 이 시리즈에 붙던 알림선·핀 마커는 옛 시리즈와 함께 사라졌으니 참조를 비운다.
    alertLinesRef.current.clear()
    markersRef.current = null
    setMainSeries(series)
    return () => {
      try {
        swapRangeRef.current = chart.timeScale().getVisibleLogicalRange()
        chart.removeSeries(series)
      } catch {
        /* 차트가 먼저 사라졌으면 무시 */
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createKey])

  // ── 3) 메인 데이터: 첫 로드·과거 붙임·종목/주기 바꿈은 통째로, 실시간 틱은 끝 봉만. ─
  // 통로로 온 실시간 봉을 시리즈 끝에 얹는 일(3b)과 현재가 선 맞추기(8b)는 렌더마다 새로 잡아 ref 에 둔다 —
  // 통로 구독·그리기 콜백처럼 React 밖에서 불려도 늘 지금 시리즈·색을 본다.
  const applyLiveRef = useRef<() => void>(() => {})
  const syncPriceLineRef = useRef<() => void>(() => {})
  // 다른 칸이 알려 준 시간 구간을 이 칸에 맞추는 일(10c)도 같은 까닭으로 ref 에 둔다 — 봉이 새로 오면 여기서 다시 맞춘다.
  const applyTimeSyncRef = useRef<() => void>(() => {})
  /** 마지막으로 반영한 live 값 — 리플레이를 드나들었는지 가린다. */
  const liveAppliedRef = useRef(live)
  useEffect(() => {
    const series = mainSeries
    const chart = chartRef.current
    if (!series || !chart) return
    if (seriesMadeForRef.current.get(series) !== createKey) return
    const seriesChanged = lastSeriesRef.current !== series
    const liveToggled = liveAppliedRef.current !== live

    const switched = dataKeyRef.current !== dataKey
    if (switched) {
      // 종목·주기가 바뀌었다. 차트와 시리즈는 그대로 두고 봉만 갈아 끼운다 — 확대 정도(봉 간격)는 TradingView 처럼 유지한다.
      const intervalChanged = dataIntervalRef.current !== interval
      dataKeyRef.current = dataKey
      dataIntervalRef.current = interval
      prevDataRef.current = []
      firstTimeRef.current = null
      fittedRef.current = false
      pendingRangeRef.current = null
      // 차트 종류까지 함께 바뀌었으면(레이아웃 불러오기) 옛 종목에서 보던 구간을 새 종목에 되돌리지 않는다.
      swapRangeRef.current = null
      // 옛 종목·주기의 지표 선이 남아 있으면 그 시각들이 시간축에 섞여, 아래에서 맞추는 보이는 구간이 어긋난다.
      // 여기서 비우고, 6) 이 새 봉으로 계산한 값을 통째로 넣는다.
      for (const s of indicatorSeriesRef.current.values()) s.setData([])
      appliedLinesRef.current.clear()
      // 비교 종목은 주기가 바뀌었을 때만 비운다(7 이 새 주기로 다시 받는다). 종목만 바꿨으면 그대로 맞다.
      if (intervalChanged) for (const s of compareSeriesRef.current.values()) s.setData([])
      // 가격대가 다른 종목일 수 있다 — 끌어서 고정해 둔 눈금을 풀어 새 봉·지표가 화면 밖에 남지 않게 한다
      // (가격 칸은 4 가 부모 상태까지 맞춘다).
      for (const pane of chart.panes()) {
        try {
          pane.priceScale('right').applyOptions({ autoScale: true })
        } catch {
          /* 눈금이 아직 없는 칸 */
        }
      }
    }

    if (candles.length === 0) {
      // 새 종목의 봉이 아직 없다(받아 둔 것도 없음) — 옛 종목 봉을 새 이름 아래 남겨 두지 않는다.
      if (switched) {
        series.setData([])
        tailRef.current = emptyTail()
      }
      return
    }
    lastSeriesRef.current = series
    liveAppliedRef.current = live
    const prev = prevDataRef.current

    const full = () => {
      tailRef.current = fillMainSeries(series, chartType, candles, colors)
    }

    // 실시간 틱(마지막 봉 갱신/새 봉)인지 — 이때는 사용자가 보던 구간을 건드리지 않는다.
    let tick = false
    if (seriesChanged) {
      full()
      const saved = swapRangeRef.current
      swapRangeRef.current = null
      // saved 는 옛 시리즈가 들고 있던 목록의 봉 번호다. 되돌리기 전에 과거가 앞에 붙으면(시리즈를 갈아끼우는 순간
      // 구간이 흔들려 '과거 더 불러오기'가 걸린다) 그 번호는 붙은 봉 수만큼 옛 봉을 가리킨다 — 첫 봉 시각으로 맞춘다.
      const savedFirst = prev[0]?.time ?? candles[0].time
      // lightweight-charts 는 시리즈를 갈아끼운 직후 새 시리즈의 봉을 시간축에 반영하지 못해
      // 보이는 구간이 null(빈 차트)로 남는 경우가 있다. 다음 틱이 와야 풀린다.
      // 두 프레임 뒤 같은 데이터를 한 번 더 넣어 시간축을 다시 계산시키고, 이전 구간을 되돌린다.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (chartRef.current !== chart || lastSeriesRef.current !== series) return
          const ts = chart.timeScale()
          // 그 사이 목록이 바뀌었으면 시리즈에는 그 목록이 들어 있다 — 같은 것을 다시 넣는다.
          const shown = prevDataRef.current
          if (!ts.getVisibleLogicalRange() && shown.length > 0) {
            tailRef.current = fillMainSeries(series, chartType, shown, colors)
            applyLiveRef.current()
          }
          if (saved) {
            const shift = Math.max(0, shown.findIndex((c) => c.time === savedFirst))
            ts.setVisibleLogicalRange({ from: saved.from + shift, to: saved.to + shift })
          }
          const now = ts.getVisibleLogicalRange()
          if (!now || now.to < 0 || now.from > shown.length) {
            ts.setVisibleLogicalRange({ from: Math.max(0, shown.length - 150), to: shown.length + 1 })
          }
        }),
      )
    } else if (liveToggled) {
      // 리플레이를 드나들었다 — 통로로 얹어 둔 실시간 봉이 남지 않게 목록대로 다시 넣는다.
      full()
    } else if (putTailChange(series, chartType, candles, prev, colors, tailRef.current)) {
      // 끝 봉만 달라졌다(같은 봉의 새 값, 또는 새 봉 하나) — 그 봉만 넣었다.
      tick = true
    } else {
      // 과거가 앞에 붙었으면 보이는 구간을 밀어 화면이 튀지 않게 한다.
      const prependedCount = candles.findIndex((c) => c.time === firstTimeRef.current)
      const prepended = firstTimeRef.current !== null && prependedCount > 0 ? prependedCount : 0
      const keepRange = prepended ? chart.timeScale().getVisibleLogicalRange() : null
      full()
      if (keepRange) {
        chart.timeScale().setVisibleLogicalRange({
          from: keepRange.from + prepended,
          to: keepRange.to + prepended,
        })
      }
    }

    firstTimeRef.current = candles[0]?.time ?? null
    prevDataRef.current = candles
    // 목록으로 온 마지막 봉은 통로로 먼저 온 값보다 한 박자 늦을 수 있다 — 통로의 봉이 같은 봉이거나 그 뒤면 다시 얹는다.
    applyLiveRef.current()
    if (!fittedRef.current) {
      // TradingView처럼 최근 봉을 오른쪽 여백과 함께 보여 준다(1000봉을 한 화면에 욱여넣지 않는다).
      // 종목·주기를 바꾼 뒤에도 여기로 온다 — 과거로 밀어 보던 중이었어도 미끄러지지 않고 바로 최근 봉으로 간다.
      const ts = chart.timeScale()
      ts.scrollToPosition(ts.options().rightOffset, false)
      fittedRef.current = true
    }
    if (!tick) {
      applyPendingRange()
      // 다른 칸을 따라가는 중이면 새 봉(첫 로드·과거 붙임·종목 바꿈)으로 그 구간을 다시 맞춘다.
      applyTimeSyncRef.current()
    }
  }, [candles, mainSeries, chartType, colors, createKey, applyPendingRange, dataKey, interval, live])

  // ── 3b) 실시간 틱 — 통로(liveFeed)로 온 봉을 React 를 거치지 않고 시리즈 끝에 바로 넣는다. ──
  // 가격이 움직이는 모습(끝 봉·현재가 선·배지)은 여기서 그린다. candles 로 오는 실시간 봉은 범례·지표용으로 드물게 바뀐다.
  applyLiveRef.current = () => {
    const bar = liveRef.current
    const series = mainSeries
    if (!bar || !series || !live || bar.key !== dataKeyRef.current) return
    // 아직 봉을 채우지 않은 시리즈(차트 종류를 막 바꿈)에는 얹지 않는다 — 3) 이 채운 뒤 다시 부른다.
    if (lastSeriesRef.current !== series || seriesMadeForRef.current.get(series) !== createKey) return
    const tail = tailRef.current
    // 목록이 이미 더 새 봉까지 받았으면(다시 받기) 통로의 봉은 지난 것이다.
    if (bar.candle.time < tail.time) return
    if (putMainBar(series, chartType, bar.candle, colors, tail)) syncPriceLineRef.current()
  }
  useEffect(() => {
    if (!liveFeed) return
    return liveFeed.subscribe((bar) => {
      liveRef.current = bar
      applyLiveRef.current()
    })
  }, [liveFeed])

  // 거래소에 과거가 더 없다는 소식은 봉 변화 없이 올 수도 있다(빈 응답) — 좇던 목표를 그때 정리한다.
  useEffect(() => {
    if (exhausted) applyPendingRange()
  }, [exhausted, applyPendingRange])

  // 캐시에서 꺼낸 봉이 새로 받은 봉으로 바뀌면 쥐고 있던 목표 구간을 그 봉으로 맞추고 놓는다. 새 봉이 틱처럼 들어오면
  // (캐시가 방금 것이라 마지막 봉만 바뀜) 위 3) 이 구간을 다시 맞추지 않으므로 여기서 한다.
  useEffect(() => {
    if (!stale) applyPendingRange()
  }, [stale, applyPendingRange])

  // ── 4) 스케일 모드 + 자동 스케일. ────────────────────────────────────
  // 새로 만든 차트·새 메인 시리즈에는 아직 가격 구간이 없다. 이때 수동 스케일(auto 꺼짐)을 그대로
  // 넘기면 캔들이 화면 밖에 남아 빈 차트가 된다(차트를 위아래로 끌면 auto 가 꺼지고, 그 상태가
  // 저장돼 주기·종목·차트 종류를 바꾸거나 새로고침할 때마다 빈 화면이 됐다).
  // TradingView 처럼 새 시리즈는 항상 auto 로 시작하고, 꺼져 있었다면 부모 상태도 켠다.
  // 종목·주기를 바꿔 봉만 갈아 끼운 때도 같다 — 가격대가 달라 수동 눈금이면 새 봉이 화면 밖에 남는다.
  const scaleSeriesRef = useRef<MainSeries | null>(null)
  const scaleKeyRef = useRef(dataKey)
  // 차트에 마지막으로 넣은(또는 부모에 알린) 자동 스케일 값. 차트 쪽 값이 이와 달라졌으면 사용자가
  // 축을 끌었거나(꺼짐) 더블클릭했다(켜짐)는 뜻이다. 부모 prop 과 비교하면 새 prop 이 아직 차트에
  // 들어가기 전 보고가 끼어 사용자의 전환을 되돌릴 수 있어 이 값과 비교한다.
  const appliedAutoRef = useRef<boolean | null>(null)
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !mainSeries) return
    const fresh = scaleSeriesRef.current !== mainSeries || scaleKeyRef.current !== dataKey
    scaleSeriesRef.current = mainSeries
    scaleKeyRef.current = dataKey
    const auto = fresh || autoScale
    chart.priceScale('right').applyOptions({
      mode: SCALE_MODE_MAP[effectiveScale],
      autoScale: auto,
      invertScale,
    })
    appliedAutoRef.current = auto
    if (fresh && !autoScale) cbRef.current.onAutoScaleChange?.(true)
  }, [effectiveScale, autoScale, invertScale, mainSeries, dataKey])

  // ── 4b) 가격 포맷: 천단위 구분 + 심볼 정밀도(축·라벨·카운트다운 공통). ─
  useEffect(() => {
    const series = mainSeries
    if (!series) return
    series.applyOptions({
      priceFormat: {
        type: 'custom',
        formatter: priceFormatter(pricePrecision),
        minMove: Math.pow(10, -pricePrecision),
      },
    } as never)
  }, [mainSeries, pricePrecision])

  // ── 5) 캔버스 설정(그리드/크로스헤어색/워터마크/시간대/마지막가격라벨/글꼴). ─
  // 글꼴(또는 글자 조각)이 새로 오면 값이 바뀐다 — 이펙트가 다시 돌아 차트가 그 글꼴로 다시 그린다.
  const fontVersion = useFontVersion()
  useEffect(() => {
    const chart = chartRef.current
    const series = mainSeries
    if (!chart) return
    const gridV = settings.grid === 'both' || settings.grid === 'vertical'
    const gridH = settings.grid === 'both' || settings.grid === 'horizontal'
    chart.applyOptions({
      layout: {
        textColor: palette.text,
        // 글꼴이 도착하면 목록 문자열이 바뀐다 — 차트가 축 글자 폭을 새로 재고 다시 그린다.
        fontFamily: canvasFont(),
        background: { color: 'transparent' },
        panes: { separatorColor: palette.border, separatorHoverColor: `${palette.accent}66` },
      },
      grid: {
        vertLines: { color: palette.grid, visible: gridV },
        horzLines: { color: palette.grid, visible: gridH },
      },
      rightPriceScale: { borderColor: palette.border, visible: priceAxisVisible },
      timeScale: {
        borderColor: palette.border,
        tickMarkFormatter: makeTickFormatter(settings.timezone),
      },
      localization: { timeFormatter: makeTimeFormatter(settings.timezone, INTERVAL_SECONDS[interval] < 86400) },
    })
    series?.applyOptions({ lastValueVisible: settings.showLastPriceLabel })

    // 워터마크(심볼).
    if (settings.showWatermark) {
      const pane = chart.panes()[0]
      if (pane) {
        if (!watermarkRef.current) {
          watermarkRef.current = createTextWatermark(pane, {
            horzAlign: 'center',
            vertAlign: 'center',
            lines: [{ text: symbol, color: `${palette.textDim}33`, fontSize: 44, fontFamily: canvasFont() }],
          })
        } else {
          watermarkRef.current.applyOptions({
            lines: [{ text: symbol, color: `${palette.textDim}33`, fontSize: 44, fontFamily: canvasFont() }],
          })
        }
      }
    } else if (watermarkRef.current) {
      watermarkRef.current.detach()
      watermarkRef.current = null
    }
  }, [settings.grid, settings.showWatermark, settings.showLastPriceLabel, settings.timezone, palette, symbol, interval, mainSeries, priceAxisVisible, fontVersion])

  // ── 6) 지표 시리즈: 구성이 바뀌면 다시 쌓고, 아니면 데이터만 갱신. ────
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !mainSeries) return
    const store = indicatorSeriesRef.current
    const levels = indicatorLevelsRef.current
    const applied = appliedLinesRef.current

    const oscillators = indicators.filter((c) => !c.overlay && !c.isVolume)
    const composition = indicators
      .map((c) => `${c.instanceId}:${c.overlay ? 'o' : c.isVolume ? 'v' : 'p'}`)
      .join(',')

    // 오실레이터 순서가 바뀌면 패널 번호가 밀리므로 전부 다시 쌓는다.
    if (composition !== compositionRef.current) {
      for (const s of store.values()) chart.removeSeries(s)
      store.clear()
      // 시리즈를 지우면 그 위 price line·프리미티브도 함께 사라지므로 맵만 비운다.
      levels.clear()
      applied.clear()
      bandPrimsRef.current.clear()
      highlightPrimsRef.current.clear()
      compositionRef.current = composition
    }

    const paneOf = (c: ComputedIndicator): number => {
      if (c.overlay || c.isVolume) return 0
      return 1 + oscillators.findIndex((o) => o.instanceId === c.instanceId)
    }

    for (const comp of indicators) {
      const pane = paneOf(comp)
      let firstSeries: IndicatorSeries | null = null
      for (const line of comp.lines) {
        // 범례·알림 전용 값은 그리지 않는다.
        if (line.hidden) continue
        const key = `${comp.instanceId}:${line.key}`
        let series = store.get(key)
        if (!series) {
          if (line.type === 'histogram') {
            series = chart.addSeries(
              HistogramSeries,
              {
                priceLineVisible: false,
                lastValueVisible: false,
                priceScaleId: line.priceScaleId,
                priceFormat:
                  line.priceScaleId === 'volume' || line.legendFormat === 'volume' ? { type: 'volume' } : undefined,
              },
              pane,
            )
            if (line.priceScaleId === 'volume') {
              chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } })
            }
          } else {
            series = chart.addSeries(
              LineSeries,
              {
                color: line.color,
                lineWidth: line.lineWidth ?? 1,
                lineStyle: line.lineStyle ?? LineStyle.Solid,
                priceLineVisible: false,
                lastValueVisible: false,
                pointMarkersVisible: line.pointMarkers ?? false,
                lineVisible: line.lineVisible ?? true,
              },
              pane,
            )
          }
          store.set(key, series)
        }
        const prev = applied.get(key)
        const lineWidth = line.lineWidth ?? 1
        // 색·굵기는 바뀌었을 때만 넣는다(지표는 1초마다 다시 계산돼 이 자리를 지난다).
        if (prev && line.type === 'line' && (prev.color !== line.color || prev.lineWidth !== lineWidth)) {
          series.applyOptions({ color: line.color, lineWidth } as never)
        }
        if (!firstSeries) firstSeries = series

        // 봉별 색이 없는 막대는 선 색으로 칠한다 — 그 색이 바뀌면 점 값이 같아도 통째로 다시 넣는다.
        const recolored = prev !== undefined && line.type === 'histogram' && !line.colors && prev.color !== line.color
        applyPlotData(series, line, recolored ? undefined : prev)
        applied.set(key, { points: line.points, colors: line.colors, color: line.color, lineWidth })
      }

      // 기준선(과매수/과매도 등) — 값·색이 바뀌었거나 붙일 시리즈가 바뀌었을 때만 다시 긋는다.
      const prevLevels = levels.get(comp.instanceId)
      const signature = levelSignature(comp.levels)
      if (prevLevels && (!firstSeries || prevLevels.series !== firstSeries || prevLevels.signature !== signature)) {
        // 붙였던 시리즈가 이미 지워졌으면 선도 함께 사라졌다 — 지우려다 나는 오류는 무시한다.
        try {
          for (const l of prevLevels.lines) prevLevels.series.removePriceLine(l)
        } catch {
          /* 시리즈가 먼저 사라졌다 */
        }
        levels.delete(comp.instanceId)
      }
      if (firstSeries && comp.levels.length > 0 && !levels.has(comp.instanceId)) {
        const target = firstSeries
        levels.set(comp.instanceId, {
          signature,
          series: target,
          lines: comp.levels.map((lv) =>
            target.createPriceLine({
              price: lv.price,
              color: lv.color,
              lineWidth: 1,
              lineStyle: lv.lineStyle ?? LineStyle.Dashed,
              axisLabelVisible: false,
            }),
          ),
        })
      }

      // 밴드 채우기(예: RSI 70/30) — 첫 시리즈에 프리미티브로 붙인다.
      const bands = bandPrimsRef.current
      const existingBand = bands.get(comp.instanceId)
      if (comp.band && firstSeries) {
        if (existingBand) existingBand.setSpec(comp.band)
        else {
          const prim = new BandFillPrimitive(comp.band)
          firstSeries.attachPrimitive(prim)
          bands.set(comp.instanceId, prim)
        }
      } else if (existingBand && firstSeries) {
        firstSeries.detachPrimitive(existingBand)
        bands.delete(comp.instanceId)
      }

      // 봉 단위 배경 강조(예: 거래량 급증) — 첫 시리즈 패널 뒤에 그린다.
      const highlights = highlightPrimsRef.current
      const existingHighlight = highlights.get(comp.instanceId)
      if (comp.highlights && firstSeries) {
        if (existingHighlight) existingHighlight.setColumns(comp.highlights)
        else {
          const prim = new ColumnHighlightPrimitive(comp.highlights)
          firstSeries.attachPrimitive(prim)
          highlights.set(comp.instanceId, prim)
        }
      } else if (existingHighlight && firstSeries) {
        firstSeries.detachPrimitive(existingHighlight)
        highlights.delete(comp.instanceId)
      }
    }

    // 사라진 지표 시리즈 제거.
    const wanted = new Set<string>()
    for (const comp of indicators) {
      for (const line of comp.lines) if (!line.hidden) wanted.add(`${comp.instanceId}:${line.key}`)
    }
    for (const [key, series] of store) {
      if (!wanted.has(key)) {
        chart.removeSeries(series)
        store.delete(key)
        applied.delete(key)
      }
    }
  }, [indicators, mainSeries])

  // ── 6b) 볼륨 프로파일(보이는 구간) — 메인 시리즈에 프리미티브 하나를 붙여 두고 설정·봉만 넘긴다. ──
  // 보이는 구간이 바뀌면 프리미티브가 그릴 때 스스로 다시 계산한다(React 를 거치지 않는다).
  const profilePrimRef = useRef<VisibleRangeProfilePrimitive | null>(null)
  useEffect(() => {
    const series = mainSeries
    if (!series) return
    const prim = new VisibleRangeProfilePrimitive((id, price) => cbRef.current.onVolumeProfilePoc?.(id, price))
    series.attachPrimitive(prim)
    profilePrimRef.current = prim
    return () => {
      profilePrimRef.current = null
      try {
        series.detachPrimitive(prim)
      } catch {
        /* 차트 종류를 바꿔 시리즈가 먼저 사라졌으면 함께 떨어졌다 */
      }
    }
  }, [mainSeries])
  useEffect(() => {
    profilePrimRef.current?.setProfiles(
      indicators.flatMap((c) => (c.volumeProfile ? [{ id: c.instanceId, spec: c.volumeProfile }] : [])),
    )
  }, [indicators, mainSeries])
  useEffect(() => {
    profilePrimRef.current?.setCandles(candles)
  }, [candles, mainSeries])

  // ── 7) 비교 심볼: 메인 패널의 라인 시리즈. 15초마다 새로 받는다. ──────
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !mainSeries) return
    const store = compareSeriesRef.current
    let cancelled = false
    const controllers = new Map<string, AbortController>()

    const wanted = new Set(compare)
    for (const [sym, series] of store) {
      if (!wanted.has(sym)) {
        chart.removeSeries(series)
        store.delete(sym)
      }
    }

    const load = async () => {
      const info: CompareInfo[] = []
      for (let i = 0; i < compare.length; i++) {
        const sym = compare[i]
        const color = INDICATOR_PALETTE[(i + 1) % INDICATOR_PALETTE.length]
        controllers.get(sym)?.abort()
        const controller = new AbortController()
        controllers.set(sym, controller)
        try {
          // 메인 차트 초기 구간(1000봉)과 같은 길이를 받아야 퍼센트 기준점이 겹친다.
          const data = await fetchCandles(sym, interval, 1000, controller.signal)
          if (cancelled) return
          let series = store.get(sym)
          if (!series) {
            series = chart.addSeries(LineSeries, {
              color,
              lineWidth: 2,
              priceLineVisible: false,
              lastValueVisible: true,
            })
            store.set(sym, series)
          }
          series.setData(data.map((c) => ({ time: asTime(c.time), value: c.close })))
          const first = data[0]?.close ?? 0
          const last = data[data.length - 1]?.close ?? 0
          info.push({ symbol: sym, changePct: first > 0 ? ((last - first) / first) * 100 : 0, color })
        } catch {
          /* 실패는 다음 주기에 회복 */
        }
      }
      if (!cancelled) cbRef.current.onCompareInfo?.(info)
    }

    void load()
    const timer = window.setInterval(() => void load(), 15000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      for (const c of controllers.values()) c.abort()
    }
  }, [compare, interval, mainSeries])

  // ── 8) 가격 알림 — 점선 + 제목. alerts 는 심볼로 걸러져 온다. 채널 조건은 두 가격에 선 둘, 이동 % 조건은 선이 없다. ──
  useEffect(() => {
    const series = mainSeries
    if (!series) return
    const store = alertLinesRef.current
    const wanted = new Map<string, { price: number; color: string; title: string }>()
    for (const a of alerts) {
      const kind = a.kind ?? 'cross'
      if (isMoveKind(kind)) continue
      if (isChannelKind(kind)) {
        const { lo, hi } = priceBand(a)
        const title = `알림 ${PRICE_ALERT_KIND_LABELS[kind]}`
        wanted.set(a.id, { price: hi, color: palette.up, title })
        wanted.set(`${a.id}:lo`, { price: lo, color: palette.down, title })
        continue
      }
      const up = a.condition === 'above'
      wanted.set(a.id, { price: a.price, color: up ? palette.up : palette.down, title: `알림 ${up ? '▲' : '▼'}` })
    }
    for (const [id, line] of store) {
      if (!wanted.has(id)) {
        series.removePriceLine(line)
        store.delete(id)
      }
    }
    for (const [id, { price, color, title }] of wanted) {
      const options = { price, color, title, lineWidth: 1 as const, lineStyle: LineStyle.Dashed, axisLabelVisible: true }
      const existing = store.get(id)
      if (existing) existing.applyOptions(options)
      else store.set(id, series.createPriceLine(options))
    }
  }, [alerts, mainSeries, palette])

  // ── 8b) 현재가 선 — TradingView 처럼 마지막 가격에 얇은 점선을 가로로 긋고 틱마다 따라가게 한다. ─
  // 시리즈 기본 가격선 대신 직접 그린다: 하이킨 아시에서도 실제 종가에 맞춰야 하고,
  // 축 라벨은 카운트다운 배지가 따로 그리므로 선만 필요하다.
  const priceLineRef = useRef<IPriceLine | null>(null)
  // 선에 넣어 둔 값 — 같으면 다시 넣지 않는다(틱마다 불린다).
  const priceLineShownRef = useRef({ visible: false, price: NaN, color: '' })
  useEffect(() => {
    const series = mainSeries
    if (!series || !settings.showPriceLine) return
    const line = series.createPriceLine({
      price: 0,
      color: 'transparent',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      lineVisible: false,
      axisLabelVisible: false,
    })
    priceLineRef.current = line
    priceLineShownRef.current = { visible: false, price: NaN, color: '' }
    return () => {
      priceLineRef.current = null
      try {
        series.removePriceLine(line)
      } catch {
        /* 차트 종류를 바꿔 시리즈가 먼저 사라졌으면 선도 함께 사라졌다 */
      }
    }
  }, [mainSeries, settings.showPriceLine])
  syncPriceLineRef.current = () => {
    const line = priceLineRef.current
    if (!line) return
    const shown = priceLineShownRef.current
    const last = lastBar()
    if (!last) {
      // 종목을 바꿔 봉이 아직 없다 — 옛 종목의 현재가 선을 남기지 않는다.
      if (shown.visible) {
        shown.visible = false
        line.applyOptions({ lineVisible: false })
      }
      return
    }
    const color = last.close >= last.open ? settings.upColor : settings.downColor
    if (shown.visible && shown.price === last.close && shown.color === color) return
    shown.visible = true
    shown.price = last.close
    shown.color = color
    line.applyOptions({ price: last.close, color, lineVisible: true })
  }
  useEffect(() => {
    syncPriceLineRef.current()
  }, [candles, mainSeries, settings.showPriceLine, settings.upColor, settings.downColor])

  // ── 9) 핀 마커. ──────────────────────────────────────────────────────
  useEffect(() => {
    const series = mainSeries
    if (!series) return
    if (!markersRef.current) markersRef.current = createSeriesMarkers(series, [])
    markersRef.current.setMarkers(
      [...pins]
        .sort((a, b) => a.time - b.time)
        .map((pin) => ({
          time: pin.time as Time,
          position: pin.side === 'short' ? ('aboveBar' as const) : ('belowBar' as const),
          color: SIDE_COLORS[pin.side],
          shape:
            pin.side === 'short'
              ? ('arrowDown' as const)
              : pin.side === 'long'
                ? ('arrowUp' as const)
                : ('circle' as const),
        })),
    )
  }, [pins, mainSeries])

  // ── 10) 크로스헤어 hover → 시각 보고 + 리플레이 미리보기 세로선 + 칸 사이 크로스헤어 맞추기. ───────
  const syncId = useId()
  const syncRef = useRef(syncCrosshair)
  syncRef.current = syncCrosshair
  const symbolRef = useRef(symbol)
  symbolRef.current = symbol
  // 다른 칸이 이 칸 크로스헤어를 맞춰 둔 상태 / 사용자 커서가 이 칸 위에 있어 발행하는 상태 / 마지막 발행 값(제자리 갱신).
  const syncDrivenRef = useRef(false)
  const syncOwnRef = useRef(false)
  const syncSentRef = useRef<{ time: number | null; price: number | null }>({ time: null, price: null })
  // 다른 칸이 맞춰 준 동안 숨긴 선의 원래 색(숨기지 않았으면 null). 다른 종목이면 가로선, 그 시각이 화면 밖이면 세로선을 숨긴다.
  // 보이기 여부(visible)는 DrawingOverlay 의 화살표 커서가 쓰므로 색·라벨로만 숨긴다.
  const hiddenLinesRef = useRef<{ horzLine: string | null; vertLine: string | null }>({ horzLine: null, vertLine: null })
  const showSyncLine = useCallback((which: 'horzLine' | 'vertLine', show: boolean) => {
    const chart = chartRef.current
    const hidden = hiddenLinesRef.current
    if (!chart || show === (hidden[which] === null)) return
    const line = show ? { color: hidden[which]!, labelVisible: true } : { color: 'transparent', labelVisible: false }
    hidden[which] = show ? null : chart.options().crosshair[which].color
    chart.applyOptions({ crosshair: which === 'horzLine' ? { horzLine: line } : { vertLine: line } })
  }, [])

  // 십자선 색·라벨 바탕을 테마 팔레트에 맞춘다(옅은 회색 점선 + 어두운 라벨). 다른 칸이 맞춰 주느라 숨겨 둔 선은
  // 색을 건드리지 않고, 다시 보일 때 돌아올 색만 바꿔 둔다.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const hidden = hiddenLinesRef.current
    const line = (which: 'horzLine' | 'vertLine') => {
      if (hidden[which] === null) return { color: palette.crosshair, labelBackgroundColor: palette.crosshairLabel }
      hidden[which] = palette.crosshair
      return { labelBackgroundColor: palette.crosshairLabel }
    }
    chart.applyOptions({ crosshair: { horzLine: line('horzLine'), vertLine: line('vertLine') } })
  }, [palette])

  // 자석 십자선(차트 설정). 다른 칸이 맞춰 주는 동안은 일반으로 둔다 — 자석이면 받은 가격을 이 칸 봉에 다시 붙여
  // 같은 종목 칸끼리도 가로선 가격이 달라진다. 커서가 이 칸에 오면 설정대로 되돌린다.
  const crosshairMode = settings.crosshair === 'magnet' ? CrosshairMode.MagnetOHLC : CrosshairMode.Normal
  const crosshairModeRef = useRef(crosshairMode)
  crosshairModeRef.current = crosshairMode
  const appliedModeRef = useRef<CrosshairMode>(CrosshairMode.Normal)
  const applyCrosshairMode = useCallback((driven: boolean) => {
    const chart = chartRef.current
    const want = driven ? CrosshairMode.Normal : crosshairModeRef.current
    if (!chart || appliedModeRef.current === want) return
    appliedModeRef.current = want
    chart.applyOptions({ crosshair: { mode: want } })
  }, [])
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    // 늘 적용한다 — 차트를 새로 만들면(개발 모드의 이중 마운트 등) 새 차트는 일반 모드로 시작한다.
    const want = syncDrivenRef.current ? CrosshairMode.Normal : crosshairMode
    appliedModeRef.current = want
    chart.applyOptions({ crosshair: { mode: want } })
  }, [crosshairMode])

  // 십자선 가격 라벨의 y(가격 칸에 있을 때, 없으면 null). 현재가 배지가 라벨을 가리지 않게 겹치는 동안 배지를 숨긴다(13).
  const crossYRef = useRef<number | null>(null)
  const coverBadge = useCallback((y: number | null) => {
    crossYRef.current = y
    coverCountdown(countdownRef.current, y)
  }, [])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const sent = syncSentRef.current
    const handler = (param: MouseEventParams) => {
      const user = param.sourceEvent !== undefined
      // 다른 칸이 맞춰 준 크로스헤어를 봉 갱신 때 차트가 다시 계산해 올린 것 — 이 칸의 호버가 아니다.
      if (!user && syncDrivenRef.current) return
      if (user) {
        syncDrivenRef.current = false
        showSyncLine('horzLine', true)
        showSyncLine('vertLine', true)
        applyCrosshairMode(false)
      }
      const time = param.time === undefined ? null : Number(param.time)
      cbRef.current.onHoverTime?.(time)
      const el = replayLineRef.current
      if (el) {
        if (replayPick && param.point) {
          el.style.display = 'block'
          el.style.left = `${param.point.x}px`
          cbRef.current.onReplayPreview?.(time)
        } else {
          el.style.display = 'none'
        }
      }
      // 가격 칸에 있을 때 십자선 가로선의 가격 — 자석이면 커서가 붙은 값. 보조 지표 칸의 y 는 가격이 아니다.
      const point = param.point
      const crossPrice =
        point && mainSeries && (param.paneIndex ?? 0) === 0
          ? appliedModeRef.current === CrosshairMode.Normal
            ? mainSeries.coordinateToPrice(point.y)
            : (magnetPrice(param, point.y) ?? mainSeries.coordinateToPrice(point.y))
          : null
      coverBadge(crossPrice === null || !mainSeries ? null : mainSeries.priceToCoordinate(crossPrice))
      // 사용자 커서가 이 칸에 있으면 봉이나 가격이 바뀔 때만 발행한다.
      if (syncRef.current && (user || syncOwnRef.current)) {
        syncOwnRef.current = point !== undefined
        const nextTime = point ? time : null
        if (nextTime !== sent.time || crossPrice !== sent.price) {
          sent.time = nextTime
          sent.price = crossPrice
          publishCrosshair(syncId, nextTime, crossPrice, symbolRef.current)
        }
      }
    }
    chart.subscribeCrosshairMove(handler)
    return () => chart.unsubscribeCrosshairMove(handler)
  }, [replayPick, syncId, mainSeries, showSyncLine, applyCrosshairMode, coverBadge])

  // 10b) 다른 칸이 발행한 십자선을 이 칸에 맞춘다: 세로선은 그 시각을 품는 봉, 가로선은 같은 종목일 때만 그 가격.
  // 차트 API 만 부르고 React 상태는 건드리지 않는다.
  useEffect(() => {
    const chart = chartRef.current
    const series = mainSeries
    if (!chart || !series || !syncCrosshair) return
    const sent = syncSentRef.current
    const clear = () => {
      showSyncLine('horzLine', true)
      showSyncLine('vertLine', true)
      if (!syncDrivenRef.current) return
      syncDrivenRef.current = false
      coverBadge(null)
      applyCrosshairMode(false)
      chart.clearCrosshairPosition()
    }
    const unsubscribe = subscribeCrosshair((sourceId, time, price, sourceSymbol) => {
      if (sourceId === syncId) return
      // 커서가 다른 칸으로 갔다 — 이 칸은 더 발행하지 않는다.
      syncOwnRef.current = false
      sent.time = null
      sent.price = null
      const candles = candlesRef.current
      const found = time === null ? null : barAtOrBefore(candles, time)
      // 다른 종목은 가격이 달라 가로선을 숨긴다(가격 자리는 봉 종가로 채운다).
      const samePrice = price !== null && sourceSymbol === symbolRef.current
      // 그 시각이 이 칸 화면 밖(불러온 봉보다 앞 포함)이면 세로선을 숨긴다 — 두면 시간 라벨이 칸 가장자리에 엉뚱한 시각으로 붙는다.
      const range = found ? chart.timeScale().getVisibleRange() : null
      const inView = found !== null && range !== null && found.time >= Number(range.from) && found.time <= Number(range.to)
      // 같은 종목이면 시각이 화면 밖이어도 가로선은 보인다 — 봉이 없으면 첫 봉 자리에 두고 세로선을 숨긴다.
      const bar = found ?? (samePrice ? candles[0] : undefined)
      if (!bar || (!inView && !samePrice)) {
        clear()
        return
      }
      try {
        applyCrosshairMode(true)
        chart.setCrosshairPosition(samePrice ? price : bar.close, bar.time as Time, series)
        showSyncLine('horzLine', samePrice)
        showSyncLine('vertLine', inView)
        coverBadge(samePrice ? series.priceToCoordinate(price) : null)
        syncDrivenRef.current = true
      } catch {
        // 보이는 봉이 하나도 없으면(빈 구간으로 밀어 둔 경우) 가격 좌표를 못 구한다 — 맞추지 않는다.
        clear()
      }
    })
    return () => {
      unsubscribe()
      clear()
      // 이 칸이 발행해 둔 커서가 있으면 다른 칸에서도 지운다.
      syncOwnRef.current = false
      if (sent.time !== null || sent.price !== null) {
        sent.time = null
        sent.price = null
        publishCrosshair(syncId, null, null, symbolRef.current)
      }
    }
  }, [syncCrosshair, mainSeries, syncId, showSyncLine, applyCrosshairMode, coverBadge])

  // ── 10c) 칸 사이 시간축 맞추기(timeSync). 차트 API 만 부르고 React 상태는 건드리지 않는다. ──────────
  // 보내는 칸은 사용자가 마지막으로 만진 칸 하나다. 받은 칸은 구간을 옮기기만 하고 다시 보내지 않는다.
  const syncTimeRef = useRef(syncTime)
  syncTimeRef.current = syncTime
  const intervalRef = useRef(interval)
  intervalRef.current = interval
  /** 차트 끝 봉의 번호 — 통로로 온 새 봉이 목록보다 한 봉 앞서 있으면 그 봉까지 센다. */
  const lastIndex = useCallback((): number => {
    const list = candlesRef.current
    const last = list[list.length - 1]
    const bar = lastBar()
    return list.length - 1 + (last && bar && bar.time > last.time ? 1 : 0)
  }, [lastBar])
  const publishTimeSync = useCallback(() => {
    const chart = chartRef.current
    const list = candlesRef.current
    if (!chart || !syncTimeRef.current || !isTimeSyncSource(syncId) || list.length === 0) return
    const range = chart.timeScale().getVisibleLogicalRange()
    if (!range) return
    const intervalSec = INTERVAL_SECONDS[intervalRef.current]
    const edge = range.to - lastIndex()
    publishTimeRange({
      sourceId: syncId,
      intervalSec,
      rightTime: logicalToTime(list, intervalSec, range.to),
      edgeBars: edge >= 0 ? edge : null,
      bars: range.to - range.from,
    })
  }, [syncId, lastIndex])
  /** 다른 칸이 마지막으로 알려 준 구간(따라가는 중이 아니면 null). */
  const syncTargetRef = useRef<TimeSyncMessage | null>(null)
  /** 이 칸을 보내는 칸으로 삼는다 — 사용자가 이 칸을 만졌거나(누르기·휠) 이 칸에 명령(단축키·기간 버튼)을 내렸다. */
  const claimTimeSyncHere = useCallback(() => {
    if (cellIndex === null || isTimeSyncSource(syncId)) return
    claimTimeSync(syncId)
    // 따라가던 구간은 버리고, 다른 칸들이 이 칸의 지금 구간을 따르게 한다.
    syncTargetRef.current = null
    publishTimeSync()
  }, [cellIndex, syncId, publishTimeSync])
  applyTimeSyncRef.current = () => {
    const chart = chartRef.current
    const target = syncTargetRef.current
    const list = candlesRef.current
    if (!chart || !target || !syncTime || isTimeSyncSource(syncId) || list.length === 0) return
    const ts = chart.timeScale()
    // 가려진 칸(다른 칸 크게 보기)은 폭이 0 이다 — 그때 구간을 넣으면 봉 간격이 망가진다. 다시 보일 때 맞춘다.
    if (ts.width() <= 0) return
    const own = ts.getVisibleLogicalRange()
    if (!own) return
    const intervalSec = INTERVAL_SECONDS[interval]
    // 주기가 같으면 확대까지, 다르면 이 칸의 확대는 그대로 두고 오른쪽 끝만 맞춘다.
    const bars = intervalSec === target.intervalSec ? target.bars : own.to - own.from
    const to = target.edgeBars !== null ? lastIndex() + target.edgeBars : timeToLogical(list, intervalSec, target.rightTime)
    // 불러올 수 없을 만큼 먼 과거는 좇지 않는다(1분봉 칸이 일봉 칸의 몇 달 전을 따라갈 수는 없다).
    if (!Number.isFinite(to) || to < -MAX_BACKFILL_CHUNKS * OLDER_CHUNK) return
    if (Math.abs(own.to - to) < 0.01 && Math.abs(own.to - own.from - bars) < 0.01) return
    // 과거가 모자라면 구간이 첫 봉에 걸려 12) 가 더 불러오고, 새 봉이 오면 3) 이 이 함수를 다시 부른다.
    ts.setVisibleLogicalRange({ from: to - bars, to })
  }
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    container.addEventListener('pointerdown', claimTimeSyncHere)
    container.addEventListener('wheel', claimTimeSyncHere, { passive: true })
    return () => {
      container.removeEventListener('pointerdown', claimTimeSyncHere)
      container.removeEventListener('wheel', claimTimeSyncHere)
    }
  }, [claimTimeSyncHere])
  useEffect(() => () => releaseTimeSync(syncId), [syncId])
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !syncTime) return
    const ts = chart.timeScale()
    const onSize = () => applyTimeSyncRef.current()
    ts.subscribeVisibleLogicalRangeChange(publishTimeSync)
    ts.subscribeSizeChange(onSize)
    const unsubscribe = subscribeTimeRange((message) => {
      if (message.sourceId === syncId) return
      syncTargetRef.current = message
      // 이 칸이 좇던 기간 버튼·날짜 목표는 버린다 — 두 목표가 번갈아 구간을 옮기지 않게, 이제는 보내는 칸을 따른다.
      pendingRangeRef.current = null
      applyTimeSyncRef.current()
    })
    // 맞추기를 막 켰다 — 이 칸이 보내는 칸이면 지금 구간을 알린다(다른 칸들이 구독을 마친 뒤에).
    const hello = window.setTimeout(publishTimeSync, 0)
    return () => {
      window.clearTimeout(hello)
      unsubscribe()
      ts.unsubscribeVisibleLogicalRangeChange(publishTimeSync)
      ts.unsubscribeSizeChange(onSize)
      syncTargetRef.current = null
    }
  }, [syncTime, syncId, publishTimeSync])

  // ── 11) 핀/리플레이 클릭 캡처(시각 + 가격). ──────────────────────────
  useEffect(() => {
    const chart = chartRef.current
    const series = mainSeries
    if (!chart || !series || !captureClicks) return
    const handler = (param: MouseEventParams) => {
      if (param.time === undefined || !param.point) return
      const price = series.coordinateToPrice(param.point.y)
      if (price === null) return
      cbRef.current.onChartClick?.(Number(param.time), price)
    }
    chart.subscribeClick(handler)
    return () => chart.unsubscribeClick(handler)
  }, [captureClicks, mainSeries])

  // ── 11b) 지표 선·막대를 두 번 누르면 그 지표 설정 창을 연다(TradingView 처럼). ──
  // 그림 위를 누르면 그리기 오버레이가 pointerdown 을 막아 여기까지 오지 않는다. 그리는 중·지우개·핀/리플레이
  // 시작점 고르기처럼 누르는 동작이 따로 있을 때는 끈다.
  const pointerTool = isPointerTool(drawingTool)
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !mainSeries || !pointerTool || captureClicks || replayPick) return

    // 누른 칸에서 가장 가까운 지표 선(선 굵기/2 + 여유 안). 차트의 기본 판정은 캔들 몸통(거리 0)을 겹친
    // 선보다 앞세우므로, 캔들 위를 지나는 이평선도 잡히게 선은 직접 잰다.
    const nearestLine = (param: MouseEventParams): ISeriesApi<'Line'> | null => {
      const { point, logical, paneIndex } = param
      if (!point || logical === undefined) return null
      const ts = chart.timeScale()
      const center = Math.round(logical)
      let best: { series: ISeriesApi<'Line'>; dist: number } | null = null
      for (const series of indicatorSeriesRef.current.values()) {
        if (series.seriesType() !== 'Line') continue
        const line = series as ISeriesApi<'Line'>
        if (paneIndex !== undefined && line.getPane().paneIndex() !== paneIndex) continue
        const reach = line.options().lineWidth / 2 + LINE_HIT_SLOP
        let prev: Pt | null = null
        for (let i = center - 2; i <= center + 2; i++) {
          const d = line.dataByIndex(i)
          const x = d && 'value' in d ? ts.logicalToCoordinate(i as Logical) : null
          const y = d && 'value' in d ? line.priceToCoordinate(d.value) : null
          if (x === null || y === null) {
            prev = null
            continue
          }
          const pt = { x, y }
          if (prev) {
            const dist = distToSegment(point, prev, pt)
            if (dist <= reach && (!best || dist < best.dist)) best = { series: line, dist }
          }
          prev = pt
        }
      }
      return best?.series ?? null
    }

    const handler = (param: MouseEventParams) => {
      // 선이 먼저, 없으면 차트가 짚은 시리즈(거래량 막대 등).
      const target = nearestLine(param) ?? param.hoveredInfo?.series
      if (target) {
        for (const [key, series] of indicatorSeriesRef.current) {
          if (series !== target) continue
          // 키는 `${지표(또는 부분) id}:${선 key}` — 세트 지표의 부분이면 원래 지표 id 로 연다.
          const partId = key.slice(0, key.lastIndexOf(':'))
          const comp = indicatorsRef.current.find((c) => c.instanceId === partId)
          cbRef.current.onEditIndicator?.(comp?.parentId ?? partId)
          return
        }
      }
      // 지표 시리즈가 아니면(캔들·빈 곳) 가격 칸의 볼륨 프로파일 막대를 본다.
      const { point, paneIndex } = param
      if (!point || (paneIndex ?? 0) !== 0) return
      const profileId = profilePrimRef.current?.profileAt(point.x, point.y)
      if (profileId) cbRef.current.onEditIndicator?.(profileId)
    }
    chart.subscribeDblClick(handler)
    return () => chart.unsubscribeDblClick(handler)
  }, [mainSeries, pointerTool, captureClicks, replayPick])

  // ── 12) 왼쪽 끝 → 과거 더 불러오기. ──────────────────────────────────
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const timeScale = chart.timeScale()
    const onRange = (range: { from: number; to: number } | null) => {
      if (range && range.from < 20) cbRef.current.onReachStart?.()
    }
    timeScale.subscribeVisibleLogicalRangeChange(onRange)
    return () => timeScale.unsubscribeVisibleLogicalRangeChange(onRange)
  }, [])

  // ── 13) 현재가 + 마감 카운트다운 배지. ───────────────────────────────
  // 자리·가격·색은 차트가 그릴 때마다(프리미티브 — 틱·스크롤·확대·눈금 끌기) 맞추고, 남은 시간은 1초마다 고친다.
  // 1초 타이머로만 옮기면 가격이 움직이거나 눈금을 끄는 동안 배지가 한 박자 늦게 따라온다.
  useEffect(() => {
    const el = countdownRef.current
    const chart = chartRef.current
    const series = mainSeries
    if (!el || !chart || !series) return
    if (!priceAxisVisible || (!settings.showLastPriceLabel && !settings.showCountdown)) {
      el.style.display = 'none'
      return
    }
    const priceRow = settings.showLastPriceLabel ? document.createElement('div') : null
    const countdownRow = settings.showCountdown ? document.createElement('div') : null
    if (countdownRow) countdownRow.className = 'cd'
    el.replaceChildren(...[priceRow, countdownRow].filter((row) => row !== null))

    // 화면에 넣어 둔 값 — 같으면 DOM 을 건드리지 않는다(그릴 때마다 불린다).
    const shown = { visible: false, top: NaN, width: -1, color: '', price: NaN, countdown: '' }
    const place = () => {
      const last = lastBar()
      const y = last ? series.priceToCoordinate(last.close) : null
      if (!last || y === null) {
        if (shown.visible) {
          shown.visible = false
          el.style.display = 'none'
        }
        return
      }
      if (!shown.visible) {
        shown.visible = true
        el.style.display = 'block'
      }
      const top = Math.round(y) - 10
      if (top !== shown.top) {
        shown.top = top
        el.style.top = `${top}px`
      }
      const width = rightAxisWidth(chart)
      if (width !== shown.width) {
        shown.width = width
        el.style.width = `${width}px`
      }
      const color = last.close >= last.open ? settings.upColor : settings.downColor
      if (color !== shown.color) {
        shown.color = color
        el.style.background = color
      }
      if (priceRow && last.close !== shown.price) {
        shown.price = last.close
        priceRow.textContent = series.priceFormatter().format(last.close)
      }
      // 십자선 가격 라벨이 배지 자리에 있으면 계속 숨겨 둔다(가격이 움직여 배지가 라벨로 올 때도).
      coverCountdown(el, crossYRef.current)
    }
    const tick = () => {
      place()
      const last = lastBar()
      if (!countdownRow || !last) return
      // 마감 시각은 barCloseTime 이 준다(월봉은 UTC 다음 달 1일). 마감이 지났는데 새 봉이
      // 아직 안 온 짧은 구간엔 다음 주기까지 감아 표시한다.
      const span = INTERVAL_SECONDS[interval]
      let remain = barCloseTime(last.time, interval) - Math.floor(Date.now() / 1000)
      if (remain < 0) remain = ((remain % span) + span) % span
      const text = formatCountdown(remain)
      if (text !== shown.countdown) {
        shown.countdown = text
        countdownRow.textContent = text
      }
    }

    const sync = new PaintSyncPrimitive(place)
    series.attachPrimitive(sync)
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => {
      window.clearInterval(timer)
      try {
        series.detachPrimitive(sync)
      } catch {
        /* 차트 종류를 바꿔 시리즈가 먼저 사라졌으면 함께 떨어졌다 */
      }
    }
  }, [interval, mainSeries, settings.showCountdown, settings.showLastPriceLabel, settings.upColor, settings.downColor, priceAxisVisible, lastBar])

  // ── 14) 오실레이터 패널 위치 + 자동스케일 상태 보고, 패널 크기 저장. ──
  // oscKey 는 오실레이터 패널 구성(종류·개수)의 정체성이다. 이 값이 바뀔 때만 패널이 새로 쌓이므로
  // 저장된 크기 복원도 이때만 한다. indicators(매초 재계산)에 매달면 복원 타이머가 초당 한 번씩
  // 되살아나 사용자가 끌어 놓은 패널 크기를 30ms 뒤 원래대로 되돌린다 — 그래서 여기서 제외한다.
  const oscKey = indicators.filter((c) => !c.overlay && !c.isVolume).map((c) => c.kind).join('+') || 'main'

  // 지표 구성(어느 지표가 어느 칸에 그려지는가). 이 값이 바뀌면 6) 이 지표 시리즈를 모두 다시 쌓아 지표 칸이 새로 생긴다.
  const paneComposition = indicators.map((c) => `${c.instanceId}:${c.overlay ? 'o' : c.isVolume ? 'v' : 'p'}`).join(',')

  // 14a) 패널 구성이 바뀔 때만 저장된 크기를 되돌린다. panes 는 타이머 안에서 지연 조회한다.
  // 가격 칸 지표만 더해도 지표 칸은 새로 생겨 기본 높이로 돌아가므로, 종류가 그대로여도 구성이 바뀌면 되돌린다.
  useEffect(() => {
    if (!chartRef.current) return
    const restore = window.setTimeout(() => {
      const c = chartRef.current
      if (!c) return
      const panes = c.panes()
      const saved = loadPaneSizes(oscKey)
      if (saved && saved.length === panes.length) panes.forEach((p, i) => p.setStretchFactor(saved[i]))
    }, 30)
    return () => window.clearTimeout(restore)
  }, [oscKey, paneComposition])

  // 14c) 지표 칸 접기·최대화 — 저장해 둔 높이 비율은 그대로 두고, 접은 칸(또는 최대화한 칸을 뺀 나머지)만 띠로 줄여 덮어쓴다.
  // 풀면 저장된 비율(없으면 기본: 가격 칸 2, 지표 칸 1)로 돌아간다. 구성이 바뀌어 칸이 새로 생기면 다시 덮어쓴다.
  const paneOverrideRef = useRef(false)
  const reportPanesRef = useRef<() => void>(() => {})
  const collapsedKey = collapsedPanes.join(',')
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const timer = window.setTimeout(() => {
      if (chartRef.current !== chart) return
      const panes = chart.panes()
      const oscillators = indicatorsRef.current.filter((x) => !x.overlay && !x.isVolume)
      // 칸 번호 → 지표 부분 id(가격 칸은 null).
      const ids = panes.map((_, i) => (i === 0 ? null : (oscillators[i - 1]?.instanceId ?? null)))
      const maximized = maximizedPane !== null && ids.includes(maximizedPane) ? maximizedPane : null
      const squeezed = ids.map((id) => (maximized !== null ? id !== maximized : id !== null && collapsedPanes.includes(id)))
      const overriding = panes.length > 1 && squeezed.some(Boolean)
      if (!overriding && !paneOverrideRef.current) return
      paneOverrideRef.current = overriding
      const saved = loadPaneSizes(oscKey)
      const base = saved && saved.length === panes.length ? saved : panes.map((_, i) => (i === 0 ? 2 : 1))
      if (overriding) {
        const total = panes.reduce((sum, p) => sum + p.getHeight(), 0) || 600
        const strip = Math.min(PANE_STRIP_PX, total / (panes.length * 2))
        const free = total - strip * squeezed.filter(Boolean).length
        const freeBase = base.reduce((sum, f, i) => (squeezed[i] ? sum : sum + f), 0) || 1
        panes.forEach((p, i) => p.setStretchFactor(squeezed[i] ? strip : (free * base[i]) / freeBase))
      } else {
        panes.forEach((p, i) => p.setStretchFactor(base[i]))
      }
      // 칸 높이는 다음 그리기에서 바뀐다 — 그 뒤에 범례 자리를 바로 다시 잰다(0.5초 타이머를 기다리지 않는다).
      requestAnimationFrame(() => requestAnimationFrame(() => reportPanesRef.current()))
    }, 40)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maximizedPane, collapsedKey, oscKey, paneComposition])

  // 14b) 패널 위치·축 너비 보고 + 자동스케일 상태 + 리사이즈 종료 시 크기 저장.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return

    // PERF-1: 직전 보고와 같으면 다시 올리지 않는다(부모의 setPanes 리렌더가 초당 두 번 도는 것을 막는다).
    let prev: { list: PaneInfo[]; axisWidth: number } | null = null
    const same = (out: PaneInfo[], axisWidth: number): boolean => {
      if (!prev || prev.axisWidth !== axisWidth || prev.list.length !== out.length) return false
      for (let i = 0; i < out.length; i++) {
        if (prev.list[i].instanceId !== out[i].instanceId || prev.list[i].top !== out[i].top) return false
      }
      return true
    }

    const report = () => {
      const c = chartRef.current
      if (!c) return
      const panes = c.panes()
      const axisWidth = rightAxisWidth(c)
      const oscillators = indicatorsRef.current.filter((x) => !x.overlay && !x.isVolume)
      const SEPARATOR = 1
      let top = panes[0]?.getHeight() ?? 0
      top += SEPARATOR
      const out: PaneInfo[] = []
      for (let i = 1; i < panes.length; i++) {
        const osc = oscillators[i - 1]
        if (osc) out.push({ instanceId: osc.instanceId, top })
        top += panes[i].getHeight() + SEPARATOR
      }
      if (!same(out, axisWidth)) {
        prev = { list: out, axisWidth }
        cbRef.current.onPanes?.(out, axisWidth)
      }

      // 사용자가 가격축을 끌어 자동스케일이 꺼졌거나, 축을 더블클릭해 다시 켜졌으면 부모에 알린다.
      const auto = c.priceScale('right').options().autoScale
      if (appliedAutoRef.current !== null && auto !== appliedAutoRef.current) {
        appliedAutoRef.current = auto
        cbRef.current.onAutoScaleChange?.(auto)
      }
    }
    reportPanesRef.current = report
    const first = window.setTimeout(report, 80)
    const timer = window.setInterval(report, 500)

    // 리사이즈 종료 저장: 차트 안에서 시작(pointerdown)한 드래그가 끝나면(문서의 pointerup) 저장한다.
    // 컨테이너 밖에서 손을 떼도 잡히도록 pointerup 은 문서에 건다. 미니창(PiP)에서는 그 창의 문서다.
    const container = containerRef.current
    const doc = container?.ownerDocument ?? document
    let downInside = false
    const onDown = () => {
      downInside = true
    }
    const onUp = () => {
      if (!downInside) return
      downInside = false
      const c = chartRef.current
      // 접거나 최대화해 덮어쓴 동안의 비율은 저장하지 않는다 — 풀었을 때 돌아갈 비율을 지우게 된다.
      if (!c || paneOverrideRef.current) return
      const sizes = c.panes().map((p) => p.getStretchFactor())
      if (sizes.length > 1) savePaneSizes(oscKey, sizes)
    }
    container?.addEventListener('pointerdown', onDown)
    doc.addEventListener('pointerup', onUp)

    return () => {
      reportPanesRef.current = () => {}
      window.clearTimeout(first)
      window.clearInterval(timer)
      container?.removeEventListener('pointerdown', onDown)
      doc.removeEventListener('pointerup', onUp)
    }
  }, [oscKey])

  // ── 14d) 최근 봉으로 — 지금 확대 정도 그대로 맨 끝 봉(오른쪽 여백 포함)까지 미끄러지듯 옮긴다. ──
  // 라이브러리의 scrollToRealTime() 은 움직임의 마지막 프레임을 넣지 않아 끝 봉 몇 개 앞에서 멈춘다 — 직접 옮겨 끝까지 간다.
  const scrollAnimRef = useRef(0)
  const stopScrollAnim = useCallback(() => {
    cancelAnimationFrame(scrollAnimRef.current)
    scrollAnimRef.current = 0
  }, [])
  const scrollToLatest = useCallback(() => {
    const chart = chartRef.current
    if (!chart) return
    claimTimeSyncHere()
    const ts = chart.timeScale()
    const target = ts.options().rightOffset
    const start = ts.scrollPosition()
    stopScrollAnim()
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced || Math.abs(target - start) < 0.5) {
      ts.scrollToPosition(target, false)
      return
    }
    const startedAt = performance.now()
    const step = (now: number) => {
      scrollAnimRef.current = 0
      if (chartRef.current !== chart) return
      const progress = Math.min(1, (now - startedAt) / SCROLL_LATEST_MS)
      // 처음에 빠르고 끝에서 느려진다. 마지막 프레임은 정확히 목표 자리다.
      const eased = 1 - Math.pow(1 - progress, 3)
      ts.scrollToPosition(progress >= 1 ? target : start + (target - start) * eased, false)
      if (progress < 1) scrollAnimRef.current = requestAnimationFrame(step)
    }
    scrollAnimRef.current = requestAnimationFrame(step)
  }, [stopScrollAnim, claimTimeSyncHere])
  // 옮기는 도중에 사용자가 차트를 잡거나 휠을 굴리면 그만둔다 — 손과 다투지 않게.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    container.addEventListener('pointerdown', stopScrollAnim)
    container.addEventListener('wheel', stopScrollAnim, { passive: true })
    return () => {
      container.removeEventListener('pointerdown', stopScrollAnim)
      container.removeEventListener('wheel', stopScrollAnim)
      stopScrollAnim()
    }
  }, [stopScrollAnim])

  // ── 15) chartRegistry 등록. ──────────────────────────────────────────
  useEffect(() => {
    if (cellIndex === null) return
    const handle: ChartHandle = {
      takeSnapshot: () => {
        const chart = chartRef.current
        const shot = chart ? chart.takeScreenshot() : document.createElement('canvas')
        const header = 34
        const out = document.createElement('canvas')
        out.width = shot.width
        out.height = shot.height + header
        const ctx = out.getContext('2d')
        if (ctx) {
          ctx.fillStyle = palette.background
          ctx.fillRect(0, 0, out.width, header)
          ctx.fillStyle = palette.text
          ctx.font = `600 14px ${canvasFont()}`
          ctx.textBaseline = 'middle'
          const last = lastBar()
          const ohlc = last
            ? `  O ${formatPrice(last.open)}  H ${formatPrice(last.high)}  L ${formatPrice(last.low)}  C ${formatPrice(last.close)}`
            : ''
          ctx.fillText(`${symbol} · ${interval}${ohlc}`, 10, header / 2)
          ctx.drawImage(shot, 0, header)
        }
        return out
      },
      setVisibleRange: (from, to) => {
        claimTimeSyncHere()
        pendingRangeRef.current = { from, to, attempts: 0, limit: null, target: null }
        applyPendingRange()
      },
      resetView: () => {
        claimTimeSyncHere()
        chartRef.current?.priceScale('right').applyOptions({ autoScale: true })
        appliedAutoRef.current = true
        cbRef.current.onAutoScaleChange?.(true)
        const n = candlesRef.current.length
        if (n > 0) chartRef.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 150), to: n + 1 })
      },
      scrollToRealtime: scrollToLatest,
      resetTimeScale: () => {
        claimTimeSyncHere()
        const n = candlesRef.current.length
        if (n > 0) chartRef.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 150), to: n + 1 })
      },
      scrollBars: (direction, far) => {
        const ts = chartRef.current?.timeScale()
        const range = ts?.getVisibleLogicalRange()
        if (!ts || !range) return
        claimTimeSyncHere()
        const step = far ? Math.max(1, Math.round((range.to - range.from) / 4)) : 1
        ts.setVisibleLogicalRange({ from: range.from + direction * step, to: range.to + direction * step })
      },
      zoom: (direction) => {
        const ts = chartRef.current?.timeScale()
        const range = ts?.getVisibleLogicalRange()
        if (!ts || !range) return
        claimTimeSyncHere()
        const width = range.to - range.from
        const next = Math.max(5, direction > 0 ? width * 0.8 : width / 0.8)
        ts.setVisibleLogicalRange({ from: range.to - next, to: range.to })
      },
      goToTime: (time) => {
        claimTimeSyncHere()
        const range = chartRef.current?.timeScale().getVisibleLogicalRange()
        const bars = range ? Math.max(20, range.to - range.from) : 150
        const half = (bars / 2) * INTERVAL_SECONDS[interval]
        pendingRangeRef.current = { from: time - half, to: time + half, attempts: 0, limit: null, target: time }
        applyPendingRange()
      },
    }
    registerChart(cellIndex, handle)
    return () => registerChart(cellIndex, null)
  }, [cellIndex, symbol, interval, palette, applyPendingRange, lastBar, scrollToLatest, claimTimeSyncHere])

  // ── 16) 시간 기준 세로 커서 고정 — 스크롤·확대·크기 변화에 맞춰 세로선과 시각 라벨을 옮긴다. ─
  const lockLineRef = useRef<HTMLDivElement>(null)
  const lockLabelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const chart = chartRef.current
    const series = mainSeries
    const line = lockLineRef.current
    const label = lockLabelRef.current
    if (!chart || !series || !line || !label) return
    const hide = () => {
      line.style.display = 'none'
      label.style.display = 'none'
    }
    if (lockedTime === null) {
      hide()
      return
    }
    const format = makeTimeFormatter(settings.timezone, INTERVAL_SECONDS[interval] < 86400)
    const ts = chart.timeScale()
    const place = () => {
      const x = new Coords(chart, series, candlesRef.current, interval).timeToX(lockedTime)
      if (x === null || x < 0 || x > ts.width()) return hide()
      const bottom = chart.chartElement().clientHeight - ts.height()
      line.style.display = 'block'
      line.style.left = `${Math.round(x)}px`
      line.style.height = `${bottom}px`
      label.style.display = 'block'
      label.style.left = `${Math.round(x)}px`
      label.style.top = `${bottom}px`
      label.textContent = format(lockedTime as Time)
    }
    place()
    ts.subscribeVisibleLogicalRangeChange(place)
    ts.subscribeSizeChange(place)
    return () => {
      ts.unsubscribeVisibleLogicalRangeChange(place)
      ts.unsubscribeSizeChange(place)
    }
  }, [lockedTime, mainSeries, interval, settings.timezone, candles.length])

  // ── 17) 과거로 밀어 두면 TradingView 처럼 "최근 봉으로" 버튼(») 을 띄운다. ──────
  const [realtimeBtn, setRealtimeBtn] = useState<{ right: number; bottom: number } | null>(null)
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const ts = chart.timeScale()
    const check = () => {
      const away = ts.scrollPosition() < -3
      setRealtimeBtn((prev) => {
        if (!away) return null
        if (prev) return prev
        return { right: rightAxisWidth(chart) + 10, bottom: ts.height() + 10 }
      })
    }
    ts.subscribeVisibleLogicalRangeChange(check)
    return () => ts.unsubscribeVisibleLogicalRangeChange(check)
  }, [])

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      {chartRef.current && mainSeries && (
        <DrawingOverlay
          // 종목·주기가 바뀌면 오버레이는 새로 만든다 — 그리던 선·선택이 다른 종목으로 넘어가지 않게.
          key={`drawing|${dataKey}`}
          chart={chartRef.current}
          series={mainSeries}
          candles={candles}
          interval={interval}
          symbol={symbol}
          drawings={drawings}
          tool={drawingTool}
          magnet={magnet}
          stayInDrawingMode={stayInDrawingMode}
          locked={drawingsLocked}
          hidden={drawingsHidden}
          enabled={overlayEnabled}
          palette={palette}
          onCreate={onCreateDrawing}
          onUpdate={onUpdateDrawing}
          onRemove={onRemoveDrawing}
          onToolDone={onToolDone}
          onContextMenu={onContextMenu}
          selectRequest={drawingSelectRequest}
        />
      )}
      {chartRef.current && mainSeries && (
        <TradeOverlay key={`trade|${dataKey}`} chart={chartRef.current} series={mainSeries} symbol={symbol} interactive={overlayEnabled} />
      )}
      <div ref={replayLineRef} className="replay-preview-line" style={{ display: 'none' }} />
      <div ref={lockLineRef} className="cursor-lock-line" style={{ display: 'none' }} />
      <div ref={lockLabelRef} className="cursor-lock-label" style={{ display: 'none' }} />
      <div ref={countdownRef} className="candle-countdown" style={{ display: 'none' }} />
      {realtimeBtn && (
        <button
          type="button"
          className="scroll-realtime-btn"
          style={realtimeBtn}
          {...tip('최근 봉으로', '과거로 옮겨 본 차트를 가장 최근 봉으로 되돌립니다.', undefined, 'left')}
          aria-label="최근 봉으로"
          onClick={scrollToLatest}
        >
          <svg viewBox="0 0 16 16" width={14} height={14} aria-hidden="true">
            <path d="M3 3l5 5-5 5M8 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}
    </div>
  )
})

/** 차트 기본 옵션 — 오버레이가 크로스헤어/스크롤을 소유하므로 여기선 켜두기만 한다. */
function createChartWithDefaults(container: HTMLElement): IChartApi {
  return createChart(container, {
    layout: {
      background: { color: 'transparent' },
      textColor: '#dbdbdb',
      fontFamily: canvasFont(),
      // 차트 위 TradingView 로고는 끈다. Lightweight Charts 라이선스(Apache-2.0 + NOTICE)가 요구하는
      // tradingview.com 링크는 메뉴 맨 아래 표기(데스크톱 ≡ 서랍·폰 메뉴 탭)로 대신한다.
      attributionLogo: false,
    },
    // 좁은 폰 화면에서도 기간 버튼(1개월=30분봉 1440개 등)이 전 구간을 담을 수 있게 봉 간격 하한을 낮춘다.
    timeScale: { timeVisible: true, secondsVisible: false, minBarSpacing: 0.1 },
    crosshair: { mode: CrosshairMode.Normal },
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
    // 끌다가 놓으면 미끄러지듯 조금 더 흐른다(트레이딩뷰와 같다) — 마우스·손가락 모두.
    kineticScroll: { mouse: true, touch: true },
    autoSize: true,
  })
}
