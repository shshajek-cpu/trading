import { useMemo } from 'react'
import { useOrderBook } from '../../hooks/useOrderBook'
import { supportsOrderBook } from '../../lib/market/ids'
import { displaySymbol, priceDecimals, type SymbolInfo } from '../../lib/symbols'
import { formatPrice } from '../../chart/format'
import './widgets.css'

interface OrderBookWidgetProps {
  symbol: string
  infos: SymbolInfo[]
  /** 가격을 누르면 — 주문창에 그 가격을 지정가로 채운다. 없으면(모의거래가 안 되는 종목) 줄을 누를 수 없다. */
  onPickPrice?: (price: number) => void
  /** panel = 데스크톱 위젯 페이지(높이를 채운다), page = 폰 시트(정해진 단계 수). */
  variant: 'panel' | 'page'
}

/** 한쪽에 보일 단계 수. 폰은 줄이 커서 덜 보인다. */
const LEVELS = { panel: 14, page: 5 }

interface Level {
  price: number
  qty: number
  /** 가장 좋은 가격부터 이 단계까지의 잔량 합. */
  total: number
}

function withTotals(rows: [number, number][], count: number): Level[] {
  const out: Level[] = []
  let total = 0
  for (const [price, qty] of rows.slice(0, count)) {
    total += qty
    out.push({ price, qty, total })
  }
  return out
}

/** 잔량 — 종목마다 크기가 크게 달라(0.0001 BTC ~ 수백만 DOGE) 자릿수를 크기에 맞춘다. */
function formatQty(q: number): string {
  if (q >= 1e6) return `${(q / 1e6).toFixed(2)}M`
  if (q >= 1e4) return `${(q / 1e3).toFixed(1)}K`
  if (q >= 100) return q.toFixed(1)
  if (q >= 1) return q.toFixed(3)
  if (q >= 0.001) return q.toFixed(4)
  return q.toFixed(6)
}

export function OrderBookWidget({ symbol, infos, onPickPrice, variant }: OrderBookWidgetProps) {
  const supported = supportsOrderBook(symbol)
  const { book, status } = useOrderBook(symbol)
  const levels = LEVELS[variant]
  const decimals = priceDecimals(symbol, infos)

  const view = useMemo(() => {
    if (!book || book.bids.length === 0 || book.asks.length === 0) return null
    const asks = withTotals(book.asks, levels)
    const bids = withTotals(book.bids, levels)
    const askTotal = asks[asks.length - 1].total
    const bidTotal = bids[bids.length - 1].total
    const bestAsk = asks[0].price
    const bestBid = bids[0].price
    return {
      asks,
      bids,
      // 막대는 두 쪽이 같은 눈금을 쓴다 — 어느 쪽이 두꺼운지 한눈에 보이게.
      scale: Math.max(askTotal, bidTotal) || 1,
      spread: bestAsk - bestBid,
      spreadPct: bestBid > 0 ? ((bestAsk - bestBid) / bestBid) * 100 : 0,
      mid: (bestAsk + bestBid) / 2,
      bidShare: bidTotal + askTotal > 0 ? (bidTotal / (bidTotal + askTotal)) * 100 : 50,
    }
  }, [book, levels])

  const row = (side: 'ask' | 'bid', level: Level, scale: number) => {
    const content = (
      <>
        <span className="ob-bar" style={{ width: `${Math.min(100, (level.total / scale) * 100)}%` }} aria-hidden="true" />
        <span className="ob-price">{formatPrice(level.price, decimals)}</span>
        <span className="ob-qty">{formatQty(level.qty)}</span>
        <span className="ob-total">{formatQty(level.total)}</span>
      </>
    )
    return onPickPrice ? (
      <button
        key={level.price}
        type="button"
        className={`ob-row ${side}`}
        aria-label={`${side === 'ask' ? '매도' : '매수'} 호가 ${formatPrice(level.price, decimals)} 를 주문 가격으로`}
        onClick={() => onPickPrice(level.price)}
      >
        {content}
      </button>
    ) : (
      <div key={level.price} className={`ob-row ${side}`}>
        {content}
      </div>
    )
  }

  return (
    <section className={`ob ob-${variant}`}>
      <header className="wl-head">
        <span className="wl-title">호가</span>
        <span className="ob-symbol">{displaySymbol(symbol, infos)}</span>
        {supported && <span className={`ob-dot ${status === 'open' ? 'ok' : status === 'connecting' ? 'warn' : 'bad'}`} aria-hidden="true" />}
      </header>
      {!supported ? (
        <p className="ob-empty">이 종목은 호가를 제공하지 않습니다.</p>
      ) : !view ? (
        <p className="ob-empty">{status === 'closed' ? '호가를 받지 못했습니다. 다시 연결하는 중입니다.' : '호가를 불러오는 중'}</p>
      ) : (
        <>
          <div className="ob-cols" aria-hidden="true">
            <span>가격</span>
            <span>수량</span>
            <span>누적</span>
          </div>
          {/* 매도는 좋은 가격(가장 낮은)이 가운데 줄 바로 위에 오게 아래에서부터 쌓는다 — 높이가 모자라면 먼 호가가 잘린다. */}
          <div className="ob-side asks">{view.asks.map((level) => row('ask', level, view.scale))}</div>
          <div className="ob-mid">
            <span className="ob-mid-price">{formatPrice(view.mid, decimals)}</span>
            <span className="ob-mid-spread">
              스프레드 {formatPrice(view.spread, decimals)} ({view.spreadPct.toFixed(3)}%)
            </span>
          </div>
          <div className="ob-side bids">{view.bids.map((level) => row('bid', level, view.scale))}</div>
          <div className="ob-ratio" role="img" aria-label={`보이는 호가의 매수 잔량 ${view.bidShare.toFixed(0)}%, 매도 잔량 ${(100 - view.bidShare).toFixed(0)}%`}>
            <span className="ob-ratio-bid" style={{ width: `${view.bidShare}%` }}>
              매수 {view.bidShare.toFixed(0)}%
            </span>
            <span className="ob-ratio-ask">매도 {(100 - view.bidShare).toFixed(0)}%</span>
          </div>
        </>
      )}
    </section>
  )
}
