/**
 * 지표 선의 값을 차트 시리즈에 넣는 일 — 달라진 끝부분만 고친다.
 *
 * 지표는 진행 중인 봉 때문에 1초마다 다시 계산되는데, 그때 달라지는 것은 거의 늘 마지막 점 하나(새 봉이면 둘)다.
 * 매번 통째로 setData 하면 봉 수 × 선 수만큼 일이 든다 — 직전에 넣은 값과 견줘 끝의 점만 update 한다.
 * 차트 라이브러리는 형(type)만 가져온다(실행 코드를 끌어오지 않는다).
 */
import type { ISeriesApi, UTCTimestamp } from 'lightweight-charts'
import type { LinePoint } from '../lib/indicators'
import type { PlotLine } from './compute'

export type IndicatorSeries = ISeriesApi<'Line'> | ISeriesApi<'Histogram'>

/** 지표 선 하나에 마지막으로 넣은 값. */
export interface AppliedLine {
  points: LinePoint<number>[]
  colors?: string[]
  color: string
  lineWidth: number
}

export interface PlotDatum {
  time: UTCTimestamp
  value: number
  color?: string
}

/** 시리즈에 넣을 점 하나. 봉별 색이 있으면 그 색, 막대는 없으면 선 색, 선은 없으면 시리즈 색을 따른다. */
export function plotDatum(line: Pick<PlotLine, 'points' | 'colors' | 'type' | 'color'>, i: number): PlotDatum {
  const point = line.points[i]
  const time = point.time as UTCTimestamp
  const color = line.colors ? line.colors[i] : line.type === 'histogram' ? line.color : undefined
  return color === undefined ? { time, value: point.value } : { time, value: point.value, color }
}

/**
 * 직전에 넣은 값과 견줘 달라지기 시작하는 자리. 끝의 점(직전 마지막 점과 그 뒤에 붙은 점)만 다르면 그 자리,
 * 하나도 안 다르면 새 길이(할 일 없음), 앞쪽이 다르거나 줄었으면 null(통째로 다시 넣어야 한다).
 */
export function changedTail(prev: Pick<AppliedLine, 'points' | 'colors'>, line: Pick<PlotLine, 'points' | 'colors'>): number | null {
  const a = prev.points
  const b = line.points
  const n = a.length
  if (n === 0 || b.length < n || b.length > n + 2) return null
  const ca = prev.colors
  const cb = line.colors
  for (let i = 0; i < n - 1; i++) {
    if (a[i].time !== b[i].time || a[i].value !== b[i].value || ca?.[i] !== cb?.[i]) return null
  }
  if (a[n - 1].time !== b[n - 1].time) return null
  // 뒤에 붙는 점은 시각이 늘어나야 update 로 넣을 수 있다.
  for (let i = n; i < b.length; i++) {
    if (!(b[i].time > b[i - 1].time)) return null
  }
  return a[n - 1].value === b[n - 1].value && ca?.[n - 1] === cb?.[n - 1] ? n : n - 1
}

/**
 * 지표 선의 값을 시리즈에 넣는다. 끝의 점만 달라졌으면 그 점만 update 하고, 그 밖에는(첫 그리기·과거 불러오기·
 * 설정 변경) 통째로 setData 한다.
 */
export function applyPlotData(
  series: Pick<IndicatorSeries, 'update' | 'setData'>,
  line: Pick<PlotLine, 'points' | 'colors' | 'type' | 'color'>,
  prev: AppliedLine | undefined,
): void {
  const from = prev ? changedTail(prev, line) : null
  if (from !== null) {
    try {
      for (let i = from; i < line.points.length; i++) series.update(plotDatum(line, i) as never)
      return
    } catch {
      /* 시리즈가 받아 주지 않으면(시각이 어긋남) 아래에서 통째로 다시 넣는다 */
    }
  }
  series.setData(line.points.map((_, i) => plotDatum(line, i)) as never)
}
