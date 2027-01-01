import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert, X } from 'lucide-react';
import type {
  PionexExecutionStatus,
  PionexMarketType,
  PionexOrderIntent,
  PionexOrderResult,
  PionexOrderSide,
  PionexOrderSource,
  PionexOrderType,
  PionexPositionSide,
} from '../../types/pionexExecution';
import { previewPionexOrder, submitPionexLiveOrder } from './pionexExecutionClient';

export interface PionexOrderDraft {
  symbol: string;
  marketType: PionexMarketType;
  side: PionexOrderSide;
  type: PionexOrderType;
  notionalUsd: number;
  price?: string;
  positionSide?: PionexPositionSide;
  reduceOnly?: boolean;
  source: PionexOrderSource;
}

interface PionexOrderConfirmModalProps {
  isOpen: boolean;
  draft: PionexOrderDraft | null;
  referencePrice?: number | null;
  ownerToken: string | null;
  status: PionexExecutionStatus | null;
  onClose: () => void;
  onOrderComplete: (result: PionexOrderResult, nextStatus?: PionexExecutionStatus) => void;
}

export const PionexOrderConfirmModal: React.FC<PionexOrderConfirmModalProps> = ({
  isOpen,
  draft,
  referencePrice,
  ownerToken,
  status,
  onClose,
  onOrderComplete,
}) => {
  const [marketType, setMarketType] = useState<PionexMarketType>('SPOT');
  const [side, setSide] = useState<PionexOrderSide>('BUY');
  const [orderType, setOrderType] = useState<PionexOrderType>('MARKET');
  const [notionalUsd, setNotionalUsd] = useState<number>(25);
  const [limitPrice, setLimitPrice] = useState<string>('');
  const [positionSide, setPositionSide] = useState<PionexPositionSide>('BOTH');
  const [reduceOnly, setReduceOnly] = useState<boolean>(false);

  const [preview, setPreview] = useState<PionexOrderResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submittingLive, setSubmittingLive] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !draft) return;
    setMarketType(draft.marketType);
    setSide(draft.side);
    setOrderType(draft.type);
    setNotionalUsd(draft.notionalUsd);
    setLimitPrice(draft.price || (referencePrice ? String(referencePrice) : ''));
    setPositionSide(draft.positionSide || 'BOTH');
    setReduceOnly(Boolean(draft.reduceOnly));
    setErrorText(null);
    setPreview(null);
  }, [isOpen, draft, referencePrice]);

  const buildIntent = (confirmedLive: boolean): PionexOrderIntent => ({
    symbol: draft?.symbol || '',
    marketType,
    side,
    type: orderType,
    notionalUsd: Number(notionalUsd) || 0,
    price: orderType === 'LIMIT' ? limitPrice.trim() : undefined,
    positionSide: marketType === 'PERP' ? positionSide : undefined,
    reduceOnly: marketType === 'PERP' && positionSide === 'BOTH' ? reduceOnly : false,
    source: draft?.source || 'TERMINAL_PANEL',
    confirmedLive,
  });

  const runDryRun = async () => {
    if (!draft) return;
    setLoadingPreview(true);
    setErrorText(null);
    try {
      const res = await previewPionexOrder(ownerToken, buildIntent(false), referencePrice);
      setPreview(res);
    } catch (err: any) {
      setErrorText(err?.message || 'Dry-Run-Prüfung fehlgeschlagen.');
    } finally {
      setLoadingPreview(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !draft) return;
    const t = window.setTimeout(() => {
      void runDryRun();
    }, 120);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, draft?.symbol, marketType, side, orderType, notionalUsd, limitPrice, positionSide, reduceOnly]);

  if (!isOpen || !draft) return null;

  const canSendLive =
    Boolean(ownerToken) &&
    Boolean(status?.tradeKeysConfigured) &&
    status?.safetyMode === 'LIVE_ARMED' &&
    Boolean(preview?.accepted) &&
    !loadingPreview &&
    !submittingLive;

  const handleSubmitLive = async () => {
    if (!ownerToken || !canSendLive) return;
    setSubmittingLive(true);
    setErrorText(null);
    try {
      const { result, status: nextStatus } = await submitPionexLiveOrder(
        ownerToken,
        buildIntent(true),
        referencePrice
      );
      setPreview(result);
      onOrderComplete(result, nextStatus);
      if (result.accepted) {
        onClose();
      } else {
        setErrorText(result.message);
      }
    } catch (err: any) {
      setErrorText(err?.message || 'Live-Order fehlgeschlagen.');
    } finally {
      setSubmittingLive(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 font-mono text-xs text-[#E6EDF3]">
      <div className="w-full max-w-xl bg-[#07090E] border border-[#1B2230] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#1B2230] bg-[#0C1017]">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#F59E0B]" />
            <span className="font-bold uppercase tracking-wide text-[11px]">
              Pionex Order-Prüfung & Bestätigung · {draft.symbol}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8B95A5] hover:text-white p-0.5"
            aria-label="Schließen"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3 tabular-nums">
          {/* Controls */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div>
              <label className="text-[10px] text-[#8B95A5] block mb-1">Markt</label>
              <div className="grid grid-cols-2 border border-[#1B2230]">
                {(['SPOT', 'PERP'] as const).map((mt) => (
                  <button
                    key={mt}
                    type="button"
                    onClick={() => setMarketType(mt)}
                    className={`py-1 text-[10px] font-bold ${
                      marketType === mt ? 'bg-[#00E5FF] text-[#07090E]' : 'bg-[#0C1017] text-[#8B95A5]'
                    }`}
                  >
                    {mt}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-[10px] text-[#8B95A5] block mb-1">Richtung</label>
              <div className="grid grid-cols-2 border border-[#1B2230]">
                {(['BUY', 'SELL'] as const).map((sd) => (
                  <button
                    key={sd}
                    type="button"
                    onClick={() => setSide(sd)}
                    className={`py-1 text-[10px] font-bold ${
                      side === sd
                        ? sd === 'BUY'
                          ? 'bg-[#089981] text-white'
                          : 'bg-[#F23645] text-white'
                        : 'bg-[#0C1017] text-[#8B95A5]'
                    }`}
                  >
                    {sd}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-[10px] text-[#8B95A5] block mb-1">Ordertyp</label>
              <div className="grid grid-cols-2 border border-[#1B2230]">
                {(['MARKET', 'LIMIT'] as const).map((ot) => (
                  <button
                    key={ot}
                    type="button"
                    onClick={() => setOrderType(ot)}
                    className={`py-1 text-[10px] font-bold ${
                      orderType === ot ? 'bg-[#00E5FF] text-[#07090E]' : 'bg-[#0C1017] text-[#8B95A5]'
                    }`}
                  >
                    {ot}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-[10px] text-[#8B95A5] block mb-1">Gegenwert (USDT)</label>
              <input
                type="number"
                min={1}
                step={5}
                value={notionalUsd}
                onChange={(e) => setNotionalUsd(Number(e.target.value))}
                className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-white font-bold"
              />
            </div>
          </div>

          {orderType === 'LIMIT' && (
            <div>
              <label className="text-[10px] text-[#8B95A5] block mb-1">Limit-Preis (USDT)</label>
              <input
                type="text"
                value={limitPrice}
                onChange={(e) => setLimitPrice(e.target.value)}
                className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-white font-bold"
              />
            </div>
          )}

          {marketType === 'PERP' && (
            <div className="grid grid-cols-2 gap-2 items-center bg-[#0C1017] border border-[#1B2230] p-2">
              <div>
                <label className="text-[10px] text-[#8B95A5] block mb-1">Perp PositionSide</label>
                <select
                  value={positionSide}
                  onChange={(e) => {
                    const next = e.target.value as PionexPositionSide;
                    setPositionSide(next);
                    if (next !== 'BOTH') setReduceOnly(false);
                  }}
                  className="w-full bg-[#07090E] border border-[#1B2230] px-2 py-1 text-[11px] text-white"
                >
                  <option value="BOTH">BOTH (One-Way)</option>
                  <option value="LONG">LONG (Hedge)</option>
                  <option value="SHORT">SHORT (Hedge)</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-[11px] text-[#C9D1D9] pt-4">
                <input
                  type="checkbox"
                  checked={reduceOnly}
                  disabled={positionSide !== 'BOTH'}
                  onChange={(e) => setReduceOnly(e.target.checked)}
                />
                <span>Reduce-Only (nur BOTH)</span>
              </label>
            </div>
          )}

          {/* Dry-Run Validation Output */}
          <div className="bg-[#0C1017] border border-[#1B2230] p-3 space-y-2">
            <div className="flex items-center justify-between border-b border-[#1B2230] pb-1.5">
              <span className="text-[10px] font-bold uppercase text-[#8B95A5]">
                Dry-Run Pre-Flight Validierung
              </span>
              {loadingPreview ? (
                <span className="text-[10px] text-[#00E5FF] flex items-center gap-1">
                  <RefreshCw className="w-3 h-3 animate-spin" /> Prüfe...
                </span>
              ) : preview?.accepted ? (
                <span className="text-[10px] text-[#089981] font-bold flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> VALIDIERT
                </span>
              ) : (
                <span className="text-[10px] text-[#F23645] font-bold flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" /> BLOCKIERT
                </span>
              )}
            </div>

            {preview && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div>
                    <span className="text-[9px] text-[#8B95A5] block">Pionex Symbol</span>
                    <span className="font-bold text-[#00E5FF]">{preview.pionexSymbol || '—'}</span>
                  </div>
                  <div>
                    <span className="text-[9px] text-[#8B95A5] block">Menge / Betrag</span>
                    <span className="font-bold text-white">
                      {preview.validation.roundedSize
                        ? `${preview.validation.roundedSize} Base`
                        : preview.validation.roundedAmount
                        ? `${preview.validation.roundedAmount} USDT`
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] text-[#8B95A5] block">Preis</span>
                    <span className="font-bold text-white">
                      {preview.validation.roundedPrice || (preview.validation.referencePriceUsed ? `~${preview.validation.referencePriceUsed}` : 'MARKET')}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] text-[#8B95A5] block">Gesch. Wert</span>
                    <span className="font-bold text-white">
                      {preview.validation.estimatedNotionalUsd !== null
                        ? `$${preview.validation.estimatedNotionalUsd.toFixed(2)}`
                        : '—'}
                    </span>
                  </div>
                </div>

                {preview.validation.errors.length > 0 && (
                  <div className="border border-[#F23645]/50 bg-[#F23645]/10 p-2 text-[10px] text-[#F23645] space-y-0.5">
                    {preview.validation.errors.map((err, i) => (
                      <div key={i}>• {err}</div>
                    ))}
                  </div>
                )}

                {preview.validation.warnings.length > 0 && (
                  <div className="border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-2 text-[10px] text-[#F59E0B] space-y-0.5">
                    {preview.validation.warnings.map((w, i) => (
                      <div key={i}>• {w}</div>
                    ))}
                  </div>
                )}

                {preview.validation.requestPreview && (
                  <div className="text-[10px] text-[#8B95A5] bg-[#07090E] border border-[#1B2230] p-2 overflow-x-auto">
                    <div className="text-[#00E5FF] mb-0.5">
                      {preview.validation.requestPreview.method}{' '}
                      {preview.validation.requestPreview.endpointPath}
                    </div>
                    <pre className="text-[10px] text-[#C9D1D9] whitespace-pre-wrap break-all">
                      {JSON.stringify(preview.validation.requestPreview.body)}
                    </pre>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Live Guard Banner */}
          {(!ownerToken || !status?.tradeKeysConfigured || status?.safetyMode !== 'LIVE_ARMED') && (
            <div className="border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-2 text-[10px] text-[#F59E0B]">
              {!ownerToken
                ? 'Hinweis: Nur Dry-Run aktiv — für Live-Orders bitte zuerst im Pionex-Tab als Eigentümer anmelden.'
                : !status?.tradeKeysConfigured
                ? 'Hinweis: PIONEX_TRADE_API_KEY / PIONEX_TRADE_API_SECRET fehlen in Settings > Secrets. Nur Dry-Run möglich.'
                : 'Hinweis: Pionex steht auf SAFE_DISARMED (Dry-Run). Schalte im Pionex-Tab zuerst LIVE_ARMED frei.'}
            </div>
          )}

          {errorText && (
            <div className="border border-[#F23645]/60 bg-[#F23645]/10 p-2 text-[10px] text-[#F23645]">
              {errorText}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-t border-[#1B2230] bg-[#0C1017]">
          <button
            type="button"
            onClick={() => void runDryRun()}
            disabled={loadingPreview}
            className="px-3 py-1.5 border border-[#1B2230] bg-[#07090E] hover:border-[#00E5FF] text-[#E6EDF3] text-[11px] font-bold uppercase"
          >
            Dry-Run neu prüfen
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 border border-[#1B2230] text-[#8B95A5] hover:text-white text-[11px] uppercase"
            >
              Abbrechen
            </button>
            <button
              type="button"
              disabled={!canSendLive}
              onClick={() => void handleSubmitLive()}
              className={`px-3 py-1.5 text-[11px] font-bold uppercase disabled:opacity-35 ${
                side === 'BUY'
                  ? 'bg-[#089981] hover:bg-[#089981]/90 text-white'
                  : 'bg-[#F23645] hover:bg-[#F23645]/90 text-white'
              }`}
            >
              {submittingLive ? 'Sende an Pionex...' : 'Verbindlich an Pionex senden'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
