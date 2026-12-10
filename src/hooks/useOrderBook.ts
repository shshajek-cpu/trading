import { useEffect, useState } from 'react'
import { subscribeOrderBook, type LiveStatus, type OrderBook } from '../lib/market/live'

/** 호가는 초당 4~10번 온다 — 화면은 이 간격으로만 다시 그린다(마지막에 온 것을 보여 준다). */
const RENDER_MS = 250

interface BookState {
  symbol: string
  book: OrderBook | null
  status: LiveStatus
}

/**
 * 한 종목의 호가창(상위 단계). 위젯이 열려 있는 동안만 웹소켓을 붙인다.
 * 종목을 바꾸면 옛 종목 호가를 보여 주지 않는다 — 새 호가가 올 때까지 book 은 null.
 */
export function useOrderBook(symbol: string): { book: OrderBook | null; status: LiveStatus } {
  const [state, setState] = useState<BookState>({ symbol, book: null, status: 'idle' })

  useEffect(() => {
    let latest: OrderBook | null = null
    let status: LiveStatus = 'connecting'
    let timer = 0
    let shownAt = 0
    const flush = () => {
      timer = 0
      shownAt = performance.now()
      setState({ symbol, book: latest, status })
    }
    const schedule = () => {
      if (timer) return
      timer = window.setTimeout(flush, Math.max(0, shownAt + RENDER_MS - performance.now()))
    }
    const stop = subscribeOrderBook(
      symbol,
      (book) => {
        latest = book
        schedule()
      },
      (next) => {
        status = next
        schedule()
      },
    )
    return () => {
      stop()
      window.clearTimeout(timer)
    }
  }, [symbol])

  // 종목을 막 바꿨으면 아직 옛 종목의 상태다 — 비워서 돌려준다.
  return state.symbol === symbol ? { book: state.book, status: state.status } : { book: null, status: 'connecting' }
}
