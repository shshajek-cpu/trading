import { useEffect, useState } from 'react'
import { Dialog } from './ui/Dialog'
import { DRAWING_LABELS, type Drawing, type DrawingPoint, type DrawingStyle } from '../lib/drawings'
import { withAlpha } from '../lib/theme'
import { zoneOffsetMs, zonedToEpoch } from '../lib/timezone'
import { drawingHasFill, drawingHasText, fillIsOptional } from '../chart/drawing/kinds'
import { fibDefaultLevels, fibLevelsOf } from '../chart/drawing/studies'
import './drawingSettings.css'

interface DrawingSettingsDialogProps {
  /** 설정할 그림. null 이면 닫혀 있다. */
  drawing: Drawing | null
  /** 차트 시간대 — 좌표 탭의 날짜·시각을 이 시간대의 벽시계로 보여 준다. */
  timezone: string
  /** 종목 가격 소수 자릿수 — 가격 칸의 증감 단위. */
  pricePrecision: number
  onUpdate: (id: string, patch: Partial<Omit<Drawing, 'id'>>, opts?: { history?: boolean }) => void
  onClose: () => void
}

type Tab = 'style' | 'coords' | 'levels'

const WIDTHS: DrawingStyle['lineWidth'][] = [1, 2, 3, 4]
const LINE_STYLES: { id: DrawingStyle['lineStyle']; label: string }[] = [
  { id: 'solid', label: '실선' },
  { id: 'dashed', label: '파선' },
  { id: 'dotted', label: '점선' },
]
const FONT_SIZES = [10, 12, 13, 14, 16, 18, 20, 24, 28, 32]
/** 좌표를 하나씩 고칠 수 있는 점 수의 한도 — 브러시·긴 경로는 점이 수십~수백 개다. */
const MAX_COORD_POINTS = 8
/** 직접 넣는 피보나치 레벨의 범위와 개수 한도. */
const LEVEL_MIN = -10
const LEVEL_MAX = 20
const MAX_LEVELS = 24
const DEFAULT_FILL_ALPHA = 0.2

/** `rgba(r, g, b, a)`·`#rrggbb` → 색 입력칸이 받는 `#rrggbb` 와 투명도. 못 읽으면 null. */
function parseColor(value: string | undefined): { hex: string; alpha: number } | null {
  if (!value) return null
  const hex = /^#([0-9a-f]{6})$/i.exec(value.trim())
  if (hex) return { hex: `#${hex[1].toLowerCase()}`, alpha: 1 }
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value.trim())
  if (!rgba) return null
  const channel = (v: string) => Math.min(255, Number(v)).toString(16).padStart(2, '0')
  return { hex: `#${channel(rgba[1])}${channel(rgba[2])}${channel(rgba[3])}`, alpha: rgba[4] === undefined ? 1 : Number(rgba[4]) }
}

/** unix 초 → 시간대 tz 의 벽시계 날짜·시각 문자열(입력칸 값). */
function wallClock(epochSec: number, tz: string): { date: string; time: string } {
  const ms = epochSec * 1000
  const iso = new Date(ms + zoneOffsetMs(ms, tz)).toISOString()
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) }
}

function sameShape(a: Drawing, b: Drawing): boolean {
  return JSON.stringify([a.style, a.points]) === JSON.stringify([b.style, b.points])
}

/**
 * 그림 설정: 스타일(색·굵기·선 종류·채움·글자 크기) · 좌표(점마다 가격·날짜·시각) · 레벨(피보나치).
 * 지표 설정 창처럼 바꾸는 즉시 차트에 보이고, 취소하면 연 순간의 모양으로 되돌린다. 확인하면 되돌리기 이력에 한 번만 남는다.
 */
export function DrawingSettingsDialog({ drawing, timezone, pricePrecision, onUpdate, onClose }: DrawingSettingsDialogProps) {
  // 연 순간의 그림(취소 때 되돌린다)과 탭. 다른 그림을 열면 새로 잡는다(렌더 중 파생 상태 갱신).
  const openId = drawing?.id ?? null
  const [session, setSession] = useState<{ id: string | null; original: Drawing | null; tab: Tab }>({
    id: openId,
    original: drawing,
    tab: 'style',
  })
  if (session.id !== openId) setSession({ id: openId, original: drawing, tab: 'style' })
  const [levelDraft, setLevelDraft] = useState('')

  if (!drawing) return null
  const s = drawing.style
  const original = session.original
  const defaultLevels = fibDefaultLevels(drawing.kind)
  const coordsEditable = drawing.kind !== 'brush' && drawing.points.length <= MAX_COORD_POINTS
  const tab: Tab = session.tab === 'levels' && !defaultLevels ? 'style' : session.tab
  const setTab = (next: Tab) => setSession((prev) => ({ ...prev, tab: next }))

  /** 미리보기 — 되돌리기 이력에는 담지 않는다. */
  const preview = (patch: Partial<Pick<Drawing, 'style' | 'points'>>) => onUpdate(drawing.id, patch, { history: false })
  const setStyle = (patch: Partial<DrawingStyle>) => preview({ style: { ...s, ...patch } })
  // 점은 옮겼을 때만 넣는다 — 점을 넣으면 그 선의 알림이 '방금 옮긴 선'으로 다시 걸린다.
  const pointsMoved = original !== null && JSON.stringify(original.points) !== JSON.stringify(drawing.points)
  const restore = () => {
    if (original) preview(pointsMoved ? { style: original.style, points: original.points } : { style: original.style })
  }
  const cancel = () => {
    restore()
    onClose()
  }
  const confirm = () => {
    // 연 순간으로 되돌린 뒤 지금 모양을 한 번에 넣는다 — 실행 취소 한 번이면 설정 창을 열기 전으로 돌아간다.
    if (original && !sameShape(original, drawing)) {
      const { style, points } = drawing
      restore()
      onUpdate(drawing.id, pointsMoved ? { style, points } : { style })
    }
    onClose()
  }

  const line = parseColor(s.color)
  const fill = parseColor(s.fillColor)
  const hasFill = drawingHasFill(drawing.kind)
  const optionalFill = fillIsOptional(drawing.kind)

  const setPoint = (index: number, patch: Partial<DrawingPoint>) =>
    preview({ points: drawing.points.map((p, i) => (i === index ? { ...p, ...patch } : p)) })

  // 레벨: 기본 표와 지금 고른 레벨을 합쳐 보여 주고, 체크한 것만 그린다.
  const activeLevels = defaultLevels ? fibLevelsOf(drawing) : []
  const levelRows = defaultLevels ? [...new Set([...defaultLevels, ...activeLevels])].sort((a, b) => a - b) : []
  const setLevels = (next: number[]) => {
    const sorted = [...new Set(next)].sort((a, b) => a - b)
    const isDefault = defaultLevels !== null && sorted.length === defaultLevels.length && sorted.every((v, i) => v === defaultLevels[i])
    // 기본 표와 같으면 따로 적어 두지 않는다 — 저장본이 작고, 기본 표가 바뀌면 따라간다.
    setStyle({ fibLevels: isDefault ? undefined : sorted })
  }
  const draftValue = Number(levelDraft)
  const draftValid =
    levelDraft.trim() !== '' &&
    Number.isFinite(draftValue) &&
    draftValue >= LEVEL_MIN &&
    draftValue <= LEVEL_MAX &&
    !activeLevels.includes(draftValue) &&
    activeLevels.length < MAX_LEVELS
  const addLevel = () => {
    if (!draftValid) return
    setLevels([...activeLevels, draftValue])
    setLevelDraft('')
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: 'style', label: '스타일' },
    { id: 'coords', label: '좌표' },
    ...(defaultLevels ? [{ id: 'levels' as const, label: '레벨' }] : []),
  ]

  return (
    <Dialog
      open
      onClose={cancel}
      title={`${DRAWING_LABELS[drawing.kind]} 설정`}
      width={400}
      footer={
        <>
          <span className="tv-settings-spacer" />
          <button type="button" className="tv-btn" onClick={cancel}>
            취소
          </button>
          <button type="button" className="tv-btn primary" onClick={confirm}>
            확인
          </button>
        </>
      }
      header={
        <div className="seg-tabs" role="tablist" aria-label="그림 설정 탭">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'active' : undefined} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
      }
    >
      <div className="ind-settings ds">
        {tab === 'style' && (
          <>
            <label className="tv-field">
              <span className="tv-field-label">선 색</span>
              <input type="color" className="tv-color" value={line?.hex ?? '#2962ff'} onChange={(e) => setStyle({ color: e.target.value })} />
            </label>
            <label className="tv-field">
              <span className="tv-field-label">선 굵기</span>
              <select
                className="tv-input ind-select"
                value={s.lineWidth}
                onChange={(e) => setStyle({ lineWidth: Number(e.target.value) as DrawingStyle['lineWidth'] })}
              >
                {WIDTHS.map((w) => (
                  <option key={w} value={w}>
                    {w}px
                  </option>
                ))}
              </select>
            </label>
            <label className="tv-field">
              <span className="tv-field-label">선 종류</span>
              <select
                className="tv-input ind-select"
                value={s.lineStyle}
                onChange={(e) => setStyle({ lineStyle: e.target.value as DrawingStyle['lineStyle'] })}
              >
                {LINE_STYLES.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.label}
                  </option>
                ))}
              </select>
            </label>
            {hasFill && optionalFill && (
              <label className="tv-field">
                <span className="tv-field-label">안쪽 채우기</span>
                <input
                  type="checkbox"
                  className="tv-switch"
                  checked={s.fillColor !== undefined}
                  onChange={(e) =>
                    setStyle({ fillColor: e.target.checked ? withAlpha(line?.hex ?? '#2962ff', DEFAULT_FILL_ALPHA) : undefined })
                  }
                />
              </label>
            )}
            {hasFill && (s.fillColor !== undefined || !optionalFill) && (
              <label className="tv-field">
                <span className="tv-field-label">채움 색</span>
                <input
                  type="color"
                  className="tv-color"
                  value={fill?.hex ?? line?.hex ?? '#2962ff'}
                  // 색만 바꾸고 투명도는 그대로 둔다.
                  onChange={(e) => setStyle({ fillColor: withAlpha(e.target.value, fill && fill.alpha < 1 ? fill.alpha : DEFAULT_FILL_ALPHA) })}
                />
              </label>
            )}
            {drawingHasText(drawing.kind) && (
              <label className="tv-field">
                <span className="tv-field-label">글자 크기</span>
                <select
                  className="tv-input ind-select"
                  value={s.fontSize ?? 14}
                  onChange={(e) => setStyle({ fontSize: Number(e.target.value) })}
                >
                  {[...new Set([...FONT_SIZES, s.fontSize ?? 14])]
                    .sort((a, b) => a - b)
                    .map((size) => (
                      <option key={size} value={size}>
                        {size}px
                      </option>
                    ))}
                </select>
              </label>
            )}
          </>
        )}

        {tab === 'coords' &&
          (coordsEditable ? (
            drawing.points.map((point, i) => (
              <PointFields
                // 점 수가 바뀌는 그림은 없지만, 취소로 되돌리면 값이 바뀐다 — 그때 입력칸도 따라가게 한다.
                key={i}
                label={drawing.points.length === 1 ? '위치' : `점 ${i + 1}`}
                point={point}
                timezone={timezone}
                priceStep={Math.pow(10, -pricePrecision)}
                onChange={(patch) => setPoint(i, patch)}
              />
            ))
          ) : (
            <p className="ind-settings-empty">점이 많은 그림은 좌표를 직접 넣을 수 없습니다. 차트에서 끌어서 옮기세요.</p>
          ))}

        {tab === 'levels' && defaultLevels && (
          <>
            <div className="ds-levels">
              {levelRows.map((level) => {
                const on = activeLevels.includes(level)
                return (
                  <label key={level} className="ds-level">
                    <input
                      type="checkbox"
                      checked={on}
                      // 레벨이 하나는 남아야 그림이 보인다.
                      disabled={on && activeLevels.length === 1}
                      onChange={(e) => setLevels(e.target.checked ? [...activeLevels, level] : activeLevels.filter((v) => v !== level))}
                    />
                    <span>{level}</span>
                  </label>
                )
              })}
            </div>
            <div className="ds-level-add">
              <input
                type="number"
                inputMode="decimal"
                className={`tv-input${levelDraft.trim() === '' || draftValid ? '' : ' invalid'}`}
                placeholder="레벨 추가 (예: 1.272)"
                aria-label="추가할 레벨"
                step={0.001}
                min={LEVEL_MIN}
                max={LEVEL_MAX}
                value={levelDraft}
                onChange={(e) => setLevelDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return
                  e.preventDefault()
                  addLevel()
                }}
              />
              <button type="button" className="tv-btn" disabled={!draftValid} onClick={addLevel}>
                추가
              </button>
              <button type="button" className="tv-btn" disabled={s.fibLevels === undefined} onClick={() => setStyle({ fibLevels: undefined })}>
                기본값
              </button>
            </div>
            <p className="ds-note">체크한 레벨만 그립니다. 직접 넣은 레벨은 체크를 풀면 목록에서 빠집니다.</p>
          </>
        )}
      </div>
    </Dialog>
  )
}

/**
 * 점 하나의 가격·날짜·시각. 치는 동안에는 글자 그대로 두고, 읽을 수 있는 값이 되면 바로 반영한다.
 * 밖에서 값이 바뀌면(차트에서 끌기·취소) 따라간다 — 치는 중인 칸은 건드리지 않는다.
 */
function PointFields({
  label,
  point,
  timezone,
  priceStep,
  onChange,
}: {
  label: string
  point: DrawingPoint
  timezone: string
  priceStep: number
  onChange: (patch: Partial<DrawingPoint>) => void
}) {
  const [priceText, setPriceText] = useState(String(point.price))
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused) setPriceText(String(point.price))
  }, [point.price, focused])
  const price = Number(priceText)
  const priceValid = priceText.trim() !== '' && Number.isFinite(price) && price > 0
  const wall = wallClock(point.time, timezone)
  const setWall = (date: string, time: string) => {
    const next = zonedToEpoch(date, time, timezone)
    if (next !== null && Number.isFinite(next)) onChange({ time: next })
  }

  return (
    <fieldset className="ds-point">
      <legend>{label}</legend>
      <label className="tv-field">
        <span className="tv-field-label">가격</span>
        <input
          type="number"
          inputMode="decimal"
          className={`tv-input ds-price${priceValid ? '' : ' invalid'}`}
          value={priceText}
          step={priceStep}
          min={0}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            const next = e.target.value
            setPriceText(next)
            const n = Number(next)
            if (next.trim() !== '' && Number.isFinite(n) && n > 0) onChange({ price: n })
          }}
          onBlur={() => {
            setFocused(false)
            if (!priceValid) setPriceText(String(point.price))
          }}
        />
      </label>
      <label className="tv-field">
        <span className="tv-field-label">날짜</span>
        <input type="date" className="tv-input ds-date" value={wall.date} onChange={(e) => e.target.value && setWall(e.target.value, wall.time)} />
      </label>
      <label className="tv-field">
        <span className="tv-field-label">시각</span>
        <input type="time" className="tv-input ds-date" value={wall.time} onChange={(e) => e.target.value && setWall(wall.date, e.target.value)} />
      </label>
    </fieldset>
  )
}
