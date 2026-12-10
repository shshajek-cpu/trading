/**
 * 메인 시리즈(가격)에 넣는 데이터 — 봉을 차트 종류별 모양으로 바꾸고, 시리즈를 통째로 채우거나 끝 봉 하나만 고쳐 넣는다.
 * 시리즈를 만드는 쪽은 ./series. 여기는 차트 라이브러리를 타입으로만 쓴다(가짜 시리즈로 시험할 수 있다).
 */
import type { UTCTimestamp } from 'lightweight-charts'
import type { Candle } from '../lib/market/types'
import type { ChartPalette } from '../lib/theme'
import type { ChartType } from '../lib/chartTypes'

export interface MainSeriesColors {
  up: string
  down: string
  palette: ChartPalette
}

const asTime = (t: number) => t as UTCTimestamp

/** OHLC 를 쓰는 차트 종류(캔들·바 계열). 나머지는 종가 기반. */
const OHLC_TYPES: Partial<Record<ChartType, true>> = {
  bars: true,
  candles: true,
  hollowCandles: true,
  volumeCandles: true,
  highLow: true,
  heikinAshi: true,
}

export function isOhlcType(type: ChartType): boolean {
  return OHLC_TYPES[type] === true
}

/** 하이킨 아시 변환. 몸통이 부드러워져 추세가 잘 보인다. */
export function heikinAshi(candles: Candle[]): Candle[] {
  const out: Candle[] = []
  let prevOpen = candles.length > 0 ? candles[0].open : 0
  let prevClose = candles.length > 0 ? candles[0].close : 0
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]
    const close = (c.open + c.high + c.low + c.close) / 4
    const open = i === 0 ? (c.open + c.close) / 2 : (prevOpen + prevClose) / 2
    const high = Math.max(c.high, open, close)
    const low = Math.min(c.low, open, close)
    out.push({ time: c.time, open, high, low, close, volume: c.volume })
    prevOpen = open
    prevClose = close
  }
  return out
}

/** setData 에 넣을 배열을 차트 종류에 맞게 만든다. */
export function mainSeriesData(type: ChartType, candles: Candle[], colors: MainSeriesColors): unknown[] {
  const { up, down } = colors
  switch (type) {
    case 'bars':
    case 'candles':
    case 'highLow':
      return candles.map((c) => ({ time: asTime(c.time), open: c.open, high: c.high, low: c.low, close: c.close }))
    case 'heikinAshi':
      return heikinAshi(candles).map((c) => ({
        time: asTime(c.time),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    case 'hollowCandles':
      return candles.map((c) => {
        const bull = c.close >= c.open
        return {
          time: asTime(c.time),
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          // 상승봉은 몸통을 비우고(투명), 하락봉은 채운다.
          color: bull ? 'rgba(0,0,0,0)' : down,
          borderColor: bull ? up : down,
          wickColor: bull ? up : down,
        }
      })
    case 'volumeCandles':
      return candles.map((c) => ({
        time: asTime(c.time),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      }))
    case 'hlcArea':
      return candles.map((c) => ({ time: asTime(c.time), high: c.high, low: c.low, close: c.close }))
    case 'columns':
      return candles.map((c) => ({
        time: asTime(c.time),
        value: c.close,
        color: c.close >= c.open ? `${up}b0` : `${down}b0`,
      }))
    default:
      // line, lineMarkers, stepLine, area, baseline
      return candles.map((c) => ({ time: asTime(c.time), value: c.close }))
  }
}

/** 하이킨 아시 한 봉. 직전 HA 봉의 시가·종가가 필요하다. */
export function heikinAshiCandle(raw: Candle, prevOpen: number, prevClose: number): Candle {
  const close = (raw.open + raw.high + raw.low + raw.close) / 4
  const open = (prevOpen + prevClose) / 2
  const high = Math.max(raw.high, open, close)
  const low = Math.min(raw.low, open, close)
  return { time: raw.time, open, high, low, close, volume: raw.volume }
}

/** 봉 하나를 series.update() 에 넣을 모양으로(하이킨 아시는 직전 봉이 필요해 putMainBar 가 따로 만든다). */
export function mainSeriesPoint(type: ChartType, candle: Candle, colors: MainSeriesColors): unknown {
  const arr = mainSeriesData(type, [candle], colors)
  return arr[arr.length - 1]
}

/** 베이스라인 기준값 — 데이터가 없으면 0. 첫 종가를 기준으로 둔다. */
export function baselineBaseValue(candles: Candle[]): number {
  return candles.length > 0 ? candles[0].close : 0
}

/** 메인 시리즈에 하는 호출 — 필요한 것만 적어 둔다. */
export interface MainSeriesSink {
  setData(data: never[]): void
  update(bar: never, historicalUpdate?: boolean): void
  applyOptions(options: never): void
}

/** 시리즈에 지금 들어 있는 끝 봉의 기록 — 봉 하나만 고쳐 넣을 때 어디에 넣을지 정한다. */
export interface SeriesTail {
  /** 마지막 봉의 시각(시리즈가 비어 있으면 -Infinity). */
  time: number
  /**
   * 하이킨 아시일 때만: 마지막 HA 봉의 시가·종가와, 그 바로 앞 HA 봉의 시가·종가(prev — 봉이 하나뿐이면 null).
   * HA 봉은 직전 HA 봉에서 나오므로, 끝 봉을 고치거나 새 봉을 붙일 때 이 값으로 이어 계산한다.
   */
  ha: { prev: { open: number; close: number } | null; open: number; close: number } | null
}

export function emptyTail(): SeriesTail {
  return { time: -Infinity, ha: null }
}

/** 시리즈를 봉 목록으로 통째로 채우고(베이스라인은 기준값까지) 끝 봉의 기록을 돌려준다. */
export function fillMainSeries(
  series: MainSeriesSink,
  type: ChartType,
  candles: Candle[],
  colors: MainSeriesColors,
): SeriesTail {
  const data = mainSeriesData(type, candles, colors)
  series.setData(data as never[])
  if (type === 'baseline') {
    series.applyOptions({ baseValue: { type: 'price', price: baselineBaseValue(candles) } } as never)
  }
  const n = candles.length
  if (n === 0) return emptyTail()
  if (type !== 'heikinAshi') return { time: candles[n - 1].time, ha: null }
  const bars = data as { open: number; close: number }[]
  const before = n > 1 ? { open: bars[n - 2].open, close: bars[n - 2].close } : null
  return { time: candles[n - 1].time, ha: { prev: before, open: bars[n - 1].open, close: bars[n - 1].close } }
}

/**
 * 봉 하나를 시리즈에 넣는다 — 마지막 봉이면 고치고, 그 뒤 봉이면 붙이고, 그 앞 봉이면 제자리에서 고친다.
 * tail 은 넣은 대로 고쳐 둔다. 넣지 못했으면 false(빈 시리즈, 하이킨 아시의 지난 봉, 시리즈에 없는 지난 봉) —
 * 부르는 쪽이 fillMainSeries 로 통째로 다시 넣는다.
 */
export function putMainBar(
  series: MainSeriesSink,
  type: ChartType,
  candle: Candle,
  colors: MainSeriesColors,
  tail: SeriesTail,
): boolean {
  if (tail.time === -Infinity) return false
  try {
    if (type === 'heikinAshi') {
      const ha = tail.ha
      // 지난 봉을 고치면 그 뒤 HA 봉이 모두 달라진다 — 한 봉으로는 못 맞춘다.
      if (!ha || candle.time < tail.time) return false
      const before = candle.time > tail.time ? { open: ha.open, close: ha.close } : ha.prev
      const bar = before ? heikinAshiCandle(candle, before.open, before.close) : heikinAshi([candle])[0]
      series.update({ time: asTime(bar.time), open: bar.open, high: bar.high, low: bar.low, close: bar.close } as never)
      tail.time = candle.time
      tail.ha = { prev: before, open: bar.open, close: bar.close }
      return true
    }
    const historical = candle.time < tail.time
    series.update(mainSeriesPoint(type, candle, colors) as never, historical)
    if (!historical) tail.time = candle.time
    return true
  } catch {
    return false
  }
}

/**
 * 목록이 직전 목록(prev)에서 끝만 달라졌으면(같은 끝 봉의 새 값, 또는 봉 하나가 뒤에 붙음) 달라진 봉만 넣고 true.
 * 그 밖의 변화(처음 받음·과거가 앞에 붙음·다시 받아 여러 봉이 바뀜)면 손대지 않고 false — 부르는 쪽이 통째로 넣는다.
 * 봉 하나로 못 넣는 경우(하이킨 아시의 지난 봉 등)는 여기서 통째로 다시 넣고 tail 을 그 결과로 고친다.
 */
export function putTailChange(
  series: MainSeriesSink,
  type: ChartType,
  candles: Candle[],
  prev: Candle[],
  colors: MainSeriesColors,
  tail: SeriesTail,
): boolean {
  const n = candles.length
  const m = prev.length
  if (n === 0 || m === 0) return false
  const refill = () => {
    Object.assign(tail, fillMainSeries(series, type, candles, colors))
  }
  if (n === m && candles[n - 1].time === prev[m - 1].time) {
    if (!putMainBar(series, type, candles[n - 1], colors, tail)) refill()
    return true
  }
  if (n === m + 1 && candles[n - 2].time === prev[m - 1].time) {
    // 막 끝난 봉의 마지막 값(마감 틱)이 아직 안 들어갔을 수 있다 — 그 봉을 먼저 고치고 새 봉을 붙인다.
    const put = (candle: Candle) => putMainBar(series, type, candle, colors, tail)
    if (!put(candles[n - 2]) || !put(candles[n - 1])) refill()
    return true
  }
  return false
}
