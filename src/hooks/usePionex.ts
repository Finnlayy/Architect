import { useCallback, useEffect, useRef, useState } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, type User } from 'firebase/auth';
import { auth } from '../services/firebase';
import { pionexRequest, PionexApiError } from '../services/pionexApi';
import type { DepthQuote, OrderIntent, OrderPreview, OrderRecord, PaperAccount, PionexMode, PionexStatus, SymbolRule, WalletResponse } from '../types/pionex';

export interface PaperResponse { account: PaperAccount | null; navUsdt: string | null; unpriced: string[] }
export interface ExchangeHistory { orders: {
  orderId: string; symbol: string; side: string; type: string; status: string; filledSize: string; filledAmount: string;
}[] }
export function usePionex() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [status, setStatus] = useState<PionexStatus | null>(null);
  const [wallet, setWallet] = useState<WalletResponse | null>(null);
  const [paper, setPaper] = useState<PaperResponse | null>(null);
  const [symbols, setSymbols] = useState<SymbolRule[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [quote, setQuote] = useState<DepthQuote | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const lock = useRef(false);
  const epoch = useRef(0);
  const refreshInProgress = useRef(false);
  useEffect(() => onAuthStateChanged(auth, (next) => {
    epoch.current++;
    setUser(next); setAuthReady(true);
    setStatus(null); setWallet(null); setPaper(null); setOrders([]); setSymbols([]); setQuote(null);
    setUpdatedAt(null); setError(''); setNotice('');
  }), []);
  const refresh = useCallback(async () => {
    if (!auth.currentUser || refreshInProgress.current) return;
    const generation = epoch.current;
    refreshInProgress.current = true;
    try {
      const current = await pionexRequest<PionexStatus>('/status');
      if (generation !== epoch.current) return;
      setStatus(current);
      const [real, virtual, pairs, history] = await Promise.allSettled([
        pionexRequest<WalletResponse>('/wallet'),
        pionexRequest<PaperResponse>('/paper/account'),
        pionexRequest<SymbolRule[]>('/symbols'),
        pionexRequest<{ orders: OrderRecord[]; nextCursor: string | null }>(`/orders?mode=${current.mode}`),
      ]);
      if (generation !== epoch.current) return;
      // Clear failed private reads, rather than leave stale values looking current.
      setWallet(real.status === 'fulfilled' ? real.value : null);
      setPaper(virtual.status === 'fulfilled' ? virtual.value : null);
      setSymbols(pairs.status === 'fulfilled' ? pairs.value : []);
      setOrders(history.status === 'fulfilled' ? history.value.orders : []);
      setNextCursor(history.status === 'fulfilled' ? history.value.nextCursor : null);
      setUpdatedAt(Date.now());
      const failures = [real, virtual, pairs, history].filter((r) => r.status === 'rejected');
      setError(failures.length ? 'Some information is unavailable. Check connection and PostgreSQL setup, then refresh.' : '');
    } catch (err) {
      if (generation !== epoch.current) return;
      setStatus(null); setWallet(null); setPaper(null); setOrders([]); setUpdatedAt(null);
      setError(err instanceof Error ? err.message : 'Trading connection unavailable.');
    } finally { refreshInProgress.current = false; }
  }, []);
  useEffect(() => {
    if (!user) return;
    void refresh();
    // No background network requests when the page is unmounted; matching stays on the server.
    const timer = setInterval(() => { if (!lock.current) void refresh(); }, 15000);
    return () => clearInterval(timer);
  }, [user, refresh]);
  const run = useCallback(async <T,>(fn: () => Promise<T>, success = ''): Promise<T> => {
    if (lock.current) throw new PionexApiError('An action is already in progress.', 'BUSY');
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const value = await fn();
      setNotice(success);
      return value;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Trading operation unavailable.');
      throw err;
    } finally { lock.current = false; setBusy(false); }
  }, []);
  return {
    user, authReady, busy, error, notice, status, wallet, paper, symbols, orders, quote, updatedAt, nextCursor,
    refresh,
    login: () => run(async () => { await signInWithPopup(auth, new GoogleAuthProvider()); }),
    verify: () => run(async () => {
      await pionexRequest('/connection/verify', {}); await refresh();
    }, 'Authenticated reading verified. Trading permission was not probed.'),
    setMode: (mode: PionexMode) => run(async () => {
      const value = await pionexRequest<PionexStatus>('/execution-mode', { mode, confirmed: true });
      setStatus(value); setQuote(null); await refresh();
    }),
    resetPaper: (balances: Record<string, string>) => run(async () => {
      await pionexRequest('/paper/reset', { confirmed: true, balances }); await refresh();
    }, 'Virtual balances reset. Real wallet funds were not changed.'),
    loadQuote: (symbol: string) => run(async () => {
      const value = await pionexRequest<DepthQuote>(`/quote?symbol=${encodeURIComponent(symbol)}`);
      setQuote(value); return value;
    }),
    preview: (intent: OrderIntent) => run(() => pionexRequest<OrderPreview>('/orders/preview', intent)),
    submit: (preview: OrderPreview, idempotencyKey: string) => run(async () => {
      const order = await pionexRequest<OrderRecord>('/orders', { intent: preview.intent, token: preview.token, idempotencyKey });
      await refresh(); return order;
    }),
    cancel: (id: string) => run(async () => {
      await pionexRequest(`/orders/${encodeURIComponent(id)}/cancel`, { confirmed: true }); await refresh();
    }, 'Cancellation requested. Exchange cancellation/fill status may still need reconciliation.'),
    loadOrders: (mode: PionexMode, cursor?: string) => run(async () => {
      const result = await pionexRequest<{ orders: OrderRecord[]; nextCursor: string | null }>(
        `/orders?mode=${mode}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      setOrders((previous) => cursor ? [...previous, ...result.orders] : result.orders);
      setNextCursor(result.nextCursor);
    }),
    exchangeHistory: (symbol: string, state: 'open' | 'all', endTime?: string) => run(() =>
      pionexRequest<ExchangeHistory>(`/exchange/orders?symbol=${encodeURIComponent(symbol)}&state=${state}`
        + (endTime ? `&endTime=${endTime}` : ''))),
  };
}
export type PionexController = ReturnType<typeof usePionex>;
