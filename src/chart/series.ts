/**
 * 메인 시리즈(가격) 생성. 차트 종류를 바꾸면 시리즈를 통째로 갈아끼우므로 Chart 는 이 헬퍼로 만든다.
 * 시리즈에 넣는 데이터(차트 종류별 모양, 끝 봉만 고쳐 넣기)는 ./mainData.
 */
import {
  AreaSeries,
  BarSeries,
  BaselineSeries,
  CandlestickSeries,
  HistogramSeries,
  LastPriceAnimationMode,
  LineSeries,
  LineType,
  type IChartApi,
  type ISeriesApi,
  type SeriesType,
  type Time,
} from 'lightweight-charts'
import type { ChartType } from '../lib/chartTypes'
import { HlcAreaSeries, VolumeCandleSeries } from './customSeries'
import type { MainSeriesColors } from './mainData'

export {
  baselineBaseValue,
  emptyTail,
  fillMainSeries,
  heikinAshi,
  heikinAshiCandle,
  isOhlcType,
  mainSeriesData,
  mainSeriesPoint,
  putMainBar,
  putTailChange,
  type MainSeriesColors,
  type SeriesTail,
} from './mainData'

export type MainSeries = ISeriesApi<SeriesType, Time>

/** 차트 종류에 맞는 메인 시리즈를 만든다. */
export function createMainSeries(chart: IChartApi, type: ChartType, colors: MainSeriesColors): MainSeries {
  const { up, down, palette } = colors
  const common = { priceLineVisible: false, lastValueVisible: false } as const
  // 선·영역 차트는 값이 바뀔 때마다 마지막 점이 잠깐 번진다(트레이딩뷰의 맥박 점). 값이 멈추면 애니메이션도 멈춘다.
  const pulse = { lastPriceAnimation: LastPriceAnimationMode.OnDataUpdate } as const

  switch (type) {
    case 'bars':
      return chart.addSeries(BarSeries, { ...common, upColor: up, downColor: down, thinBars: false })
    case 'highLow':
      return chart.addSeries(BarSeries, { ...common, upColor: up, downColor: down, openVisible: false, thinBars: true })
    case 'candles':
    case 'hollowCandles':
    case 'heikinAshi':
      return chart.addSeries(CandlestickSeries, {
        ...common,
        upColor: up,
        downColor: down,
        borderUpColor: up,
        borderDownColor: down,
        wickUpColor: up,
        wickDownColor: down,
      })
    case 'volumeCandles':
      return chart.addCustomSeries(new VolumeCandleSeries(), { ...common, upColor: up, downColor: down })
    case 'line':
      return chart.addSeries(LineSeries, { ...common, ...pulse, color: palette.accent, lineWidth: 2 })
    case 'lineMarkers':
      return chart.addSeries(LineSeries, { ...common, ...pulse, color: palette.accent, lineWidth: 2, pointMarkersVisible: true })
    case 'stepLine':
      return chart.addSeries(LineSeries, { ...common, ...pulse, color: palette.accent, lineWidth: 2, lineType: LineType.WithSteps })
    case 'area':
      return chart.addSeries(AreaSeries, {
        ...common,
        ...pulse,
        lineColor: palette.accent,
        topColor: `${palette.accent}55`,
        bottomColor: `${palette.accent}05`,
        lineWidth: 2,
      })
    case 'hlcArea':
      return chart.addCustomSeries(new HlcAreaSeries(), {
        ...common,
        highLowFill: `${palette.accent}22`,
        closeLineColor: palette.accent,
        closeLineWidth: 2,
      })
    case 'baseline':
      return chart.addSeries(BaselineSeries, {
        ...common,
        ...pulse,
        topLineColor: up,
        topFillColor1: `${up}44`,
        topFillColor2: `${up}05`,
        bottomLineColor: down,
        bottomFillColor1: `${down}05`,
        bottomFillColor2: `${down}44`,
      })
    case 'columns':
      return chart.addSeries(HistogramSeries, { ...common })
  }
}
