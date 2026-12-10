/**
 * 분할 칸끼리 시간축(스크롤·확대) 맞추기 — 모듈 단위 발행·구독. 스크롤하는 동안 프레임마다 오가므로 React 상태를 거치지 않는다.
 *
 * 보내는 칸은 하나다: 사용자가 마지막으로 만진(누르기·휠·키보드 명령) 칸. 받은 칸이 구간을 옮기며 내는 변화는 다시 보내지 않는다 —
 * 그래야 칸끼리 서로 밀고 당기지 않는다.
 *
 * 보내는 것은 오른쪽 끝의 시각과 보이는 봉 수다. 받는 칸은
 *  - 오른쪽 끝: 보낸 칸이 끝 봉을 지나 있으면(실시간) 자기 끝 봉에서 같은 봉 수만큼 띄우고, 과거를 보고 있으면 같은 시각에 맞춘다.
 *  - 확대: 주기가 같으면 보이는 봉 수까지 같게, 다르면 자기 확대를 그대로 둔다(1분봉 150개와 1시간봉 150개를 같은 구간에 넣지 않는다).
 */
import type { Candle } from '../lib/market/types'

export interface TimeSyncMessage {
  sourceId: string
  /** 보낸 칸의 봉 주기(초). */
  intervalSec: number
  /** 오른쪽 끝의 시각(unix 초, 봉 사이는 소수). */
  rightTime: number
  /** 오른쪽 끝이 끝 봉을 지나 있으면 끝 봉에서 몇 봉 떨어졌는지(0 이상). 과거를 보고 있으면 null. */
  edgeBars: number | null
  /** 보이는 봉 수(소수). */
  bars: number
}

type Listener = (message: TimeSyncMessage) => void

const listeners = new Set<Listener>()
let source: string | null = null
let last: TimeSyncMessage | null = null

/** 이 칸을 보내는 칸으로 삼는다(사용자가 이 칸을 만졌다). */
export function claimTimeSync(id: string): void {
  source = id
}

export function isTimeSyncSource(id: string): boolean {
  return source === id
}

/** 칸이 사라질 때 — 보내는 칸이었으면 자리를 비운다. */
export function releaseTimeSync(id: string): void {
  if (source === id) source = null
  if (last?.sourceId === id) last = null
}

export function publishTimeRange(message: TimeSyncMessage): void {
  last = message
  for (const listener of listeners) listener(message)
}

/** 구독. 이미 보내는 칸이 있으면 그 마지막 구간을 바로 받는다(늦게 생긴 칸이 따라붙게). 돌려준 함수를 부르면 해지한다. */
export function subscribeTimeRange(listener: Listener): () => void {
  listeners.add(listener)
  if (last && last.sourceId === source) listener(last)
  return () => {
    listeners.delete(listener)
    // 맞추기를 끄면 모든 칸이 해지한다 — 옛 구간을 들고 있다가 다시 켤 때 그리로 튀지 않게 버린다.
    if (listeners.size === 0) last = null
  }
}

/**
 * 시간축 자리(봉 번호, 소수) → 시각. 봉 i 는 자리 i-0.5 ~ i+0.5 에 그려지고 그 폭이 봉의 시간이다.
 * 봉 사이가 빈 시장(주말·장 마감)은 봉마다 실제 간격으로 잇고, 불러온 봉 밖은 주기로 이어 센다.
 */
export function logicalToTime(candles: Candle[], intervalSec: number, logical: number): number {
  const n = candles.length
  if (n === 0) return NaN
  const i = Math.min(n - 1, Math.max(0, Math.round(logical)))
  const inside = logical >= -0.5 && logical <= n - 0.5
  const span = inside && i < n - 1 ? candles[i + 1].time - candles[i].time : intervalSec
  return candles[i].time + (logical - i + 0.5) * span
}

/** 시각 → 시간축 자리(봉 번호, 소수). logicalToTime 의 역. */
export function timeToLogical(candles: Candle[], intervalSec: number, time: number): number {
  const n = candles.length
  if (n === 0) return NaN
  if (time < candles[0].time) return -0.5 + (time - candles[0].time) / intervalSec
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (candles[mid].time <= time) lo = mid
    else hi = mid - 1
  }
  const span = lo < n - 1 ? candles[lo + 1].time - candles[lo].time : intervalSec
  return lo - 0.5 + (time - candles[lo].time) / span
}
