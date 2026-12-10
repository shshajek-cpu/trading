import type { Candle } from '../lib/market/types'

/** 진행 중인 봉 하나와, 그 봉의 종목·주기(candleKey). 종목을 바꾼 직후 늦게 온 옛 종목 봉을 걸러 내는 데 쓴다. */
export interface LiveBar {
  key: string
  candle: Candle
}

/**
 * 실시간 봉을 React 상태를 거치지 않고 차트에 바로 넘기는 통로.
 * ChartCell 이 틱을 모아 한 프레임에 한 번 push 하고, Chart 가 구독해 시리즈의 끝 봉만 고친다.
 * 범례·지표·그리기 오버레이가 읽는 React 상태는 ChartCell 이 따로, 더 드물게 올린다.
 */
export interface LiveFeed {
  push(bar: LiveBar): void
  subscribe(listener: (bar: LiveBar) => void): () => void
}

export function createLiveFeed(): LiveFeed {
  const listeners = new Set<(bar: LiveBar) => void>()
  return {
    push(bar) {
      for (const listener of listeners) listener(bar)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
