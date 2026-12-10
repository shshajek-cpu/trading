import { INDICATOR_PALETTE } from './theme'

/**
 * 지표 설정 모델(v3). TradingView 처럼 "지표 인스턴스" 목록으로 다룬다 —
 * 같은 종류를 여러 개(예: MA 9, MA 21, MA 50) 올릴 수 있다.
 */
export type IndicatorKind =
  | 'maSet'
  | 'volume'
  | 'volumeSpike'
  | 'vpvr'
  | 'multiMa'
  | 'sma'
  | 'ema'
  | 'wma'
  | 'vwma'
  | 'smma'
  | 'hma'
  | 'dema'
  | 'tema'
  | 'bb'
  | 'bbPercent'
  | 'bbWidth'
  | 'envelope'
  | 'keltner'
  | 'donchian'
  | 'supertrend'
  | 'vwap'
  | 'ichimoku'
  | 'psar'
  | 'rsi'
  | 'macd'
  | 'stoch'
  | 'stochRsi'
  | 'atr'
  | 'cci'
  | 'obv'
  | 'williamsR'
  | 'mfi'
  | 'adx'
  | 'momentum'
  | 'roc'
  | 'ao'
  | 'aroon'
  | 'cmf'
  | 'trix'

export interface IndicatorInstance {
  id: string
  kind: IndicatorKind
  params: Record<string, number>
  colors: string[]
  visible: boolean
}

export type IndicatorCategory = '세트' | '이동평균' | '오실레이터' | '변동성' | '거래량' | '추세'

export interface IndicatorParamDef {
  key: string
  label: string
  default: number
  min: number
  max: number
  step?: number
  /** 'flag' 는 0/1 스위치로, 'choice' 는 options 중 하나(값 = 순번)를 고르는 목록으로, 나머지는 숫자 입력으로 그린다. */
  kind?: 'number' | 'flag' | 'choice'
  /** 'choice' 의 항목 이름. 값 0, 1, … 이 차례로 이 이름에 대응한다. */
  options?: string[]
  /** 설정 창의 "스타일" 탭에 둔다(선 굵기 등). 없으면 "입력" 탭. */
  tab?: 'style'
  /** 설정 창에서 이 값 위에 붙는 묶음 제목(여러 지표를 합친 세트용). 바뀔 때마다 제목 줄이 생긴다. */
  section?: string
}

export interface IndicatorDef {
  kind: IndicatorKind
  /** 다이얼로그·검색에 쓰는 한국어 이름. */
  name: string
  /** 범례·객체트리용 짧은 이름(MA, EMA, RSI …). */
  shortName: string
  /** true 면 가격 패널(pane 0) 위에 겹쳐 그린다. */
  overlay: boolean
  category: IndicatorCategory
  params: IndicatorParamDef[]
  /** 각 그려지는 선의 기본색. */
  colors: string[]
  /** 색상 편집 UI 라벨. */
  colorLabels?: string[]
  /** 색마다 속한 묶음 제목(세트용). colors 와 같은 길이. */
  colorSections?: string[]
}

/** 이동평균 계열 — 새로 추가할 때 색을 팔레트에서 돌려 쓴다. */
const IS_MA: Partial<Record<IndicatorKind, true>> = {
  sma: true,
  ema: true,
  wma: true,
  vwma: true,
  smma: true,
  hma: true,
  dema: true,
  tema: true,
}

const len = (def: number): IndicatorParamDef => ({ key: 'length', label: '기간', default: def, min: 1, max: 1000, step: 1 })
/** 밴드 폭 배수(표준편차·ATR). */
const mult = (label: string, def: number): IndicatorParamDef => ({ key: 'mult', label, default: def, min: 0.1, max: 50, step: 0.1 })

/**
 * 멀티 이동평균의 선 6개 기본 기간. 흔히 쓰는 50·100·200·400 을 켜 두고, 앞뒤 한 칸(짧은·긴 선)은 비워 둔다.
 * 색·굵기는 짧은 선부터 보라·노랑·흰색·초록·빨강·하늘, 긴 선일수록 굵게.
 */
const MULTI_MA_LENGTHS = [0, 50, 100, 200, 400, 0]
const MULTI_MA_WIDTHS = [1, 1, 3, 2, 3, 4]

const VOLUME_SPIKE_DEF: IndicatorDef = {
  kind: 'volumeSpike',
  name: '거래량 급증',
  shortName: 'Vol 급증',
  overlay: false,
  category: '거래량',
  params: [
    { key: 'count', label: '볼륨 카운트 (평균 구간)', default: 70, min: 2, max: 1000, step: 1 },
    { key: 'lv1', label: 'Lv1 배율 (x)', default: 3, min: 0.1, max: 100, step: 0.1 },
    { key: 'lv2', label: 'Lv2 배율 (x, 0 = 사용 안 함)', default: 5, min: 0, max: 100, step: 0.1 },
    { key: 'lv3', label: 'Lv3 배율 (x, 0 = 사용 안 함)', default: 7, min: 0, max: 100, step: 0.1 },
    { key: 'background', label: '배경 강조', default: 1, min: 0, max: 1, kind: 'flag' },
    { key: 'backgroundAt', label: '배경 강조 기준 배율 (x)', default: 5, min: 0.1, max: 100, step: 0.1 },
  ],
  colors: ['#00ff88', '#fff59d', '#ec407a', '#00796b', '#c62828'],
  colorLabels: ['Lv1 (메로나)', 'Lv2 (옐로우)', 'Lv3 (레드)', '양봉', '음봉'],
}

const MULTI_MA_DEF: IndicatorDef = {
  kind: 'multiMa',
  name: '멀티 이동평균',
  shortName: 'MA',
  overlay: true,
  category: '이동평균',
  params: [
    { key: 'ema', label: '지수이동평균(EMA)으로 계산', default: 0, min: 0, max: 1, kind: 'flag' },
    ...MULTI_MA_LENGTHS.map((d, i) => ({
      key: `len${i + 1}`,
      label: `선 ${i + 1} 기간 (0 = 사용 안 함)`,
      default: d,
      min: 0,
      max: 2000,
      step: 1,
    })),
    ...MULTI_MA_WIDTHS.map((d, i) => ({
      key: `width${i + 1}`,
      label: `선 ${i + 1} 굵기`,
      default: d,
      min: 1,
      max: 4,
      step: 1,
      tab: 'style' as const,
    })),
  ],
  colors: ['#c39bd3', '#fdd835', '#ffffff', '#43a047', '#e53935', '#26c6da'],
  colorLabels: MULTI_MA_LENGTHS.map((_, i) => `선 ${i + 1}`),
}

const RSI_DEF: IndicatorDef = {
  kind: 'rsi',
  name: '상대강도지수',
  shortName: 'RSI',
  overlay: false,
  category: '오실레이터',
  params: [
    { key: 'length', label: '기간', default: 14, min: 1, max: 1000, step: 1 },
    { key: 'upper', label: '과매수', default: 70, min: 50, max: 100, step: 1 },
    { key: 'lower', label: '과매도', default: 30, min: 0, max: 50, step: 1 },
    { key: 'fill', label: '과매수·과매도 강조 (밴드 밖 채우기·선 색)', default: 1, min: 0, max: 1, kind: 'flag', tab: 'style' },
    { key: 'bg', label: '과매수·과매도 봉 배경 강조', default: 1, min: 0, max: 1, kind: 'flag', tab: 'style' },
  ],
  // 강조 색은 트레이딩뷰 RSI 와 같게 과매수 초록 · 과매도 빨강. 세트에서는 RSI 가 마지막 부분이라 뒤에 붙여도 다른 색 자리가 밀리지 않는다.
  colors: ['#7e57c2', '#4caf50', '#ff5252'],
  colorLabels: ['선', '과매수 강조', '과매도 강조'],
}

/**
 * 이평선 · 거래량 급증 · RSI 를 한 지표로 묶은 세트. 각 부분의 설정은 접두어를 붙여 한 인스턴스에 담는다
 * (예: `ma_len2`, `vs_lv1`, `rsi_length`). 그릴 때는 부분마다 원래 지표로 풀어 계산한다(`setParts`).
 */
const SET_PARTS = [
  { key: 'ma', def: MULTI_MA_DEF, section: '이동평균' },
  { key: 'vs', def: VOLUME_SPIKE_DEF, section: '거래량 급증' },
  { key: 'rsi', def: RSI_DEF, section: 'RSI' },
] as const

const MA_SET_DEF: IndicatorDef = {
  kind: 'maSet',
  name: '이평선 · 거래량 급증 · RSI',
  shortName: '이평·급증·RSI',
  overlay: true,
  category: '세트',
  params: SET_PARTS.flatMap((part) => [
    { key: `${part.key}_on`, label: `${part.section} 표시`, default: 1, min: 0, max: 1, kind: 'flag' as const, section: part.section },
    ...part.def.params.map((p) => ({ ...p, key: `${part.key}_${p.key}`, section: part.section })),
  ]),
  colors: SET_PARTS.flatMap((part) => part.def.colors),
  colorLabels: SET_PARTS.flatMap((part) => part.def.colors.map((_, i) => part.def.colorLabels?.[i] ?? `색 ${i + 1}`)),
  colorSections: SET_PARTS.flatMap((part) => part.def.colors.map(() => part.section)),
}

/** 세트를 부분(이평선·거래량 급증·RSI)별 원래 지표 인스턴스로 푼다. 꺼 둔 부분도 on=false 로 돌려준다. */
export function setParts(i: IndicatorInstance): { key: string; on: boolean; instance: IndicatorInstance }[] {
  let colorAt = 0
  return SET_PARTS.map((part) => {
    const params: Record<string, number> = {}
    for (const p of part.def.params) params[p.key] = i.params[`${part.key}_${p.key}`] ?? p.default
    const colors = part.def.colors.map((c, k) => i.colors[colorAt + k] ?? c)
    colorAt += part.def.colors.length
    return {
      key: part.key,
      on: (i.params[`${part.key}_on`] ?? 1) !== 0,
      instance: { id: `${i.id}/${part.key}`, kind: part.def.kind, params, colors, visible: true },
    }
  })
}

/**
 * 거래량 지표의 급증 강조 기본값 — 직전 70봉 평균의 3·5·7배(거래량 급증 지표와 같은 기준).
 * 예전 20봉 2·3·5배는 BTC 1분~4시간봉에서 7~9봉에 한 번꼴로 칠해져 너무 잦았다(70봉 3배는 14~25봉에 한 번).
 */
export const VOLUME_SURGE_DEFAULTS = { window: 70, low: 3, mid: 5, high: 7 } as const

export const INDICATOR_DEFS: Record<IndicatorKind, IndicatorDef> = {
  maSet: MA_SET_DEF,
  volume: {
    kind: 'volume',
    name: '거래량',
    shortName: 'Vol',
    overlay: false,
    category: '거래량',
    params: [
      { key: 'surge', label: '거래량 급증 강조', default: 0, min: 0, max: 1, kind: 'flag' },
      { key: 'window', label: '평균 구간', default: VOLUME_SURGE_DEFAULTS.window, min: 2, max: 500, step: 1 },
      { key: 'low', label: '급증 1단계 배율', default: VOLUME_SURGE_DEFAULTS.low, min: 1, max: 20, step: 0.1 },
      { key: 'mid', label: '급증 2단계 배율', default: VOLUME_SURGE_DEFAULTS.mid, min: 1, max: 20, step: 0.1 },
      { key: 'high', label: '급증 3단계 배율', default: VOLUME_SURGE_DEFAULTS.high, min: 1, max: 30, step: 0.1 },
    ],
    // 급증 단계별 형광색(스타일 탭에서 바꾼다). 평범한 봉은 차트 양봉·음봉 색을 흐리게 쓴다.
    colors: ['#fff23d', '#ff8a00', '#ff17d4'],
    colorLabels: ['급증 1단계', '급증 2단계', '급증 3단계'],
  },
  volumeSpike: VOLUME_SPIKE_DEF,
  vpvr: {
    kind: 'vpvr',
    name: '볼륨 프로파일 (보이는 구간)',
    shortName: 'VPVR',
    overlay: true,
    category: '거래량',
    params: [
      { key: 'rows', label: '행 수', default: 24, min: 6, max: 200, step: 1 },
      { key: 'valueArea', label: '가치 영역 (%)', default: 70, min: 1, max: 100, step: 1 },
      { key: 'width', label: '폭 (가격 칸의 %)', default: 30, min: 5, max: 100, step: 1, tab: 'style' },
      { key: 'placement', label: '위치', default: 0, min: 0, max: 1, kind: 'choice', options: ['오른쪽', '왼쪽'], tab: 'style' },
      { key: 'showPoc', label: 'POC 선 표시', default: 1, min: 0, max: 1, kind: 'flag', tab: 'style' },
      { key: 'showValueArea', label: '가치 영역 강조', default: 1, min: 0, max: 1, kind: 'flag', tab: 'style' },
    ],
    // 상승은 파랑, 하락은 호박색, POC 는 빨강 — 캔들 색과 겹치지 않게 고른다.
    colors: ['#2962ff', '#fbc02d', '#f23645'],
    colorLabels: ['상승 거래량', '하락 거래량', 'POC'],
  },
  multiMa: MULTI_MA_DEF,
  sma: {
    kind: 'sma',
    name: '이동평균',
    shortName: 'MA',
    overlay: true,
    category: '이동평균',
    params: [len(9)],
    colors: ['#2962ff'],
    colorLabels: ['선'],
  },
  ema: {
    kind: 'ema',
    name: '지수이동평균',
    shortName: 'EMA',
    overlay: true,
    category: '이동평균',
    params: [len(9)],
    colors: ['#ff6d00'],
    colorLabels: ['선'],
  },
  wma: {
    kind: 'wma',
    name: '가중이동평균',
    shortName: 'WMA',
    overlay: true,
    category: '이동평균',
    params: [len(9)],
    colors: ['#7e57c2'],
    colorLabels: ['선'],
  },
  vwma: {
    kind: 'vwma',
    name: '거래량가중이동평균',
    shortName: 'VWMA',
    overlay: true,
    category: '이동평균',
    params: [len(20)],
    colors: ['#00bcd4'],
    colorLabels: ['선'],
  },
  smma: {
    kind: 'smma',
    name: '평활이동평균',
    shortName: 'SMMA',
    overlay: true,
    category: '이동평균',
    params: [len(7)],
    colors: ['#673ab7'],
    colorLabels: ['선'],
  },
  hma: {
    kind: 'hma',
    name: '헐 이동평균',
    shortName: 'HMA',
    overlay: true,
    category: '이동평균',
    params: [len(9)],
    colors: ['#2962ff'],
    colorLabels: ['선'],
  },
  dema: {
    kind: 'dema',
    name: '이중지수이동평균',
    shortName: 'DEMA',
    overlay: true,
    category: '이동평균',
    params: [len(9)],
    colors: ['#43a047'],
    colorLabels: ['선'],
  },
  tema: {
    kind: 'tema',
    name: '삼중지수이동평균',
    shortName: 'TEMA',
    overlay: true,
    category: '이동평균',
    params: [len(9)],
    colors: ['#e91e63'],
    colorLabels: ['선'],
  },
  bb: {
    kind: 'bb',
    name: '볼린저 밴드',
    shortName: 'BB',
    overlay: true,
    category: '변동성',
    params: [
      { key: 'length', label: '기간', default: 20, min: 1, max: 1000, step: 1 },
      { key: 'mult', label: '표준편차', default: 2, min: 0.1, max: 10, step: 0.1 },
    ],
    colors: ['#ff6d00', '#2962ff'],
    colorLabels: ['기준선', '상단/하단'],
  },
  bbPercent: {
    kind: 'bbPercent',
    name: '볼린저 밴드 %B',
    shortName: 'BB %B',
    overlay: false,
    category: '변동성',
    params: [len(20), mult('표준편차', 2)],
    colors: ['#26a69a'],
    colorLabels: ['선'],
  },
  bbWidth: {
    kind: 'bbWidth',
    name: '볼린저 밴드 폭',
    shortName: 'BBW',
    overlay: false,
    category: '변동성',
    params: [len(20), mult('표준편차', 2)],
    colors: ['#00bcd4'],
    colorLabels: ['선'],
  },
  envelope: {
    kind: 'envelope',
    name: '엔벨로프',
    shortName: 'Env',
    overlay: true,
    category: '변동성',
    params: [
      len(20),
      { key: 'percent', label: '간격 (%)', default: 10, min: 0.1, max: 100, step: 0.1 },
      { key: 'exponential', label: '지수이동평균(EMA)으로 계산', default: 0, min: 0, max: 1, kind: 'flag' },
    ],
    colors: ['#ff6d00', '#2962ff'],
    colorLabels: ['기준선', '상단/하단'],
  },
  keltner: {
    kind: 'keltner',
    name: '켈트너 채널',
    shortName: 'KC',
    overlay: true,
    category: '변동성',
    params: [
      len(20),
      mult('ATR 배수', 2),
      { key: 'atrLength', label: 'ATR 기간', default: 10, min: 1, max: 1000, step: 1 },
      { key: 'exponential', label: '지수이동평균(EMA)으로 계산', default: 1, min: 0, max: 1, kind: 'flag' },
    ],
    colors: ['#2962ff', '#2962ff'],
    colorLabels: ['기준선', '상단/하단'],
  },
  donchian: {
    kind: 'donchian',
    name: '돈치안 채널',
    shortName: 'DC',
    overlay: true,
    category: '변동성',
    params: [len(20)],
    colors: ['#ff6d00', '#2962ff'],
    colorLabels: ['기준선', '상단/하단'],
  },
  supertrend: {
    kind: 'supertrend',
    name: '슈퍼트렌드',
    shortName: 'Supertrend',
    overlay: true,
    category: '추세',
    params: [
      { key: 'atrLength', label: 'ATR 기간', default: 10, min: 1, max: 1000, step: 1 },
      { key: 'factor', label: '배수', default: 3, min: 0.1, max: 50, step: 0.1 },
    ],
    colors: ['#089981', '#f23645'],
    colorLabels: ['상승 추세', '하락 추세'],
  },
  vwap: {
    kind: 'vwap',
    name: 'VWAP',
    shortName: 'VWAP',
    overlay: true,
    category: '이동평균',
    params: [],
    colors: ['#2962ff'],
    colorLabels: ['선'],
  },
  ichimoku: {
    kind: 'ichimoku',
    name: '일목균형표',
    shortName: 'Ichimoku',
    overlay: true,
    category: '추세',
    params: [
      { key: 'conversion', label: '전환선', default: 9, min: 1, max: 200, step: 1 },
      { key: 'base', label: '기준선', default: 26, min: 1, max: 400, step: 1 },
      { key: 'spanB', label: '선행스팬 B', default: 52, min: 1, max: 600, step: 1 },
      { key: 'displacement', label: '선행 이동', default: 26, min: 1, max: 200, step: 1 },
    ],
    colors: ['#2962ff', '#f23645', '#089981', '#f7525f', '#9c27b0'],
    colorLabels: ['전환선', '기준선', '선행 A', '선행 B', '후행 스팬'],
  },
  psar: {
    kind: 'psar',
    name: '파라볼릭 SAR',
    shortName: 'SAR',
    overlay: true,
    category: '추세',
    params: [
      { key: 'start', label: '시작', default: 0.02, min: 0.001, max: 1, step: 0.001 },
      { key: 'increment', label: '증가폭', default: 0.02, min: 0.001, max: 1, step: 0.001 },
      { key: 'max', label: '최대', default: 0.2, min: 0.01, max: 1, step: 0.01 },
    ],
    colors: ['#2962ff'],
    colorLabels: ['점'],
  },
  rsi: RSI_DEF,
  macd: {
    kind: 'macd',
    name: 'MACD',
    shortName: 'MACD',
    overlay: false,
    category: '오실레이터',
    params: [
      { key: 'fast', label: '빠른 길이', default: 12, min: 1, max: 500, step: 1 },
      { key: 'slow', label: '느린 길이', default: 26, min: 2, max: 1000, step: 1 },
      { key: 'signal', label: '시그널', default: 9, min: 1, max: 500, step: 1 },
    ],
    colors: ['#2962ff', '#ff6d00'],
    colorLabels: ['MACD', '시그널'],
  },
  stoch: {
    kind: 'stoch',
    name: '스토캐스틱',
    shortName: 'Stoch',
    overlay: false,
    category: '오실레이터',
    params: [
      { key: 'k', label: '%K 기간', default: 14, min: 1, max: 500, step: 1 },
      { key: 'smooth', label: '%K 평활', default: 1, min: 1, max: 100, step: 1 },
      { key: 'd', label: '%D 평활', default: 3, min: 1, max: 100, step: 1 },
    ],
    colors: ['#2962ff', '#ff6d00'],
    colorLabels: ['%K', '%D'],
  },
  stochRsi: {
    kind: 'stochRsi',
    name: '스토캐스틱 RSI',
    shortName: 'Stoch RSI',
    overlay: false,
    category: '오실레이터',
    params: [
      { key: 'rsiLength', label: 'RSI 기간', default: 14, min: 1, max: 500, step: 1 },
      { key: 'stochLength', label: '스토캐스틱 기간', default: 14, min: 1, max: 500, step: 1 },
      { key: 'k', label: '%K 평활', default: 3, min: 1, max: 100, step: 1 },
      { key: 'd', label: '%D 평활', default: 3, min: 1, max: 100, step: 1 },
    ],
    colors: ['#2962ff', '#ff6d00'],
    colorLabels: ['%K', '%D'],
  },
  atr: {
    kind: 'atr',
    name: '평균 실질 범위',
    shortName: 'ATR',
    overlay: false,
    category: '변동성',
    params: [len(14)],
    colors: ['#f23645'],
    colorLabels: ['선'],
  },
  cci: {
    kind: 'cci',
    name: '상품 채널 지수',
    shortName: 'CCI',
    overlay: false,
    category: '오실레이터',
    params: [len(20)],
    colors: ['#2962ff'],
    colorLabels: ['선'],
  },
  obv: {
    kind: 'obv',
    name: '온 밸런스 볼륨',
    shortName: 'OBV',
    overlay: false,
    category: '거래량',
    params: [],
    colors: ['#2962ff'],
    colorLabels: ['선'],
  },
  williamsR: {
    kind: 'williamsR',
    name: '윌리엄스 %R',
    shortName: 'W%R',
    overlay: false,
    category: '오실레이터',
    params: [len(14)],
    colors: ['#7e57c2'],
    colorLabels: ['선'],
  },
  mfi: {
    kind: 'mfi',
    name: '자금 흐름 지수',
    shortName: 'MFI',
    overlay: false,
    category: '오실레이터',
    params: [len(14)],
    colors: ['#00bcd4'],
    colorLabels: ['선'],
  },
  adx: {
    kind: 'adx',
    name: '평균 방향 지수 (DMI)',
    shortName: 'ADX',
    overlay: false,
    category: '추세',
    params: [len(14)],
    colors: ['#8c8c8c', '#089981', '#f23645'],
    colorLabels: ['ADX', '+DI', '-DI'],
  },
  momentum: {
    kind: 'momentum',
    name: '모멘텀',
    shortName: 'Mom',
    overlay: false,
    category: '오실레이터',
    params: [len(10)],
    colors: ['#2962ff'],
    colorLabels: ['선'],
  },
  roc: {
    kind: 'roc',
    name: '변화율',
    shortName: 'ROC',
    overlay: false,
    category: '오실레이터',
    params: [len(9)],
    colors: ['#2962ff'],
    colorLabels: ['선'],
  },
  ao: {
    kind: 'ao',
    name: '어썸 오실레이터',
    shortName: 'AO',
    overlay: false,
    category: '오실레이터',
    params: [],
    colors: ['#089981', '#f23645'],
    colorLabels: ['커지는 막대', '줄어드는 막대'],
  },
  aroon: {
    kind: 'aroon',
    name: '아룬',
    shortName: 'Aroon',
    overlay: false,
    category: '추세',
    params: [len(14)],
    colors: ['#fb8c00', '#2962ff'],
    colorLabels: ['Up', 'Down'],
  },
  cmf: {
    kind: 'cmf',
    name: '차이킨 자금 흐름',
    shortName: 'CMF',
    overlay: false,
    category: '거래량',
    params: [len(20)],
    colors: ['#43a047'],
    colorLabels: ['선'],
  },
  trix: {
    kind: 'trix',
    name: 'TRIX',
    shortName: 'TRIX',
    overlay: false,
    category: '오실레이터',
    params: [len(18)],
    colors: ['#f23645'],
    colorLabels: ['선'],
  },
}

/** 카테고리 표시 순서(다이얼로그 사이드바). */
export const INDICATOR_CATEGORIES: IndicatorCategory[] = [
  '세트',
  '이동평균',
  '오실레이터',
  '변동성',
  '거래량',
  '추세',
]

export const ALL_INDICATOR_KINDS = Object.keys(INDICATOR_DEFS) as IndicatorKind[]

/**
 * 지표 검색에 쓰는 말 — 이름·짧은 이름·종류 키. 종류 키가 흔한 영문 약칭(sma·ema·wma·vwma·macd…)이라
 * 짧은 이름이 'MA' 인 단순 이동평균도 "SMA" 로 찾힌다.
 */
export function indicatorSearchTerms(kind: IndicatorKind): string[] {
  const def = INDICATOR_DEFS[kind]
  return [def.name, def.shortName, kind]
}

function newId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `ind-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  }
}

function defaultParams(def: IndicatorDef): Record<string, number> {
  const params: Record<string, number> = {}
  for (const p of def.params) params[p.key] = p.default
  return params
}

export function createIndicator(kind: IndicatorKind, existing: IndicatorInstance[]): IndicatorInstance {
  const def = INDICATOR_DEFS[kind]
  const colors = [...def.colors]
  // 이동평균 계열은 겹쳐 쓰므로 아직 안 쓴 팔레트 색을 골라 준다.
  if (IS_MA[kind]) {
    const used = new Set(existing.filter((i) => IS_MA[i.kind]).map((i) => i.colors[0]))
    colors[0] =
      INDICATOR_PALETTE.find((c) => !used.has(c)) ?? INDICATOR_PALETTE[existing.length % INDICATOR_PALETTE.length]
  }
  return { id: newId(), kind, params: defaultParams(def), colors, visible: true }
}

/** 범례·객체트리에 쓰는 제목. 예: "MA 9", "MACD 12 26 9". */
export function indicatorTitle(i: IndicatorInstance): string {
  const def = INDICATOR_DEFS[i.kind]
  const p = i.params
  switch (i.kind) {
    case 'volume':
      return 'Vol'
    case 'volumeSpike':
      return `${def.shortName} ${p.count}`
    case 'vpvr':
      return `${def.shortName} ${p.rows} ${p.valueArea}`
    case 'multiMa': {
      const lens = multiMaSlots(i).map((s) => s.length)
      const name = p.ema ? 'EMA' : def.shortName
      return lens.length > 0 ? `${name} ${lens.join(' ')}` : name
    }
    case 'sma':
    case 'ema':
    case 'wma':
    case 'vwma':
    case 'smma':
    case 'hma':
    case 'dema':
    case 'tema':
    case 'donchian':
    case 'momentum':
    case 'roc':
    case 'aroon':
    case 'cmf':
    case 'trix':
    case 'atr':
    case 'cci':
    case 'williamsR':
    case 'mfi':
    case 'rsi':
    case 'adx':
      return `${def.shortName} ${p.length}`
    case 'bb':
    case 'bbPercent':
    case 'bbWidth':
      return `${def.shortName} ${p.length} ${p.mult}`
    case 'envelope':
      return `${def.shortName} ${p.length} ${p.percent}`
    case 'keltner':
      return `${def.shortName} ${p.length} ${p.mult} ${p.atrLength}`
    case 'supertrend':
      return `${def.shortName} ${p.atrLength} ${p.factor}`
    case 'vwap':
    case 'obv':
      return def.shortName
    case 'ichimoku':
      return `${def.shortName} ${p.conversion} ${p.base} ${p.spanB}`
    case 'psar':
      return `${def.shortName} ${p.start} ${p.max}`
    case 'macd':
      return `${def.shortName} ${p.fast} ${p.slow} ${p.signal}`
    case 'stoch':
      return `${def.shortName} ${p.k} ${p.smooth} ${p.d}`
    case 'stochRsi':
      return `${def.shortName} ${p.rsiLength} ${p.stochLength} ${p.k} ${p.d}`
    default:
      return def.shortName
  }
}

/** 멀티 이동평균에서 켜 둔(기간 > 0) 선들의 기간. 선 번호(1~6)와 함께 돌려준다. */
export function multiMaSlots(i: IndicatorInstance): { slot: number; length: number }[] {
  const out: { slot: number; length: number }[] = []
  for (let s = 1; s <= MULTI_MA_LENGTHS.length; s++) {
    const length = Math.floor(i.params[`len${s}`] ?? 0)
    if (length > 0) out.push({ slot: s, length })
  }
  return out
}

/* ── 검증·보정 + v2 마이그레이션 (저장/불러오기는 indicatorStorage) ───── */

function isInstance(v: unknown): v is IndicatorInstance {
  if (typeof v !== 'object' || v === null) return false
  const i = v as Record<string, unknown>
  return (
    typeof i.id === 'string' &&
    typeof i.kind === 'string' &&
    Object.hasOwn(INDICATOR_DEFS, i.kind) &&
    typeof i.params === 'object' &&
    i.params !== null &&
    Array.isArray(i.colors) &&
    typeof i.visible === 'boolean'
  )
}

/** 저장된 인스턴스의 빠진 파라미터를 기본값으로 채우고 색을 보정한다. */
function normalize(i: IndicatorInstance): IndicatorInstance {
  const def = INDICATOR_DEFS[i.kind]
  // 거래량 급증은 σ 기준(length·extreme·high·medium)에서 평균 배율 기준(count·lv1~3)으로 바뀌었다.
  // 옛 값과 색은 뜻이 달라 이어 쓸 수 없다 — 새 기본값으로 바꾼다.
  if (i.kind === 'volumeSpike' && 'extreme' in i.params) {
    return { id: i.id, kind: i.kind, params: defaultParams(def), colors: [...def.colors], visible: i.visible }
  }
  const params: Record<string, number> = {}
  for (const p of def.params) {
    const v = i.params[p.key]
    params[p.key] = typeof v === 'number' && Number.isFinite(v) ? v : p.default
  }
  const colors = def.colors.map((c, idx) => (typeof i.colors[idx] === 'string' ? i.colors[idx] : c))
  return { id: i.id, kind: i.kind, params, colors, visible: i.visible }
}

/** 밖에서 받은 값(알림에 저장해 둔 지표 사본 등)을 검증·보정한다. 쓸 수 없으면 null. */
export function toIndicatorInstance(v: unknown): IndicatorInstance | null {
  return isInstance(v) ? normalize(v) : null
}

interface LegacyMa {
  id?: string
  type?: string
  period?: number
  color?: string
  visible?: boolean
}

/** v2 설정을 v3 인스턴스 목록으로 옮긴다. 거래량이 맨 앞. 못 읽으면 null. */
export function migrateV2(raw: string): IndicatorInstance[] | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const list: IndicatorInstance[] = []

    const vs = parsed.volumeSurge as Record<string, unknown> | undefined
    const vol = createIndicator('volume', list)
    if (vs) {
      vol.params = {
        surge: vs.enabled === false ? 0 : 1,
        window: typeof vs.window === 'number' ? vs.window : VOLUME_SURGE_DEFAULTS.window,
        low: typeof vs.low === 'number' ? vs.low : VOLUME_SURGE_DEFAULTS.low,
        mid: typeof vs.mid === 'number' ? vs.mid : VOLUME_SURGE_DEFAULTS.mid,
        high: typeof vs.high === 'number' ? vs.high : VOLUME_SURGE_DEFAULTS.high,
      }
    }
    list.push(vol)

    const mas = parsed.mas
    if (Array.isArray(mas)) {
      for (const m of mas as LegacyMa[]) {
        const kind: IndicatorKind =
          m.type === 'ema' ? 'ema' : m.type === 'vwma' ? 'vwma' : 'sma'
        list.push({
          id: newId(),
          kind,
          params: { length: typeof m.period === 'number' ? m.period : 9 },
          colors: [typeof m.color === 'string' ? m.color : INDICATOR_DEFS[kind].colors[0]],
          visible: m.visible !== false,
        })
      }
    }

    const rsiCfg = parsed.rsi as Record<string, unknown> | undefined
    if (rsiCfg && rsiCfg.enabled) {
      const inst = createIndicator('rsi', list)
      inst.params.length = typeof rsiCfg.period === 'number' ? rsiCfg.period : 14
      list.push(inst)
    }

    const macdCfg = parsed.macd as Record<string, unknown> | undefined
    if (macdCfg && macdCfg.enabled) {
      const inst = createIndicator('macd', list)
      inst.params = {
        fast: typeof macdCfg.fast === 'number' ? macdCfg.fast : 12,
        slow: typeof macdCfg.slow === 'number' ? macdCfg.slow : 26,
        signal: typeof macdCfg.signal === 'number' ? macdCfg.signal : 9,
      }
      list.push(inst)
    }

    return list
  } catch {
    return null
  }
}

/** 인스턴스에서 id 를 떼어 템플릿용으로 만든다. */
export function toTemplateEntry(i: IndicatorInstance): Omit<IndicatorInstance, 'id'> {
  return { kind: i.kind, params: { ...i.params }, colors: [...i.colors], visible: i.visible }
}

/** 템플릿을 적용할 때 새 id 를 부여해 인스턴스로 되살린다. */
export function fromTemplateEntry(e: Omit<IndicatorInstance, 'id'>): IndicatorInstance {
  return normalize({ id: newId(), kind: e.kind, params: { ...e.params }, colors: [...e.colors], visible: e.visible })
}
