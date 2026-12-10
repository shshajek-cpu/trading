import { createLiveStore } from './liveStore'

/**
 * 설정 창을 열어 둔 그림의 id(닫혀 있으면 null). 선택 도구 막대(차트 안)와 우클릭 메뉴(App)가 같은 창을 열게 하는 신호다 —
 * 도구 막대에서 App 까지 콜백을 네 단계 내려보내는 대신 App 이 이 값을 구독한다.
 */
export const drawingSettingsStore = createLiveStore<string | null>(null)

export function openDrawingSettings(id: string): void {
  drawingSettingsStore.set(id)
}

export function closeDrawingSettings(): void {
  drawingSettingsStore.set(null)
}
