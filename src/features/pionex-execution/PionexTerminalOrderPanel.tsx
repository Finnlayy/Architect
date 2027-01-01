import React, { useCallback, useEffect, useState } from 'react';
import {
  Lock,
  LogOut,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { PineLiveSession, StrategyDefinition } from '../../types/terminal';
import type {
  PionexExecutionStatus,
  PionexMarketType,
  PionexOpenOrder,
  PionexOrderType,
  PionexPositionSide,
} from '../../types/pionexExecution';
import type { OwnerAuthSessionInfo } from '../../types/pionexWallet';
import {
  cancelAllPionexOrders,
  cancelPionexOrder,
  claimPionexOwner,
  fetchPionexExecutionStatus,
  fetchPionexOpenOrders,
  fetchPionexOwnerAuthStatus,
  loginPionexOwner,
  logoutPionexOwner,
  setPionexArmMode,
} from './pionexExecutionClient';
import { PionexApiQrHelper } from './PionexApiQrHelper';
import { PionexStrategyAutoArmCard } from './PionexStrategyAutoArmCard';
import type { PionexOrderDraft } from './PionexOrderConfirmModal';

interface PionexTerminalOrderPanelProps {
  activeStrategy: StrategyDefinition;
  pineLive: PineLiveSession | null;
  currentPrice: number | null;
  orderSizeUsd: number;
  onOrderSizeUsdChange: (next: number) => void;
  ownerToken: string | null;
  onOwnerTokenChange: (next: string | null) => void;
  status: PionexExecutionStatus | null;
  onStatusChange: (next: PionexExecutionStatus) => void;
  onOpenOrderConfirm: (draft: PionexOrderDraft) => void;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}

export const PionexTerminalOrderPanel: React.FC<PionexTerminalOrderPanelProps> = ({
  activeStrategy,
  pineLive,
  currentPrice,
  orderSizeUsd,
  onOrderSizeUsdChange,
  ownerToken,
  onOwnerTokenChange,
  status,
  onStatusChange,
  onOpenOrderConfirm,
  onNotice,
  onError,
}) => {
  const [authInfo, setAuthInfo] = useState<OwnerAuthSessionInfo | null>(null);
  const [ownerIdInput, setOwnerIdInput] = useState('owner-primary');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [marketType, setMarketType] = useState<PionexMarketType>('SPOT');
  const [orderType, setOrderType] = useState<PionexOrderType>('MARKET');
  const [limitPrice, setLimitPrice] = useState('');
  const [positionSide, setPositionSide] = useState<PionexPositionSide>('BOTH');
  const [reduceOnly, setReduceOnly] = useState(false);
  const [maxOrderCapInput, setMaxOrderCapInput] = useState<number>(50);
  const [armBusy, setArmBusy] = useState(false);

  const [rightTab, setRightTab] = useState<'ORDERS' | 'AUDIT' | 'QR'>('ORDERS');
  const [openOrders, setOpenOrders] = useState<PionexOpenOrder[]>([]);
  const [openOrdersWarnings, setOpenOrdersWarnings] = useState<string[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);

  const refreshStatus = useCallback(
    async (tok: string | null = ownerToken) => {
      try {
        const [aInfo, exStatus] = await Promise.all([
          fetchPionexOwnerAuthStatus(tok),
          fetchPionexExecutionStatus(tok),
        ]);
        setAuthInfo(aInfo);
        onStatusChange(exStatus);
        setMaxOrderCapInput(exStatus.maxOrderNotionalUsd);
      } catch (err: any) {
        onError(err?.message || 'Pionex Execution-Status konnte nicht geladen werden.');
      }
    },
    [ownerToken, onStatusChange, onError]
  );

  const refreshOpenOrders = useCallback(
    async (tok: string | null = ownerToken) => {
      if (!tok) {
        setOpenOrders([]);
        setOpenOrdersWarnings([]);
        return;
      }
      setLoadingOrders(true);
      try {
        const res = await fetchPionexOpenOrders(tok);
        setOpenOrders(res.orders);
        setOpenOrdersWarnings(res.warnings);
      } catch (err: any) {
        onError(err?.message || 'Offene Pionex-Orders konnten nicht geladen werden.');
      } finally {
        setLoadingOrders(false);
      }
    },
    [ownerToken, onError]
  );

  useEffect(() => {
    void refreshStatus(ownerToken);
  }, [ownerToken, refreshStatus]);

  useEffect(() => {
    if (ownerToken && status?.tradeKeysConfigured) {
      void refreshOpenOrders(ownerToken);
    }
  }, [ownerToken, status?.tradeKeysConfigured, refreshOpenOrders]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcodeInput.trim()) return;
    setAuthBusy(true);
    try {
      const res =
        authInfo && !authInfo.configured && authInfo.authMode === 'FIRST_RUN_CLAIM'
          ? await claimPionexOwner(ownerIdInput.trim() || 'owner-primary', passcodeInput)
          : await loginPionexOwner(ownerIdInput.trim() || 'owner-primary', passcodeInput);
      onOwnerTokenChange(res.token);
      setPasscodeInput('');
      onNotice(`Pionex-Eigentümer "${res.ownerId}" angemeldet.`);
      await refreshStatus(res.token);
    } catch (err: any) {
      onError(err?.message || 'Eigentümer-Anmeldung fehlgeschlagen.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    await logoutPionexOwner(ownerToken);
    onOwnerTokenChange(null);
    setOpenOrders([]);
    onNotice('Abgemeldet — Pionex Live- & Strategie-Arming sofort deaktiviert.');
    await refreshStatus(null);
  };

  const handleToggleMasterArm = async (targetMode: 'SAFE_DISARMED' | 'LIVE_ARMED') => {
    if (!ownerToken) return;
    setArmBusy(true);
    try {
      const next = await setPionexArmMode(ownerToken, {
        mode: targetMode,
        maxOrderNotionalUsd: maxOrderCapInput,
      });
      onStatusChange(next);
      onNotice(
        targetMode === 'LIVE_ARMED'
          ? `Pionex LIVE_ARMED aktiv (Max $${next.maxOrderNotionalUsd} USDT).`
          : 'Pionex auf SAFE_DISARMED (Dry-Run) gesetzt.'
      );
    } catch (err: any) {
      onError(err?.message || 'Live-Arming fehlgeschlagen.');
    } finally {
      setArmBusy(false);
    }
  };

  const handleSaveCapOnly = async () => {
    if (!ownerToken || !status) return;
    setArmBusy(true);
    try {
      const next = await setPionexArmMode(ownerToken, {
        mode: status.safetyMode,
        maxOrderNotionalUsd: maxOrderCapInput,
      });
      onStatusChange(next);
      onNotice(`Max-Order-Limit auf $${next.maxOrderNotionalUsd} USDT aktualisiert.`);
    } catch (err: any) {
      onError(err?.message || 'Limit konnte nicht gespeichert werden.');
    } finally {
      setArmBusy(false);
    }
  };

  const handleCancelSingle = async (order: PionexOpenOrder) => {
    if (!ownerToken) return;
    try {
      const res = await cancelPionexOrder(ownerToken, order.marketType, order.symbol, order.orderId);
      onStatusChange(res.status);
      onNotice(res.message);
      await refreshOpenOrders(ownerToken);
    } catch (err: any) {
      onError(err?.message || 'Order konnte nicht storniert werden.');
    }
  };

  const handleCancelAllDisarm = async () => {
    if (!ownerToken) return;
    try {
      const res = await cancelAllPionexOrders(ownerToken, {
        disarm: true,
        source: 'TERMINAL_PANEL',
      });
      onStatusChange(res.status);
      onNotice(`Pionex Cancel-All: ${res.canceledCount} Orders storniert · Live-Arming deaktiviert.`);
      await refreshOpenOrders(ownerToken);
    } catch (err: any) {
      onError(err?.message || 'Cancel-All fehlgeschlagen.');
    }
  };

  const openTicketModal = (side: 'BUY' | 'SELL') => {
    onOpenOrderConfirm({
      symbol: activeStrategy.symbol,
      marketType,
      side,
      type: orderType,
      notionalUsd: orderSizeUsd,
      price: orderType === 'LIMIT' ? limitPrice || (currentPrice ? String(currentPrice) : '') : undefined,
      positionSide: marketType === 'PERP' ? positionSide : undefined,
      reduceOnly: marketType === 'PERP' && positionSide === 'BOTH' ? reduceOnly : false,
      source: 'TERMINAL_PANEL',
    });
  };

  const isLiveArmed = status?.safetyMode === 'LIVE_ARMED';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 font-mono tabular-nums text-xs">
      {/* COLUMN 1: Auth, Safety Arming & Manual Spot/Perp Ticket */}
      <div className="bg-[#07090E] border border-[#1B2230] p-2.5 space-y-2.5">
        <div className="flex items-center justify-between border-b border-[#1B2230] pb-1">
          <span className="text-[10px] font-bold text-[#00E5FF] uppercase">
            PIONEX DIRECT · {activeStrategy.symbol}
          </span>
          <span className={`text-[10px] font-bold ${isLiveArmed ? 'text-[#F23645]' : 'text-[#089981]'}`}>
            {isLiveArmed ? 'LIVE ARMED' : 'SAFE DRY-RUN'}
          </span>
        </div>

        {!ownerToken ? (
          <form onSubmit={handleAuthSubmit} className="bg-[#0C1017] border border-[#1B2230] p-2 space-y-1.5">
            <div className="flex items-center gap-1 text-[10px] text-[#F59E0B] font-semibold">
              <Lock className="w-3 h-3" />
              <span>
                {authInfo && !authInfo.configured && authInfo.authMode === 'FIRST_RUN_CLAIM'
                  ? 'Eigentümer-Passcode einmalig festlegen (min. 8 Zeichen)'
                  : 'Eigentümer-Anmeldung für Live-Arming & Storno'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={ownerIdInput}
                onChange={(e) => setOwnerIdInput(e.target.value)}
                placeholder="owner-primary"
                className="bg-[#07090E] border border-[#1B2230] px-1.5 py-1 text-[10px] text-white"
              />
              <input
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder="Passcode..."
                className="bg-[#07090E] border border-[#1B2230] px-1.5 py-1 text-[10px] text-white"
              />
            </div>
            <button
              type="submit"
              disabled={authBusy || !passcodeInput.trim()}
              className="w-full py-1 bg-[#00E5FF] text-[#07090E] font-bold text-[10px] uppercase disabled:opacity-40"
            >
              {authBusy ? 'Prüfe...' : authInfo?.configured ? 'Anmelden' : 'Eigentümer einrichten'}
            </button>
          </form>
        ) : (
          <div className="bg-[#0C1017] border border-[#1B2230] p-2 space-y-2">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-[#089981] font-semibold">Owner: {status?.ownerId || ownerIdInput}</span>
              <button
                type="button"
                onClick={handleLogout}
                className="text-[#8B95A5] hover:text-white flex items-center gap-1"
              >
                <LogOut className="w-3 h-3" /> Abmelden
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <label className="text-[9px] text-[#8B95A5] whitespace-nowrap">Max $/Order:</label>
              <input
                type="number"
                min={5}
                max={25000}
                step={5}
                value={maxOrderCapInput}
                onChange={(e) => setMaxOrderCapInput(Number(e.target.value))}
                className="w-20 bg-[#07090E] border border-[#1B2230] px-1.5 py-0.5 text-[10px] text-[#00E5FF] font-bold"
              />
              <button
                type="button"
                disabled={armBusy}
                onClick={handleSaveCapOnly}
                className="px-2 py-0.5 border border-[#1B2230] hover:border-[#00E5FF] text-[9px] text-[#C9D1D9]"
              >
                Cap
              </button>
              <button
                type="button"
                disabled={armBusy || (!isLiveArmed && !status?.tradeKeysConfigured)}
                onClick={() => handleToggleMasterArm(isLiveArmed ? 'SAFE_DISARMED' : 'LIVE_ARMED')}
                className={`ml-auto px-2 py-0.5 text-[10px] font-bold uppercase disabled:opacity-35 ${
                  isLiveArmed
                    ? 'bg-[#F23645] text-white'
                    : 'border border-[#F59E0B] text-[#F59E0B] hover:bg-[#F59E0B]/15'
                }`}
              >
                {isLiveArmed ? 'DISARM' : 'LIVE ARMEN'}
              </button>
            </div>
            {!status?.tradeKeysConfigured && (
              <div className="text-[9px] text-[#F59E0B]">
                PIONEX_TRADE_API_KEY / SECRET fehlen — nur Dry-Run möglich. Siehe Tab „QR & API“.
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-1.5">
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

        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <span className="text-[9px] text-[#8B95A5] block">Betrag (USDT)</span>
            <input
              type="number"
              min={5}
              step={5}
              value={orderSizeUsd}
              onChange={(e) => onOrderSizeUsdChange(Number(e.target.value))}
              className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 font-bold text-[#00E5FF]"
            />
          </div>
          {orderType === 'LIMIT' ? (
            <div>
              <span className="text-[9px] text-[#8B95A5] block">Limit-Preis</span>
              <input
                type="text"
                value={limitPrice}
                onChange={(e) => setLimitPrice(e.target.value)}
                placeholder={currentPrice ? String(currentPrice) : 'Preis'}
                className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 font-bold text-white"
              />
            </div>
          ) : (
            <div>
              <span className="text-[9px] text-[#8B95A5] block">Referenzkurs</span>
              <div className="bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-[#C9D1D9]">
                {currentPrice ? `$${currentPrice}` : 'Live-Markt'}
              </div>
            </div>
          )}
        </div>

        {marketType === 'PERP' && (
          <div className="flex items-center justify-between gap-2 bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-[10px]">
            <select
              value={positionSide}
              onChange={(e) => {
                const next = e.target.value as PionexPositionSide;
                setPositionSide(next);
                if (next !== 'BOTH') setReduceOnly(false);
              }}
              className="bg-[#07090E] border border-[#1B2230] px-1.5 py-0.5 text-[10px] text-white"
            >
              <option value="BOTH">Pos: BOTH</option>
              <option value="LONG">Pos: LONG</option>
              <option value="SHORT">Pos: SHORT</option>
            </select>
            <label className="flex items-center gap-1 text-[#C9D1D9]">
              <input
                type="checkbox"
                checked={reduceOnly}
                disabled={positionSide !== 'BOTH'}
                onChange={(e) => setReduceOnly(e.target.checked)}
              />
              <span>Reduce-Only</span>
            </label>
          </div>
        )}

        <div className="grid grid-cols-2 gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={() => openTicketModal('BUY')}
            className="py-1.5 bg-[#089981] hover:bg-[#089981]/90 text-white font-bold uppercase text-[10px]"
          >
            BUY / LONG (Prüfen)
          </button>
          <button
            type="button"
            onClick={() => openTicketModal('SELL')}
            className="py-1.5 bg-[#F23645] hover:bg-[#F23645]/90 text-white font-bold uppercase text-[10px]"
          >
            SELL / SHORT (Prüfen)
          </button>
        </div>
      </div>

      {/* COLUMN 2: Autonomous Strategy Auto-Execution */}
      <PionexStrategyAutoArmCard
        activeStrategy={activeStrategy}
        pineLive={pineLive}
        ownerToken={ownerToken}
        status={status}
        onStatusChange={onStatusChange}
        onNotice={onNotice}
        onError={onError}
      />

      {/* COLUMN 3: Open Pionex Orders, Audit Log & QR Setup */}
      <div className="bg-[#07090E] border border-[#1B2230] p-2.5 flex flex-col space-y-2">
        <div className="flex items-center justify-between border-b border-[#1B2230] pb-1 gap-1">
          <div className="flex items-center gap-1">
            {([
              ['ORDERS', `Orders (${openOrders.length})`],
              ['AUDIT', `Audit (${status?.auditLog.length ?? 0})`],
              ['QR', 'QR & API'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRightTab(key)}
                className={`px-2 py-0.5 text-[10px] font-bold uppercase border ${
                  rightTab === key
                    ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF]'
                    : 'border-[#1B2230] text-[#8B95A5] hover:text-white'
                }`}
              >
                {key === 'QR' && <QrCode className="w-2.5 h-2.5 inline mr-1" />}
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                void refreshStatus();
                void refreshOpenOrders();
              }}
              className="p-1 border border-[#1B2230] hover:border-[#00E5FF] text-[#8B95A5] hover:text-white"
              title="Aktualisieren"
            >
              <RefreshCw className={`w-3 h-3 ${loadingOrders ? 'animate-spin' : ''}`} />
            </button>
            {ownerToken && (
              <button
                type="button"
                onClick={handleCancelAllDisarm}
                className="px-1.5 py-0.5 bg-[#F23645]/20 border border-[#F23645]/60 text-[#F23645] hover:bg-[#F23645]/35 text-[9px] font-bold uppercase"
                title="Alle offenen Pionex-Orders stornieren und Live-Arming deaktivieren"
              >
                Cancel-All
              </button>
            )}
          </div>
        </div>

        {rightTab === 'ORDERS' && (
          <div className="flex-1 overflow-y-auto max-h-48 space-y-1.5">
            {openOrdersWarnings.length > 0 && (
              <div className="text-[9px] text-[#F59E0B] bg-[#F59E0B]/10 border border-[#F59E0B]/30 p-1.5">
                {openOrdersWarnings.join(' · ')}
              </div>
            )}
            {openOrders.length === 0 ? (
              <div className="text-[10px] text-[#8B95A5] py-6 text-center">
                {ownerToken
                  ? 'Keine offenen Spot- oder Perpetual-Orders auf Pionex.'
                  : 'Bitte als Eigentümer anmelden, um offene Pionex-Orders abzurufen.'}
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-[10px]">
                <thead className="text-[9px] text-[#8B95A5] border-b border-[#1B2230]">
                  <tr>
                    <th className="py-1">Symbol</th>
                    <th className="py-1">Side</th>
                    <th className="py-1 text-right">Preis / Menge</th>
                    <th className="py-1 text-right">Aktion</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1B2230]/50">
                  {openOrders.map((ord) => (
                    <tr key={`${ord.marketType}-${ord.orderId}`}>
                      <td className="py-1 font-bold text-[#00E5FF]">
                        {ord.symbol}
                        <span className="text-[8px] text-[#8B95A5] ml-1">{ord.marketType}</span>
                      </td>
                      <td className={ord.side === 'BUY' ? 'text-[#089981] font-bold' : 'text-[#F23645] font-bold'}>
                        {ord.side} {ord.type}
                      </td>
                      <td className="py-1 text-right text-[#C9D1D9]">
                        <div>{ord.price || 'MKT'}</div>
                        <div className="text-[9px] text-[#8B95A5]">{ord.size}</div>
                      </td>
                      <td className="py-1 text-right">
                        <button
                          type="button"
                          onClick={() => handleCancelSingle(ord)}
                          className="p-1 text-[#F23645] hover:bg-[#F23645]/20 border border-[#F23645]/40"
                          title="Order stornieren"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {rightTab === 'AUDIT' && (
          <div className="flex-1 overflow-y-auto max-h-48 space-y-1 text-[10px]">
            {!status?.auditLog.length ? (
              <div className="text-[#8B95A5] py-6 text-center">Noch keine Pionex Execution-Events.</div>
            ) : (
              status.auditLog.map((entry) => (
                <div key={entry.auditId} className="bg-[#0C1017] border border-[#1B2230] px-2 py-1 space-y-0.5">
                  <div className="flex items-center justify-between text-[9px]">
                    <span className="font-bold text-[#00E5FF] flex items-center gap-1">
                      {entry.action === 'REJECTED' ? (
                        <ShieldAlert className="w-2.5 h-2.5 text-[#F23645]" />
                      ) : (
                        <ShieldCheck className="w-2.5 h-2.5 text-[#089981]" />
                      )}
                      {entry.action}
                    </span>
                    <span className="text-[#8B95A5]">
                      {new Date(entry.timestampUtc).toLocaleTimeString('de-DE', { hour12: false })}
                    </span>
                  </div>
                  <div className="text-[#C9D1D9] text-[9px] leading-snug">{entry.summary}</div>
                </div>
              ))
            )}
          </div>
        )}

        {rightTab === 'QR' && (
          <PionexApiQrHelper
            apiManagementUrl={status?.apiManagementUrl || 'https://www.pionex.com/my-account/api'}
            tradeKeysConfigured={Boolean(status?.tradeKeysConfigured)}
            readOnlyKeysConfigured={Boolean(status?.readOnlyKeysConfigured)}
          />
        )}
      </div>
    </div>
  );
};
