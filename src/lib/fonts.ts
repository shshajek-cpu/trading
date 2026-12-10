import { useSyncExternalStore } from 'react'

/**
 * 글꼴. UI(CSS 의 --tv-font — styles/tokens.css 와 맞춘다)와 차트 캔버스가 같은 목록을 쓴다.
 * 'Pretendard Tabular' 는 프리텐다드에 고정폭 숫자를 기본으로 켠 얼굴이다(styles/fonts.css).
 */
const FALLBACK_FONT =
  "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"
const PRETENDARD_FONT = `'Pretendard Tabular', 'Pretendard Variable', Pretendard, ${FALLBACK_FONT}`

/** 차트 축·십자선 라벨·그리기 글자에 늘 나오는 글자 — 이 글자가 든 조각을 먼저 받아 둔다. */
const CHART_GLYPHS = "0123456789 .,:%+-/'()ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz일월화수목금토년오전후"

let ready = false
let version = 0
const listeners = new Set<() => void>()

function bump(): void {
  version++
  for (const listener of listeners) listener()
}

/**
 * 캔버스에 쓸 글꼴 목록(ctx.font·차트 fontFamily 에 넣는다).
 * 캔버스는 글꼴이 늦게 와도 저절로 다시 그리지 않고, lightweight-charts 는 글자 폭을 글꼴 문자열별로 기억해 둔다.
 * 그래서 프리텐다드를 받기 전에는 기본 글꼴 목록만 돌려주고, 받은 뒤에 문자열을 바꾼다 — 차트가 폭을 새로 잰다.
 */
export function canvasFont(): string {
  return ready ? PRETENDARD_FONT : FALLBACK_FONT
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getVersion(): number {
  return version
}

/** 글꼴(또는 글자 조각)이 새로 올 때마다 바뀌는 수. 캔버스에 글자를 그리는 쪽이 이 값에 맞춰 다시 그린다. */
export function useFontVersion(): number {
  return useSyncExternalStore(subscribe, getVersion, getVersion)
}

/** 차트에 쓰는 글자 조각을 미리 받는다. 앱을 켤 때 한 번 부른다. 받지 못하면(오프라인) 기본 글꼴로 남는다. */
export function loadFonts(): void {
  if (typeof document === 'undefined' || !document.fonts?.load) return
  Promise.all([
    document.fonts.load("12px 'Pretendard Tabular'", '0123456789'),
    document.fonts.load("12px 'Pretendard Variable'", CHART_GLYPHS),
  ])
    .then((faces) => {
      if (faces.some((list) => list.length === 0)) return
      ready = true
      bump()
    })
    .catch(() => {
      /* 글꼴을 못 받았다 — 기본 글꼴로 그린다 */
    })
  // 나중에 온 조각(종목 이름·그리기 글자의 한글)도 캔버스에 다시 그리게 한다.
  document.fonts.addEventListener('loadingdone', () => {
    if (ready) bump()
  })
}
