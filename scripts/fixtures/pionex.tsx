import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import { PionexWorkspace } from '../../src/components/PionexView';
import type { PionexController } from '../../src/hooks/usePionex';
import type { OrderRecord } from '../../src/types/pionex';

// Development-only rendered fixture. No API client, real sign-in, or exchange calls.
function Fixture() {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [storageReady, setStorageReady] = useState(true);
  const [failed, setFailed] = useState(false);
  const [filled, setFilled] = useState(false);
  const now = Date.now();
  const controller = {
    user: { uid: 'synthetic-owner', email: 'synthetic@example.invalid' }, authReady: true, busy: false,
    error: failed ? 'Synthetic connection error. Refresh when the backend recovers.' : '', notice: '',
    status: { configured: true, storageReady, mode: 'PAPER', lastVerifiedAt: now,
      liveEnabled: false, liveBlockers: ['LIVE is disabled in this synthetic test fixture.'] },
    wallet: { overview: { fetchedAt: now, data: { totalInUsdt: '1250', totalInBtc: '12.5',
      groups: [{ title: 'Spot', totalInUsdt: '1000' }, { title: 'Bot account', totalInUsdt: '250' }] } },
      spot: { fetchedAt: now, data: [{ coin: 'USDT', free: '1000', frozen: '0', total: '1000' }] } },
    paper: { account: { initialized: true, balances: filled
      ? { USDT: { free: '899.9', frozen: '0' }, BTC: { free: '1', frozen: '0' } }
      : { USDT: { free: '1000', frozen: '0' } } }, navUsdt: filled ? '998.9' : '1000', unpriced: [] },
    symbols: [{ symbol: 'BTC_USDT', base: 'BTC', quote: 'USDT', basePrecision: 4, quotePrecision: 2,
      amountPrecision: 2, minSize: '0.0001', maxSize: '100', minAmount: '5' }],
    orders, quote: { symbol: 'BTC_USDT', timestamp: now, bids: [['99', '1']], asks: [['100', '1']] },
    updatedAt: now, nextCursor: null,
    login: async () => {}, refresh: async () => setFailed(false), verify: async () => {},
    setMode: async () => {}, resetPaper: async () => { setFilled(false); setOrders([]); },
    loadQuote: async () => {}, cancel: async () => {}, loadOrders: async () => {},
    exchangeHistory: async () => ({ orders: [] }),
    preview: async (intent) => ({ token: crypto.randomUUID(), expiresAt: Date.now() + 30000,
      intent, estimatedPrice: '100', estimatedNotional: '100', estimatedFee: '0.1',
      feeBps: '10', available: '1000', warning: 'Synthetic fixture. Virtual funds only; no exchange requests.' }),
    submit: async (preview, key) => {
      const order: OrderRecord = { id: crypto.randomUUID(), clientOrderId: 'paper-fixture', owner: 'synthetic-owner',
        idempotencyKey: key, intent: preview.intent, status: 'FILLED', createdAt: now, updatedAt: now,
        filledSize: '1', filledAmount: '100', reservation: { coin: 'USDT', remaining: '0' }, feeBps: '10',
        fills: [{ id: 'synthetic-fill', price: '100', size: '1', fee: '0.1', feeCoin: 'USDT', timestamp: now }] };
      setOrders([order]); setFilled(true); return order;
    },
  } as PionexController;
  return <main className="max-w-7xl mx-auto p-4 sm:p-6">
    <p className="mb-4 text-sm text-amber-300">SYNTHETIC BROWSER TEST — all values are fixtures. No exchange requests.</p>
    <div className="mb-5 flex gap-3 text-sm text-slate-300">
      <button onClick={() => setStorageReady((v) => !v)}>Toggle database availability</button>
      <button onClick={() => setFailed((v) => !v)}>Toggle connection error</button>
    </div>
    <PionexWorkspace controller={controller} />
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
