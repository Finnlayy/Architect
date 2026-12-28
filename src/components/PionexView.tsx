import React, { useEffect, useRef, useState } from 'react';
import { LockKeyhole, RefreshCw, ShieldCheck, Wallet, ArrowRight } from 'lucide-react';
import { usePionex, type ExchangeHistory, type PionexController } from '../hooks/usePionex';
import type { OrderIntent, OrderPreview, SpotBalance } from '../types/pionex';
import { PionexApiError } from '../services/pionexApi';

const control = 'w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 disabled:opacity-50';
const button = 'inline-flex items-center justify-center gap-2 rounded-md border border-slate-600 px-3 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 disabled:opacity-50 disabled:cursor-not-allowed';
const primary = `${button} border-amber-500 bg-amber-500 text-slate-950 hover:bg-amber-400`;
const format = (value: string | null | undefined, digits = 8) => value == null ? 'Unavailable'
  : Number(value).toLocaleString(undefined, { maximumFractionDigits: digits });
const time = (value: number | null | undefined) => value ? new Date(value).toLocaleTimeString() : 'Not refreshed';
function Balances({ balances }: { balances: SpotBalance[] | null | undefined }) {
  return !balances ? <p className="text-sm text-slate-400 py-4">Balance data unavailable. Verify your connection and refresh.</p>
    : balances.length === 0 ? <p className="text-sm text-slate-400 py-4">No balances were returned.</p>
      : <div className="overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <caption className="sr-only">Coin balances: available, reserved, and total</caption>
          <thead className="text-slate-400 text-xs text-right"><tr>
            <th scope="col" className="py-3 text-left">Coin</th><th scope="col">Available</th><th scope="col">Reserved</th><th scope="col">Total</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-800">{balances.map((b) => <tr key={b.coin}>
            <th scope="row" className="py-3 text-left font-medium">{b.coin}</th>
            <td className="text-right pl-3">{format(b.free)}</td><td className="text-right pl-3">{format(b.frozen)}</td>
            <td className="text-right pl-3">{format(b.total)}</td>
          </tr>)}</tbody>
        </table>
      </div>;
}

export function PionexWorkspace({ controller: c }: { controller: PionexController }) {
  const [symbol, setSymbol] = useState('BTC_USDT');
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [type, setType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [quantity, setQuantity] = useState('');
  const [price, setPrice] = useState('');
  const [ioc, setIoc] = useState(false);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [localError, setLocalError] = useState('');
  const [seed, setSeed] = useState('USDT=1000');
  const [history, setHistory] = useState<ExchangeHistory | null>(null);
  const [historyEnd, setHistoryEnd] = useState('');
  const [clock, setClock] = useState(Date.now);
  const key = useRef('');
  const mode = c.status?.mode || 'PAPER';
  const rule = c.symbols.find((r) => r.symbol === symbol);
  const marketBuy = type === 'MARKET' && side === 'BUY';
  const storageReady = c.status?.storageReady === true;
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!attempted) { setPreview(null); setConfirmed(false); }
  }, [symbol, side, type, quantity, price, ioc, mode, attempted]);
  useEffect(() => {
    if (c.symbols.length && !c.symbols.some((s) => s.symbol === symbol)) setSymbol(c.symbols[0].symbol);
  }, [c.symbols, symbol]);
  const invoke = (fn: () => Promise<unknown>) => {
    setLocalError('');
    void fn().catch((err) => setLocalError(err instanceof Error ? err.message : 'Operation failed.'));
  };
  const getPreview = async () => {
    const intent: OrderIntent = { mode, symbol, side, type,
      ...(marketBuy ? { amount: quantity } : { size: quantity }),
      ...(type === 'LIMIT' ? { price, IOC: ioc } : {}) };
    const value = await c.preview(intent);
    key.current = crypto.randomUUID();
    setPreview(value); setConfirmed(false); setAttempted(false);
  };
  const submit = async () => {
    if (!preview || !confirmed) return;
    setAttempted(true);
    try {
      await c.submit(preview, key.current);
      setAttempted(false); setPreview(null); setConfirmed(false);
    } catch (err) {
      // Keep the same key for retries when a dispatched request may have been accepted.
      if (err instanceof PionexApiError && err.status >= 400 && err.status < 500) setAttempted(false);
      throw err;
    }
  };
  const reset = async () => {
    const balances: Record<string, string> = {};
    for (const line of seed.split(/\n|,/).map((v) => v.trim()).filter(Boolean)) {
      const match = /^([A-Z0-9]{2,20})=(\d+(?:\.\d+)?)$/.exec(line);
      if (!match || Object.hasOwn(balances, match[1])) throw new Error('Use one unique COIN=amount per line, for example USDT=1000.');
      balances[match[1]] = match[2];
    }
    if (!window.confirm('Reset this PAPER account to the listed virtual balances and cancel its open PAPER orders? Real funds will not change.')) return;
    await c.resetPaper(balances); setPreview(null); setAttempted(false);
  };
  const viewBalance = c.paper?.account?.balances;
  const paperBalances: SpotBalance[] | null = viewBalance ? Object.entries(viewBalance).map(([coin, b]) => ({
    coin, free: b.free, frozen: b.frozen,
    // Only presentation; all ledger arithmetic is performed with server-side decimals.
    total: String(Number(b.free) + Number(b.frozen)),
  })) : null;
  const seconds = preview ? Math.max(0, Math.ceil((preview.expiresAt - clock) / 1000)) : 0;

  return <section aria-label="Pionex wallet and trading" className="space-y-6 text-slate-200">
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-5">
      <div>
        <h1 className="text-2xl font-semibold text-slate-100">Pionex Wallet &amp; Trading</h1>
        <p className="mt-2 text-sm text-slate-400 max-w-2xl">Your exchange wallet and an independent paper account. Spot trading only; no withdrawals, transfers, leverage, or automatic Swarm orders.</p>
      </div>
      {c.user && <button className={button} disabled={c.busy} onClick={() => invoke(c.refresh)}>
        <RefreshCw className="h-4 w-4" aria-hidden="true" />Refresh
      </button>}
    </div>
    {(localError || c.error) && <div role="alert" className="rounded-md border border-rose-800 bg-rose-950/30 p-3 text-sm text-rose-200">{localError || c.error}</div>}
    {c.notice && <p role="status" className="text-sm text-emerald-300">{c.notice}</p>}
    {!c.authReady && <p role="status" className="py-8 text-slate-400">Checking your sign-in…</p>}
    {c.authReady && !c.user && <div className="py-10 max-w-xl">
      <LockKeyhole className="mb-4 h-7 w-7 text-amber-400" aria-hidden="true" />
      <h2 className="text-lg font-medium text-slate-100">Sign in to access your Pionex wallet</h2>
      <p className="mt-3 text-sm leading-relaxed text-slate-400">Private balances and order controls are restricted to the configured trading owner. Exchange API keys stay on the backend—never enter them on this page.</p>
      <button className={`${primary} mt-5`} disabled={c.busy} onClick={() => invoke(c.login)}>Sign in with Google</button>
      <p className="mt-4 text-xs text-slate-400">Uses your Firebase sign-in, not a Pionex password. Signing in does not enable live trading.</p>
    </div>}
    {c.user && <>
      <div className="flex flex-wrap justify-between gap-4 text-sm">
        <div className="space-y-1">
          <p className="text-slate-300">{c.user.email || c.user.uid}</p>
          <p className="text-xs text-slate-400 break-all">Trading owner UID: {c.user.uid}</p>
          <p className="text-slate-400">Keys: {c.status ? c.status.configured ? 'Configured' : 'Missing' : 'Unavailable'} · Reading: {time(c.status?.lastVerifiedAt)} · Storage: {storageReady ? 'Ready' : 'Unavailable'}</p>
          <p className="text-xs text-slate-400">Page refreshed {time(c.updatedAt)}{c.updatedAt && clock - c.updatedAt > 30000 ? ' · Stale: refresh before trading' : ''}</p>
        </div>
        <button className={button} disabled={c.busy || !c.status?.configured} onClick={() => invoke(c.verify)}>
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />Verify connection (read-only)
        </button>
      </div>
      {!storageReady && <p className="rounded-md border border-amber-800 bg-amber-950/20 p-3 text-sm text-amber-200">
        PostgreSQL is unavailable or not migrated. Wallet reads can still work, but all order writes are blocked.
      </p>}

      <section aria-labelledby="pionex-wallet-title" className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 sm:p-5">
        <h2 id="pionex-wallet-title" className="flex items-center gap-2 text-base font-semibold">
          <Wallet className="h-4 w-4 text-amber-400" aria-hidden="true" />Real wallet · read-only
        </h2>
        <div className="mt-4 grid gap-6 lg:grid-cols-2">
          <div>
            <dl className="grid grid-cols-2 gap-4 tabular-nums">
              <div><dt className="text-xs text-slate-400">Total account value · USDT</dt><dd className="mt-1 text-xl font-semibold">{format(c.wallet?.overview.data?.totalInUsdt, 2)}</dd></div>
              <div><dt className="text-xs text-slate-400">Total account value · BTC</dt><dd className="mt-1 text-xl font-semibold">{format(c.wallet?.overview.data?.totalInBtc)}</dd></div>
            </dl>
            {c.wallet?.overview.error && <p className="mt-3 text-sm text-amber-200">{c.wallet.overview.error}</p>}
            <dl className="mt-4 divide-y divide-slate-800 text-sm">{c.wallet?.overview.data?.groups.map((g, i) => <div key={`${g.title}-${i}`} className="flex justify-between gap-3 py-2">
              <dt className="text-slate-400">{g.title}</dt><dd className="tabular-nums">{format(g.totalInUsdt, 2)} USDT</dd>
            </div>)}</dl>
            <p className="mt-3 text-xs leading-relaxed text-slate-400">Total wallet value includes account categories that cannot fund spot orders. Cost basis and PnL for imported holdings are unknown. USDT is not guaranteed USD.</p>
            <p className="mt-2 text-xs text-slate-400">Overview read {time(c.wallet?.overview.fetchedAt)}</p>
          </div>
          <div>
            <h3 className="text-sm font-medium">Spot funds available to trade</h3>
            <Balances balances={c.wallet?.spot.data} />
            {c.wallet?.spot.error && <p className="text-sm text-amber-200">{c.wallet.spot.error}</p>}
            <p className="mt-2 text-xs text-slate-400">Spot read {time(c.wallet?.spot.fetchedAt)} · Excludes bot and Earn funds.</p>
          </div>
        </div>
      </section>

      <div className="border-b border-slate-800 pb-4">
        <h2 className="text-base font-semibold">Execution workspace</h2>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button className={`${button} ${mode === 'PAPER' ? 'border-amber-500 text-amber-300' : ''}`} aria-pressed={mode === 'PAPER'} disabled={c.busy || mode === 'PAPER'} onClick={() => invoke(() => c.setMode('PAPER'))}>PAPER · virtual funds</button>
          <button className={`${button} ${mode === 'LIVE' ? 'border-rose-500 text-rose-300' : ''}`} aria-pressed={mode === 'LIVE'} disabled={c.busy || !c.status?.liveEnabled || mode === 'LIVE'} onClick={() => {
            if (window.confirm('Arm LIVE Pionex spot trading? Each order will still require a separate preview and confirmation.')) invoke(() => c.setMode('LIVE'));
          }}>LIVE · real funds</button>
          <span className={`text-xs font-medium ${mode === 'LIVE' ? 'text-rose-300' : 'text-amber-300'}`}>{mode === 'LIVE' ? 'LIVE ARMED — REAL FUNDS' : 'PAPER — NO EXCHANGE ORDERS'}</span>
        </div>
        {mode === 'LIVE' && <p className="mt-3 text-sm text-rose-200">Switching to PAPER blocks new live submissions; it does not cancel existing exchange orders.</p>}
        {!!c.status?.liveBlockers.length && <details className="mt-3 text-sm text-slate-400">
          <summary className="cursor-pointer">Why LIVE is unavailable</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">{c.status.liveBlockers.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        </details>}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-labelledby="pionex-ticket-title">
          <h2 id="pionex-ticket-title" className="text-base font-semibold">{mode} spot order</h2>
          <form className="mt-4" onSubmit={(event) => { event.preventDefault(); invoke(getPreview); }}>
            <fieldset className="space-y-4" disabled={c.busy || !storageReady || attempted}>
              <label className="block text-sm text-slate-300">Pionex USDT pair
                <select className={`${control} mt-1`} value={symbol} onChange={(e) => { setSymbol(e.target.value); setHistory(null); }}>
                  {!c.symbols.length && <option value={symbol}>Pair catalog unavailable</option>}
                  {c.symbols.map((r) => <option key={r.symbol} value={r.symbol}>{r.symbol}</option>)}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-4">
                <label className="block text-sm text-slate-300">Side
                  <select className={`${control} mt-1`} value={side} onChange={(e) => setSide(e.target.value as 'BUY' | 'SELL')}><option>BUY</option><option>SELL</option></select>
                </label>
                <label className="block text-sm text-slate-300">Order type
                  <select className={`${control} mt-1`} value={type} onChange={(e) => setType(e.target.value as 'MARKET' | 'LIMIT')}><option>MARKET</option><option>LIMIT</option></select>
                </label>
              </div>
              <label className="block text-sm text-slate-300">{marketBuy ? 'Spend · USDT (fee allowance reserved separately)' : `Quantity · ${rule?.base || 'base coin'}`}
                <input className={`${control} mt-1 tabular-nums`} required inputMode="decimal" autoComplete="off" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder={marketBuy ? 'e.g. 25.00' : 'e.g. 0.001'} />
              </label>
              {type === 'LIMIT' && <>
                <label className="block text-sm text-slate-300">Limit price · USDT
                  <input className={`${control} mt-1 tabular-nums`} required inputMode="decimal" autoComplete="off" value={price} onChange={(e) => setPrice(e.target.value)} />
                </label>
                <label className="flex items-start gap-2 text-sm text-slate-300"><input className="mt-1 accent-amber-500" type="checkbox" checked={ioc} onChange={(e) => setIoc(e.target.checked)} />Immediate-or-cancel (cancel unfilled remainder)</label>
              </>}
              {rule && <p className="text-xs leading-relaxed text-slate-400">Minimum: {rule.minAmount} USDT / {rule.minSize} {rule.base}. Quantity precision: {rule.basePrecision}; price precision: {rule.quotePrecision}. Selling requires owned spot inventory.</p>}
              <button type="submit" className={primary} disabled={!rule || !quantity}>Preview order <ArrowRight className="h-4 w-4" aria-hidden="true" /></button>
            </fieldset>
          </form>
          {rule && <button className={`${button} mt-3`} disabled={c.busy} onClick={() => invoke(() => c.loadQuote(symbol))}>Refresh bid / ask</button>}
          {c.quote?.symbol === symbol && <p className="mt-2 text-sm text-slate-400 tabular-nums">
            Bid {format(c.quote.bids[0]?.[0])} / Ask {format(c.quote.asks[0]?.[0])} USDT · {time(c.quote.timestamp)}
            {clock - c.quote.timestamp > 5000 ? ' · Stale (preview fetches a fresh quote)' : ''}
          </p>}
          {preview && <section aria-label="Confirm exact order" className={`mt-5 rounded-md border p-4 ${preview.intent.mode === 'LIVE' ? 'border-rose-700 bg-rose-950/20' : 'border-amber-800 bg-amber-950/10'}`}>
            <h3 className="font-semibold">{preview.intent.mode} · {preview.intent.side} {preview.intent.symbol}</h3>
            <p className="mt-2 text-sm">{preview.intent.type} · {preview.intent.amount ? `${preview.intent.amount} USDT spend` : `${preview.intent.size} ${rule?.base || 'base coin'}`}
              {preview.intent.price ? ` at ${preview.intent.price} USDT` : ''}</p>
            <dl className="mt-3 space-y-1 text-sm tabular-nums">
              <div className="flex justify-between gap-3"><dt>Estimated notional</dt><dd>{format(preview.estimatedNotional)} USDT</dd></div>
              <div className="flex justify-between gap-3"><dt>Estimated fee ({preview.feeBps} bps)</dt><dd>{format(preview.estimatedFee)} USDT</dd></div>
              <div className="flex justify-between gap-3"><dt>Available funding coin</dt><dd>{format(preview.available)}</dd></div>
            </dl>
            <p className="mt-3 text-xs leading-relaxed text-slate-300">{preview.warning}</p>
            <p className="mt-2 text-xs text-slate-400">Preview expires in {seconds}s. All limits are rechecked on submission.</p>
            {attempted && <p role="status" className="mt-3 text-sm text-amber-200">An attempt may already exist. Retry uses the same order key; do not create a replacement before checking history.</p>}
            <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-amber-500" checked={confirmed} disabled={c.busy} onChange={(e) => setConfirmed(e.target.checked)} />
              {preview.intent.mode === 'LIVE' ? 'I authorize this exact order using REAL funds.' : 'I confirm this order uses virtual PAPER funds.'}
            </label>
            <button className={`${preview.intent.mode === 'LIVE' ? button + ' border-rose-500 bg-rose-700 hover:bg-rose-600' : primary} mt-3`}
              disabled={c.busy || !confirmed || (!attempted && seconds === 0)} onClick={() => invoke(submit)}>
              {c.busy ? 'Working…' : attempted ? 'Retry same order safely' : `Confirm ${preview.intent.mode} order`}
            </button>
          </section>}
        </section>

        <section aria-labelledby="paper-account-title">
          <h2 id="paper-account-title" className="text-base font-semibold">Independent PAPER account</h2>
          <p className="mt-2 text-sm text-slate-400">Virtual funds only. Simulation uses observed Pionex depth, with approximate queue behavior and configurable fees.</p>
          <p className="mt-4 text-sm">Virtual NAV: <span className="font-semibold tabular-nums">{format(c.paper?.navUsdt, 2)}{c.paper?.navUsdt != null ? ' USDT' : ''}</span></p>
          {!!c.paper?.unpriced.length && <p className="mt-2 text-xs text-amber-200">Unpriced holdings: {c.paper.unpriced.join(', ')}. NAV is unavailable, not zero.</p>}
          <Balances balances={paperBalances} />
          <details className="mt-4 border-t border-slate-800 pt-4">
            <summary className="cursor-pointer text-sm font-medium">{c.paper?.account ? 'Reset virtual balances' : 'Initialize virtual balances'}</summary>
            <label className="mt-3 block text-sm text-slate-300">Virtual balances · one COIN=amount per line
              <textarea className={`${control} mt-2 min-h-24 font-mono`} value={seed} disabled={c.busy} onChange={(e) => setSeed(e.target.value)} />
            </label>
            <div className="mt-3 flex flex-wrap gap-3">
              <button className={button} disabled={c.busy || !c.wallet?.spot.data?.length} onClick={() => setSeed(
                c.wallet!.spot.data!.filter((b) => Number(b.free) > 0).map((b) => `${b.coin}=${b.free}`).join('\n'))}>Copy free spot amounts (virtual only)</button>
              <button className={button} disabled={c.busy || !storageReady || attempted} onClick={() => invoke(reset)}>Confirm virtual reset…</button>
            </div>
            <p className="mt-3 text-xs text-slate-400">Reset cancels this account’s open PAPER orders. It does not transfer or reserve real exchange funds.</p>
          </details>
        </section>
      </div>

      <section aria-labelledby="pionex-orders-title" className="border-t border-slate-800 pt-5">
        <div className="flex flex-wrap justify-between gap-3">
          <div><h2 id="pionex-orders-title" className="text-base font-semibold">Application orders &amp; fills</h2>
            <p className="mt-1 text-xs text-slate-400">Exchange acceptance is not a fill. Unknown results stay under reconciliation and block new live orders.</p></div>
          <div className="flex gap-2">
            <button className={button} disabled={c.busy} onClick={() => invoke(() => c.loadOrders('PAPER'))}>Show PAPER</button>
            <button className={button} disabled={c.busy} onClick={() => invoke(() => c.loadOrders('LIVE'))}>Show LIVE</button>
          </div>
        </div>
        {!c.orders.length && <p className="py-6 text-sm text-slate-400">No application orders to display. Nothing is submitted automatically.</p>}
        <div className="divide-y divide-slate-800">{c.orders.map((o) => <article key={o.id} className="py-4">
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <div><span className={o.intent.mode === 'LIVE' ? 'text-rose-300' : 'text-amber-300'}>{o.intent.mode}</span>
              <span className="ml-3 font-semibold">{o.intent.side} {o.intent.symbol}</span><span className="ml-3 text-slate-300">{o.status.replaceAll('_', ' ')}</span></div>
            {['OPEN', 'PARTIALLY_FILLED', 'UNKNOWN', 'CANCEL_PENDING'].includes(o.status) && <button className={button} disabled={c.busy || (o.intent.mode === 'LIVE' && !o.exchangeOrderId)} onClick={() => {
              if (window.confirm(`Cancel ${o.intent.mode} order ${o.exchangeOrderId || o.id} for ${o.intent.symbol}? ${o.intent.mode === 'LIVE' ? 'This sends a real exchange cancellation.' : 'Only virtual funds are affected.'}`)) invoke(() => c.cancel(o.id));
            }}>Cancel {o.intent.mode} order…</button>}
          </div>
          <p className="mt-2 text-xs tabular-nums text-slate-400">Filled {format(o.filledSize)} base · {format(o.filledAmount)} USDT · {time(o.updatedAt)}</p>
          <p className="mt-1 break-all text-xs text-slate-400">{o.exchangeOrderId ? `Exchange ID: ${o.exchangeOrderId}` : `Application ID: ${o.id}`}</p>
          {o.error && <p className="mt-2 text-sm text-amber-200">{o.error}</p>}
          {!!o.fills.length && <details className="mt-2 text-sm"><summary className="cursor-pointer">Show {o.fills.length} fill(s) and fees</summary>
            <ul className="mt-2 space-y-1 text-xs text-slate-400 tabular-nums">{o.fills.map((f) => <li key={f.id}>{format(f.size)} at {format(f.price)} USDT · fee {format(f.fee)} {f.feeCoin} · {time(f.timestamp)}</li>)}</ul>
          </details>}
        </article>)}</div>
        {c.nextCursor && <button className={`${button} mt-3`} disabled={c.busy} onClick={() => invoke(() => c.loadOrders(c.orders[0]?.intent.mode || mode, c.nextCursor!))}>Load older application orders</button>}
        <details className="mt-5 border-t border-slate-800 pt-4">
          <summary className="cursor-pointer text-sm font-medium">Read exchange-wide spot orders · {symbol}</summary>
          <p className="mt-2 text-xs text-slate-400">Read-only snapshots include orders placed outside this app. Only application-owned orders above have cancellation controls.</p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <button className={button} disabled={c.busy || !c.status?.configured || !rule} onClick={() => invoke(async () => setHistory(await c.exchangeHistory(symbol, 'open')))}>Fetch open exchange orders</button>
            <label className="text-xs text-slate-400">History ending at (optional)
              <input type="datetime-local" className={`${control} mt-1`} value={historyEnd} onChange={(e) => setHistoryEnd(e.target.value)} />
            </label>
            <button className={button} disabled={c.busy || !c.status?.configured || !rule} onClick={() => invoke(async () =>
              setHistory(await c.exchangeHistory(symbol, 'all', historyEnd ? String(new Date(historyEnd).getTime()) : undefined)))}>Fetch history (latest 100)</button>
          </div>
          {history && <ul className="mt-3 divide-y divide-slate-800 text-xs text-slate-300">{history.orders.length ? history.orders.map((o) => <li key={o.orderId} className="py-2 break-all">
            {o.orderId} · {o.side} {o.symbol} · {o.status} · filled {o.filledSize} base / {o.filledAmount} USDT
          </li>) : <li className="py-3 text-slate-400">No exchange orders returned.</li>}</ul>}
        </details>
      </section>
    </>}
  </section>;
}
export default function PionexView() {
  const controller = usePionex();
  return <PionexWorkspace key={controller.user?.uid || 'signed-out'} controller={controller} />;
}
