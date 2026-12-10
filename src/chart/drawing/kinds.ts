import type { DrawingKind } from '../../lib/drawings'

/**
 * 그림 종류별 스타일 항목 — 선택 도구 막대와 그림 설정 창이 같은 표로 어떤 항목(채움·글자)을 보일지 정한다.
 */
const FILL_KINDS: Record<DrawingKind, true | undefined> = {
  rectangle: true, ellipse: true, triangle: true, parallelChannel: true,
  fibRetracement: true, priceRange: true, dateRange: true, datePriceRange: true,
  longPosition: true, shortPosition: true,
  regressionTrend: true, pitchfork: true, note: true,
  trend: undefined, ray: undefined, infoLine: undefined, extended: undefined,
  trendAngle: undefined, horizontal: undefined, horizontalRay: undefined,
  vertical: undefined, crossLine: undefined, brush: undefined, text: undefined,
  arrowLine: undefined, arrowMarkUp: undefined, arrowMarkDown: undefined,
  fibExtension: undefined, fibTimeZone: undefined, fixedRangeVolumeProfile: undefined,
  disjointChannel: true, flatTopBottom: true, schiffPitchfork: true, modifiedSchiffPitchfork: true,
  insidePitchfork: true, pitchfan: true, gannBox: true, gannSquareFixed: true,
  rotatedRectangle: true, circle: true, polyline: true, arc: true,
  fibChannel: undefined, fibTimeTrend: undefined, fibCircles: undefined, fibSpeedFan: undefined,
  fibSpeedArcs: undefined, fibWedge: undefined, fibSpiral: undefined, gannFan: undefined,
  path: undefined, curve: undefined, doubleCurve: undefined,
  xabcd: true, cypher: true, headShoulders: true, trianglePattern: true, projection: true, anchoredVwap: true,
  callout: true, comment: true, signpost: true,
  abcd: undefined, threeDrives: undefined, elliottImpulse: undefined, elliottCorrection: undefined,
  elliottTriangle: undefined, elliottDoubleCombo: undefined, elliottTripleCombo: undefined,
  cyclicLines: undefined, timeCycles: undefined, sineLine: undefined, priceLabel: undefined, priceNote: undefined,
  flagMark: undefined, forecast: undefined, barsPattern: undefined, anchoredVolumeProfile: undefined,
}

/** 채움을 끌 수 있는 그림 — 채움 메뉴에 "채우지 않음"이 붙는다. */
const OPTIONAL_FILL: Record<string, true> = {
  regressionTrend: true, pitchfork: true,
  disjointChannel: true, flatTopBottom: true, schiffPitchfork: true, modifiedSchiffPitchfork: true,
  insidePitchfork: true, pitchfan: true, gannBox: true, gannSquareFixed: true,
  rotatedRectangle: true, circle: true, polyline: true, arc: true,
  xabcd: true, cypher: true, headShoulders: true, trianglePattern: true, projection: true, anchoredVwap: true,
}

const TEXT_KINDS: Record<string, true> = {
  text: true, note: true, arrowMarkUp: true, arrowMarkDown: true, callout: true, comment: true, signpost: true,
}

/** 안쪽을 칠하는 그림인가(채움 색을 고를 수 있다). */
export function drawingHasFill(kind: DrawingKind): boolean {
  return FILL_KINDS[kind] === true
}
/** 채움을 끌 수 있는 그림인가. */
export function fillIsOptional(kind: DrawingKind): boolean {
  return OPTIONAL_FILL[kind] === true
}
/** 글을 적는 그림인가(글자 크기를 고를 수 있다). */
export function drawingHasText(kind: DrawingKind): boolean {
  return TEXT_KINDS[kind] === true
}
