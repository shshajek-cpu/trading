/**
 * 지표 인스턴스 → 그릴 수 있는 플롯 데이터로 변환한다.
 *
 * Chart 는 이 결과를 lightweight-charts 시리즈로 그리고, ChartCell 은 같은 결과에서
 * 범례 값을 뽑는다 — 지표 계산은 한 번만 한다(요건: 캔들 수가 바뀔 때만 재계산).
 */
import type { LineStyle } from 'lightweight-charts'
import type { Candle } from '../lib/market/types'
import { withAlpha, type ChartPalette } from '../lib/theme'
import {
  volumeTiers,
  adx,
  aroon,
  atr,
  awesome,
  bollinger,
  bollingerPercentB,
  bollingerWidth,
  cci,
  cmf,
  dema,
  donchian,
  ema,
  envelope,
  hma,
  ichimoku,
  keltner,
  macd,
  mfi,
  momentum,
  obv,
  psar,
  roc,
  rsi,
  sma,
  smma,
  stochRsi,
  stochastic,
  supertrend,
  tema,
  trix,
  vwap,
  volumeRatios,
  vwma,
  williamsR,
  wma,
  type ChannelResult,
  type LinePoint,
} from '../lib/indicators'
import {
  INDICATOR_DEFS,
  VOLUME_SURGE_DEFAULTS,
  indicatorTitle,
  multiMaSlots,
  setParts,
  type IndicatorInstance,
  type IndicatorKind,
} from '../lib/indicatorConfig'

/**
 * 기준선 모양(lightweight-charts LineStyle 의 Dotted·Dashed 값). 값만 둬 차트 라이브러리를 실행 코드로 끌어오지 않는다 —
 * 푸시 워커도 compute 를 번들한다.
 */
const DOTTED: LineStyle = 1
const DASHED: LineStyle = 2

/*
 * 차트 프리미티브(bandFill·volumeProfile)가 그리는 설정. compute 가 만들고 프리미티브가 받는다 —
 * 그리기 코드(캔버스)를 끌어오지 않게 여기 둔다(푸시 워커도 compute 를 쓴다).
 */

export interface BandSpec {
  top: number
  bottom: number
  color: string
  /**
   * 선이 top 위·bottom 아래로 나간 부분을 강조한다. `max`·`min` 은 그라데이션이 가장 진해지는 값(RSI 100·0).
   * `points` 는 이 프리미티브가 붙은 시리즈의 값과 같아야 한다.
   */
  outside?: { points: LinePoint<number>[]; above: string; below: string; max: number; min: number }
}

export interface VolumeProfileStyle {
  upColor: string
  downColor: string
  pocColor: string
  showPoc: boolean
  showValueArea: boolean
  valueAreaAlpha: number
  outsideAlpha: number
}

/** 보이는 구간 볼륨 프로파일(VPVR) 한 개의 설정 — 지표 인스턴스에서 compute 가 만든다. */
export interface VisibleProfileSpec {
  rows: number
  valueAreaPct: number
  /** 가장 긴 막대 길이(가격 칸 폭의 %). */
  widthPct: number
  placement: 'left' | 'right'
  style: VolumeProfileStyle
}

export type LegendFormat = 'price' | 'fixed2' | 'volume' | 'ratio'

export interface PlotLine {
  key: string
  type: 'line' | 'histogram'
  points: LinePoint<number>[]
  color: string
  /** 봉별 색 — 막대(히스토그램·거래량)는 막대마다, 선은 그 점까지의 토막마다(슈퍼트렌드의 추세 색). */
  colors?: string[]
  lineWidth?: 1 | 2 | 3 | 4
  lineStyle?: LineStyle
  /** 별도 price scale(거래량 전용). */
  priceScaleId?: string
  pointMarkers?: boolean
  lineVisible?: boolean
  /** 이 값이 있으면 범례에 그 라벨로 표시한다. */
  legendLabel?: string
  legendFormat?: LegendFormat
  /** 차트에 그리지 않고 범례·알림에만 쓰는 값(예: 거래량 급증 강도). */
  hidden?: boolean
  /** 알림 창에서 고르는 이름. 없으면 PLOT_NAMES 로 정한다. */
  name?: string
  /**
   * 봉 위치에서 앞뒤로 밀려 그려지는 선(일목 선행·후행 스팬). 마지막 점이 지금 봉 시각이 아니어도
   * 지금 봉으로 계산한 최신 값이다 — 알림은 그 값으로 판정한다.
   */
  displaced?: boolean
  /** 여러 칸에 걸친 지표(세트)에서 이 선이 속한 부분(`ComputedIndicator.parts` 의 key). */
  part?: string
  /** 값이 above 보다 크거나 below 보다 작으면 범례 값을 그 강조색으로 쓴다(RSI 과매수·과매도). */
  legendZones?: { above: number; below: number; aboveColor: string; belowColor: string }
}

export interface LevelLine {
  price: number
  color: string
  lineStyle?: LineStyle
}

export interface ComputedIndicator {
  instanceId: string
  kind: IndicatorKind
  overlay: boolean
  isVolume: boolean
  title: string
  lines: PlotLine[]
  levels: LevelLine[]
  /** 두 값 사이를 옅게 채우는 밴드(예: RSI 70/30)와 그 밖으로 나간 구간 강조. */
  band?: BandSpec
  /** 패널 배경을 봉 단위로 옅게 칠하는 구간(예: 거래량 급증 봉). */
  highlights?: { time: number; color: string }[]
  /**
   * 한 지표가 여러 칸에 나뉘어 그려질 때(세트: 이평선은 가격 칸, 거래량 급증·RSI 는 각자 칸) 부분 목록.
   * 선은 `lines` 에 모두 있고 `part` 로 나뉜다. 그릴 때는 `displayParts` 로 부분마다 따로 편다.
   */
  parts?: IndicatorPart[]
  /** `displayParts` 로 편 부분이면 원래 지표의 instanceId. */
  parentId?: string
  /**
   * 보이는 구간 볼륨 프로파일(VPVR). 봉마다의 값이 아니라 화면에 보이는 구간에 따라 달라지므로 선이 없고,
   * 차트가 프리미티브로 그리며 범례의 POC 도 차트가 알린다.
   */
  volumeProfile?: VisibleProfileSpec
}

export interface IndicatorPart {
  key: string
  overlay: boolean
  title: string
  levels: LevelLine[]
  band?: ComputedIndicator['band']
  highlights?: ComputedIndicator['highlights']
}

/**
 * 차트·범례용으로 부분마다 하나씩 편다. 부분이 없는 보통 지표는 그대로 한 개.
 * 부분의 instanceId 는 `${원래 id}/${부분 key}` — 칸·시리즈 식별자로 쓴다.
 */
export function displayParts(c: ComputedIndicator): ComputedIndicator[] {
  if (!c.parts) return [c]
  return c.parts.map((p) => ({
    instanceId: `${c.instanceId}/${p.key}`,
    parentId: c.instanceId,
    kind: c.kind,
    overlay: p.overlay,
    isVolume: false,
    title: p.title,
    lines: c.lines.filter((l) => l.part === p.key),
    levels: p.levels,
    band: p.band,
    highlights: p.highlights,
  }))
}

/**
 * 밴드 밖에 있는 봉의 패널 배경(RSI 과매수·과매도). 칸이 작아 선~기준선 채우기가 몇 px 뿐이어도 그 봉이 한눈에 보이게,
 * 기준선에서 멀어질수록(0·100 쪽) 진하게 칠한다.
 */
function beyondColumns(
  points: LinePoint<number>[],
  upper: number,
  lower: number,
  aboveColor: string,
  belowColor: string,
): { time: number; color: string }[] {
  const out: { time: number; color: string }[] = []
  for (const pt of points) {
    if (pt.value > upper) {
      const depth = Math.min(1, (pt.value - upper) / Math.max(1, 100 - upper))
      out.push({ time: pt.time, color: withAlpha(aboveColor, 0.22 + 0.38 * depth) })
    } else if (pt.value < lower) {
      const depth = Math.min(1, (lower - pt.value) / Math.max(1, lower))
      out.push({ time: pt.time, color: withAlpha(belowColor, 0.22 + 0.38 * depth) })
    }
  }
  return out
}

/** 볼륨 봉별 색: 급증 단계는 지표 색(스타일 탭, 기본 형광), 평소엔 방향색을 흐리게. */
function volumeColors(candles: Candle[], instance: IndicatorInstance, palette: ChartPalette): string[] {
  const surgeOn = (instance.params.surge ?? 1) !== 0
  const window = instance.params.window ?? VOLUME_SURGE_DEFAULTS.window
  const tiers = surgeOn
    ? volumeTiers(candles.map((c) => c.volume), window, {
        low: instance.params.low ?? VOLUME_SURGE_DEFAULTS.low,
        mid: instance.params.mid ?? VOLUME_SURGE_DEFAULTS.mid,
        high: instance.params.high ?? VOLUME_SURGE_DEFAULTS.high,
      })
    : null
  // 색을 바꾸기 전에 만든 거래량 지표는 colors 가 비어 있다 — 기본색으로 채운다.
  const defaults = INDICATOR_DEFS.volume.colors
  const tierColors = [0, 1, 2].map((k) => instance.colors[k] ?? defaults[k])
  const dim = tiers ? '45' : '80'
  return candles.map((c, i) => {
    const tier = tiers ? tiers[i] : 0
    if (tier > 0) return tierColors[tier - 1]
    return c.close >= c.open ? `${palette.up}${dim}` : `${palette.down}${dim}`
  })
}

/** 설정값을 lightweight-charts 선 굵기(1~4)로. */
function lineWidthOf(v: number | undefined): 1 | 2 | 3 | 4 {
  const w = Math.round(v ?? 1)
  return w <= 1 ? 1 : w >= 4 ? 4 : (w as 2 | 3)
}

export function computeIndicator(
  instance: IndicatorInstance,
  candles: Candle[],
  palette: ChartPalette,
): ComputedIndicator {
  const def = INDICATOR_DEFS[instance.kind]
  const p = instance.params
  const c = instance.colors
  const title = indicatorTitle(instance)
  const base: ComputedIndicator = {
    instanceId: instance.id,
    kind: instance.kind,
    overlay: def.overlay,
    isVolume: instance.kind === 'volume',
    title,
    lines: [],
    levels: [],
  }
  const dim = palette.textDim
  const lvl = (price: number): LevelLine => ({ price, color: dim, lineStyle: DASHED })
  const zero: LevelLine = { price: 0, color: dim, lineStyle: DOTTED }
  /** 중심선 + 위·아래 선(볼린저·엔벨로프·켈트너·돈치안). 색은 [중심선, 위·아래]. */
  const channel = (b: ChannelResult<number>): PlotLine[] => [
    { key: 'basis', type: 'line', points: b.basis, color: c[0], legendLabel: '', legendFormat: 'price' },
    { key: 'upper', type: 'line', points: b.upper, color: c[1], legendFormat: 'price' },
    { key: 'lower', type: 'line', points: b.lower, color: c[1], legendFormat: 'price' },
  ]

  switch (instance.kind) {
    case 'volume':
      base.lines = [
        {
          key: 'vol',
          type: 'histogram',
          points: candles.map((k) => ({ time: k.time, value: k.volume })),
          color: palette.up,
          colors: volumeColors(candles, instance, palette),
          priceScaleId: 'volume',
          legendLabel: 'Vol',
          legendFormat: 'volume',
        },
      ]
      break
    case 'volumeSpike': {
      // 직전 count 봉 평균의 몇 배인지로 단계를 매긴다: Lv3 레드 > Lv2 옐로우 > Lv1 메로나, 나머지는 양봉·음봉 색.
      // Lv2·Lv3 을 0 으로 두면 그 단계는 쓰지 않는다.
      const ratios = volumeRatios(candles, p.count)
      const ratioAt = new Map(ratios.map((pt) => [pt.time, pt.value]))
      const reached = (r: number, level: number) => level > 0 && r >= level
      const colors = candles.map((k) => {
        const r = ratioAt.get(k.time) ?? 0
        if (reached(r, p.lv3)) return c[2]
        if (reached(r, p.lv2)) return c[1]
        if (reached(r, p.lv1)) return c[0]
        return k.close >= k.open ? c[3] : c[4]
      })
      base.lines = [
        {
          key: 'vol',
          type: 'histogram',
          points: candles.map((k) => ({ time: k.time, value: k.volume })),
          color: c[3],
          colors,
          legendLabel: 'Vol',
          legendFormat: 'volume',
        },
        { key: 'ratio', type: 'line', points: ratios, color: c[0], hidden: true, legendLabel: '배율', legendFormat: 'ratio' },
      ]
      if (p.background !== 0) {
        base.highlights = candles.flatMap((k) => {
          const r = ratioAt.get(k.time)
          if (r === undefined || r < p.backgroundAt) return []
          return [{ time: k.time, color: k.close >= k.open ? `${palette.up}33` : `${palette.down}33` }]
        })
      }
      break
    }
    case 'vpvr':
      base.volumeProfile = {
        rows: Math.round(p.rows),
        valueAreaPct: p.valueArea,
        widthPct: p.width,
        placement: p.placement === 1 ? 'left' : 'right',
        style: {
          upColor: c[0],
          downColor: c[1],
          pocColor: c[2],
          showPoc: p.showPoc !== 0,
          showValueArea: p.showValueArea !== 0,
          // 막대는 캔들 뒤에 깔린다. 가치 영역은 또렷하게, 그 밖은 옅게.
          valueAreaAlpha: 0.55,
          outsideAlpha: 0.22,
        },
      }
      break
    case 'maSet': {
      // 부분마다 원래 지표로 계산해 선에 부분 key 를 달아 모은다. 꺼 둔 부분은 칸도 만들지 않는다.
      base.parts = []
      for (const part of setParts(instance)) {
        if (!part.on) continue
        const sub = computeIndicator(part.instance, candles, palette)
        base.lines.push(...sub.lines.map((l) => ({ ...l, part: part.key })))
        base.parts.push({
          key: part.key,
          overlay: sub.overlay || sub.isVolume,
          title: sub.title,
          levels: sub.levels,
          band: sub.band,
          highlights: sub.highlights,
        })
      }
      break
    }
    case 'multiMa': {
      // 켜 둔 선마다 하나씩. 선 번호가 곧 색·굵기 자리다(꺼 둔 선이 있어도 색이 밀리지 않게).
      const fn = p.ema ? ema : sma
      base.lines = multiMaSlots(instance).map(({ slot, length }) => ({
        key: `ma${slot}`,
        type: 'line' as const,
        points: fn(candles, length),
        color: c[slot - 1],
        lineWidth: lineWidthOf(p[`width${slot}`]),
        legendLabel: '',
        legendFormat: 'price' as const,
        name: `${p.ema ? 'EMA' : 'MA'} ${length}`,
      }))
      break
    }
    case 'sma':
    case 'ema':
    case 'wma':
    case 'vwma':
    case 'smma':
    case 'hma':
    case 'dema':
    case 'tema': {
      const fn = { sma, ema, wma, vwma, smma, hma, dema, tema }[instance.kind]
      base.lines = [
        { key: 'ma', type: 'line', points: fn(candles, p.length), color: c[0], lineWidth: 2, legendLabel: '', legendFormat: 'price' },
      ]
      break
    }
    case 'bb':
      base.lines = channel(bollinger(candles, p.length, p.mult))
      break
    case 'envelope':
      base.lines = channel(envelope(candles, p.length, p.percent, p.exponential !== 0))
      break
    case 'keltner':
      base.lines = channel(keltner(candles, p.length, p.mult, p.atrLength, p.exponential !== 0))
      break
    case 'donchian':
      base.lines = channel(donchian(candles, p.length))
      break
    case 'supertrend': {
      // 선 하나를 추세에 따라 토막마다 다른 색으로 그린다(상승 = 가격 아래 초록, 하락 = 가격 위 빨강).
      const st = supertrend(candles, p.atrLength, p.factor)
      base.lines = [
        {
          key: 'st',
          type: 'line',
          points: st.line,
          color: c[0],
          colors: st.trend.map((t) => (t === 1 ? c[0] : c[1])),
          lineWidth: 2,
          legendLabel: '',
          legendFormat: 'price',
        },
      ]
      break
    }
    case 'bbPercent':
      base.lines = [{ key: 'pctB', type: 'line', points: bollingerPercentB(candles, p.length, p.mult), color: c[0], legendLabel: '' }]
      base.levels = [lvl(1), lvl(0), { price: 0.5, color: dim, lineStyle: DOTTED }]
      base.band = { top: 1, bottom: 0, color: `${c[0]}1a` }
      break
    case 'bbWidth':
      base.lines = [{ key: 'width', type: 'line', points: bollingerWidth(candles, p.length, p.mult), color: c[0], legendLabel: '' }]
      break
    case 'vwap':
      base.lines = [{ key: 'vwap', type: 'line', points: vwap(candles), color: c[0], legendLabel: '', legendFormat: 'price' }]
      break
    case 'ichimoku': {
      const ich = ichimoku(candles, p.conversion, p.base, p.spanB, p.displacement)
      base.lines = [
        { key: 'tenkan', type: 'line', points: ich.tenkan, color: c[0], legendLabel: '전환', legendFormat: 'price' },
        { key: 'kijun', type: 'line', points: ich.kijun, color: c[1], legendLabel: '기준', legendFormat: 'price' },
        { key: 'spanA', type: 'line', points: ich.spanA, color: c[2], legendFormat: 'price', displaced: true },
        { key: 'spanB', type: 'line', points: ich.spanB, color: c[3], legendFormat: 'price', displaced: true },
        { key: 'chikou', type: 'line', points: ich.chikou, color: c[4], legendFormat: 'price', displaced: true },
      ]
      break
    }
    case 'psar':
      base.lines = [
        {
          key: 'sar',
          type: 'line',
          points: psar(candles, p.start, p.increment, p.max),
          color: c[0],
          pointMarkers: true,
          lineVisible: false,
          legendLabel: '',
          legendFormat: 'price',
        },
      ]
      break
    case 'rsi': {
      const points = rsi(candles, p.length)
      // 강조를 켜면 밴드 밖 값은 범례에서도 강조색(과매수 초록·과매도 빨강)으로 보인다.
      const legendZones = p.fill ? { above: p.upper, below: p.lower, aboveColor: c[1], belowColor: c[2] } : undefined
      base.lines = [{ key: 'rsi', type: 'line', points, color: c[0], legendLabel: '', legendZones }]
      base.levels = [lvl(p.upper), lvl(p.lower), { price: 50, color: dim, lineStyle: DOTTED }]
      // 70/30 밴드 사이를 RSI 색 10%로 채우고(트레이딩뷰 기본), 밴드 밖으로 나간 구간은 선~기준선 사이 채우기와 선 색으로 강조한다.
      base.band = {
        top: p.upper,
        bottom: p.lower,
        color: `${c[0]}1a`,
        outside: p.fill ? { points, above: c[1], below: c[2], max: 100, min: 0 } : undefined,
      }
      // 예전 인스턴스에는 bg 가 없다 — 기본값(켬)으로 본다.
      if ((p.bg ?? 1) !== 0) base.highlights = beyondColumns(points, p.upper, p.lower, c[1], c[2])
      break
    }
    case 'macd': {
      const m = macd(candles, p.fast, p.slow, p.signal)
      base.lines = [
        {
          key: 'hist',
          type: 'histogram',
          points: m.histogram,
          color: palette.up,
          colors: m.histogram.map((h) => (h.value >= 0 ? `${palette.up}b0` : `${palette.down}b0`)),
        },
        { key: 'macd', type: 'line', points: m.macd, color: c[0], legendLabel: 'MACD' },
        { key: 'signal', type: 'line', points: m.signal, color: c[1], legendLabel: 'S' },
      ]
      base.levels = [{ price: 0, color: dim, lineStyle: DOTTED }]
      break
    }
    case 'stoch': {
      const s = stochastic(candles, p.k, p.smooth, p.d)
      base.lines = [
        { key: 'k', type: 'line', points: s.k, color: c[0], legendLabel: '%K' },
        { key: 'd', type: 'line', points: s.d, color: c[1], legendLabel: '%D' },
      ]
      base.levels = [lvl(80), lvl(20)]
      break
    }
    case 'stochRsi': {
      const s = stochRsi(candles, p.rsiLength, p.stochLength, p.k, p.d)
      base.lines = [
        { key: 'k', type: 'line', points: s.k, color: c[0], legendLabel: '%K' },
        { key: 'd', type: 'line', points: s.d, color: c[1], legendLabel: '%D' },
      ]
      base.levels = [lvl(80), lvl(20)]
      break
    }
    case 'atr':
      base.lines = [{ key: 'atr', type: 'line', points: atr(candles, p.length), color: c[0], legendLabel: '' }]
      break
    case 'cci':
      base.lines = [{ key: 'cci', type: 'line', points: cci(candles, p.length), color: c[0], legendLabel: '' }]
      base.levels = [lvl(100), lvl(-100)]
      break
    case 'obv':
      base.lines = [
        { key: 'obv', type: 'line', points: obv(candles), color: c[0], legendLabel: '', legendFormat: 'volume' },
      ]
      break
    case 'williamsR':
      base.lines = [{ key: 'wr', type: 'line', points: williamsR(candles, p.length), color: c[0], legendLabel: '' }]
      base.levels = [lvl(-20), lvl(-80)]
      break
    case 'mfi':
      base.lines = [{ key: 'mfi', type: 'line', points: mfi(candles, p.length), color: c[0], legendLabel: '' }]
      base.levels = [lvl(80), lvl(20)]
      break
    case 'adx': {
      const a = adx(candles, p.length)
      base.lines = [
        { key: 'adx', type: 'line', points: a.adx, color: c[0], lineWidth: 2, legendLabel: 'ADX' },
        { key: 'plus', type: 'line', points: a.plusDI, color: c[1], legendLabel: '+DI' },
        { key: 'minus', type: 'line', points: a.minusDI, color: c[2], legendLabel: '-DI' },
      ]
      base.levels = [lvl(25)]
      break
    }
    case 'momentum':
      // 값이 가격 단위라 범례는 종목 자릿수로 보인다.
      base.lines = [{ key: 'mom', type: 'line', points: momentum(candles, p.length), color: c[0], legendLabel: '', legendFormat: 'price' }]
      base.levels = [zero]
      break
    case 'roc':
      base.lines = [{ key: 'roc', type: 'line', points: roc(candles, p.length), color: c[0], legendLabel: '' }]
      base.levels = [zero]
      break
    case 'ao': {
      // 직전 막대보다 커지면 초록, 줄어들면 빨강(값의 부호가 아니라 방향).
      const points = awesome(candles)
      base.lines = [
        {
          key: 'ao',
          type: 'histogram',
          points,
          color: c[0],
          colors: points.map((pt, i) => (i === 0 || pt.value >= points[i - 1].value ? c[0] : c[1])),
          legendLabel: '',
          legendFormat: 'price',
        },
      ]
      base.levels = [zero]
      break
    }
    case 'aroon': {
      const a = aroon(candles, p.length)
      base.lines = [
        { key: 'aroonUp', type: 'line', points: a.up, color: c[0], legendLabel: 'Up' },
        { key: 'aroonDown', type: 'line', points: a.down, color: c[1], legendLabel: 'Down' },
      ]
      base.levels = [lvl(70), lvl(30)]
      break
    }
    case 'cmf':
      base.lines = [{ key: 'cmf', type: 'line', points: cmf(candles, p.length), color: c[0], legendLabel: '' }]
      base.levels = [zero]
      break
    case 'trix':
      base.lines = [{ key: 'trix', type: 'line', points: trix(candles, p.length), color: c[0], legendLabel: '' }]
      base.levels = [zero]
      break
  }
  return base
}

function formatVolume(value: number): string {
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`
  if (value >= 1e3) return `${(value / 1e3).toFixed(2)}K`
  return value.toFixed(2)
}

/** 시각 오름차순 점 목록에서 그 시각의 점이 있는 자리(없으면 -1). 십자선을 옮길 때마다 선마다 불린다. */
function indexAtTime(points: LinePoint<number>[], time: number): number {
  let lo = 0
  let hi = points.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const t = points[mid].time
    if (t === time) return mid
    if (t < time) lo = mid + 1
    else hi = mid - 1
  }
  return -1
}

export interface LegendEntry {
  label?: string
  text: string
  color: string
}

/**
 * 범례에 넣을 값들. atTime 이 있으면 그 봉, 없으면 마지막 값.
 * formatPrice 는 심볼별 정밀도를 아는 호출측이 준다.
 */
export function indicatorLegend(
  computed: ComputedIndicator,
  atTime: number | null,
  formatPrice: (v: number) => string,
): LegendEntry[] {
  const out: LegendEntry[] = []
  for (const line of computed.lines) {
    if (line.legendLabel === undefined) continue
    let at = atTime === null ? -1 : indexAtTime(line.points, atTime)
    if (at < 0) at = line.points.length - 1
    const point = line.points[at]
    if (!point) continue
    const fmt = line.legendFormat ?? 'fixed2'
    const text =
      fmt === 'volume'
        ? formatVolume(point.value)
        : fmt === 'price'
          ? formatPrice(point.value)
          : fmt === 'ratio'
            ? `${point.value.toFixed(1)}x`
            : point.value.toFixed(2)
    const z = line.legendZones
    // 토막마다 색이 다른 선(슈퍼트렌드)은 그 봉의 색으로 보인다.
    const own = line.type === 'line' && line.colors ? line.colors[at] : line.color
    const color = z && point.value > z.above ? z.aboveColor : z && point.value < z.below ? z.belowColor : own
    out.push({ label: line.legendLabel || undefined, text, color })
  }
  return out
}

/** 알림 창에 보여 줄 선 이름(선 key → 한국어). */
const PLOT_NAMES: Record<string, string> = {
  vol: '거래량',
  ratio: '급증 배율 (x)',
  ma: '값',
  basis: '기준선',
  upper: '상단',
  lower: '하단',
  vwap: 'VWAP',
  tenkan: '전환선',
  kijun: '기준선',
  spanA: '선행 스팬 A',
  spanB: '선행 스팬 B',
  chikou: '후행 스팬',
  sar: 'SAR',
  rsi: 'RSI',
  hist: '히스토그램',
  macd: 'MACD',
  signal: '시그널',
  k: '%K',
  d: '%D',
  atr: 'ATR',
  cci: 'CCI',
  obv: 'OBV',
  wr: '%R',
  mfi: 'MFI',
  adx: 'ADX',
  plus: '+DI',
  minus: '-DI',
  st: '슈퍼트렌드',
  pctB: '%B',
  width: '밴드 폭 (%)',
  mom: '모멘텀',
  roc: 'ROC',
  ao: 'AO',
  aroonUp: 'Aroon Up',
  aroonDown: 'Aroon Down',
  cmf: 'CMF',
  trix: 'TRIX',
}

export function plotName(line: PlotLine): string {
  return line.name ?? PLOT_NAMES[line.key] ?? line.key
}
