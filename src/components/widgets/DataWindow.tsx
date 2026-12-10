import { dataWindowStore } from '../../lib/dataWindow'
import { useLiveStore } from '../../lib/liveStore'
import './widgets.css'

/**
 * 데이터 창 — 활성 칸에서 십자선이 가리키는 봉의 값(시각·시고저종·변동·거래량·모든 지표 값)을 한 표로 보여 준다.
 * 범례는 접어 두거나 좁아 잘려도, 여기서는 모든 값을 한 번에 읽을 수 있다. 값은 활성 칸이 올려 준다(lib/dataWindow).
 */
export function DataWindow() {
  const data = useLiveStore(dataWindowStore)
  return (
    <section className="dw">
      <header className="wl-head">
        <span className="wl-title">데이터 창</span>
        {data && <span className="dw-mode">{data.hovering ? '십자선 위치' : '마지막 봉'}</span>}
      </header>
      {!data ? (
        <p className="dw-empty">차트를 불러오는 중</p>
      ) : (
        <div className="dw-body">
          <p className="dw-symbol">{data.title}</p>
          {data.sections.map((section, s) => (
            <div className="dw-section" key={`${section.title}-${s}`}>
              <h3 className="dw-section-title">{section.title}</h3>
              <dl className="dw-list">
                {section.entries.map((entry, i) => (
                  <div className="dw-row" key={`${entry.label}-${i}`}>
                    <dt>{entry.label}</dt>
                    <dd style={entry.color ? { color: entry.color } : undefined}>{entry.text}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
          {!data.hovering && <p className="dw-hint">차트 위로 커서를 옮기면 그 봉의 값을 보여 줍니다.</p>}
        </div>
      )}
    </section>
  )
}
