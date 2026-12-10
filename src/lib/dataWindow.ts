import { createLiveStore } from './liveStore'

/**
 * 데이터 창이 보여 줄 값 — 활성 칸(ChartCell)이 십자선이 가리키는 봉(없으면 마지막 봉)의 값을 여기에 올리고,
 * 데이터 창 위젯만 구독한다. 십자선을 옮길 때마다 바뀌므로 App 상태를 거치지 않는다.
 */
export interface DataWindowEntry {
  label: string
  text: string
  /** 값 글자색(지표 선 색·등락 색). 없으면 기본 글자색. */
  color?: string
}

export interface DataWindowSection {
  title: string
  entries: DataWindowEntry[]
}

export interface DataWindowData {
  /** 종목 이름 · 주기. */
  title: string
  /** 십자선이 봉 위에 있는가 — 아니면 마지막 봉의 값이다. */
  hovering: boolean
  sections: DataWindowSection[]
}

export const dataWindowStore = createLiveStore<DataWindowData | null>(null)
