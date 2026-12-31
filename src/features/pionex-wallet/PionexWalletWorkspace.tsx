import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  Shield,
  Wallet,
} from 'lucide-react';
import { usePionexWallet, type PaperSnapshotImportPayload } from './usePionexWallet';
import { PionexCsvImportPanel } from './PionexCsvImportPanel';

interface PionexWalletWorkspaceProps {
  isActive: boolean;
  onImportPaperCapitalSnapshot: (payload: PaperSnapshotImportPayload) => void;
}

type WalletSubTab = 'LIVE_READONLY' | 'CSV_JOURNAL' | 'RECONCILIATION_BRIDGE';

export const PionexWalletWorkspace: React.FC<PionexWalletWorkspaceProps> = ({
  isActive,
  onImportPaperCapitalSnapshot,
}) => {
  const wallet = usePionexWallet(isActive);
  const [subTab, setSubTab] = useState<WalletSubTab>('LIVE_READONLY');
  const [ownerIdInput, setOwnerIdInput] = useState<string>('owner-primary');
  const [passcodeInput, setPasscodeInput] = useState<string>('');
  const [paperNotice, setPaperNotice] = useState<string | null>(null);
  const [paperError, setPaperError] = useState<string | null>(null);
  const [paperBusy, setPaperBusy] = useState<boolean>(false);

  const handlePaperImportClick = async () => {
    setPaperBusy(true);
    setPaperError(null);
    setPaperNotice(null);
    try {
      const payload = await wallet.requestOneTimePaperSnapshot();
      onImportPaperCapitalSnapshot(payload);
      setPaperNotice(
        `Einmaliger Paper-Startkapital-Snapshot übernommen: $${payload.capitalUsd.toFixed(2)} (Stand ${payload.sourceFetchedAtUtc ?? payload.importedAtUtc}). Keine laufende Live-Synchronisierung.`
      );
    } catch (err: any) {
      setPaperError(err?.message || 'Paper-Snapshot konnte nicht übernommen werden.');
    } finally {
      setPaperBusy(false);
    }
  };

  if (!wallet.authenticated) {
    const needsClaim = wallet.authStatus && !wallet.authStatus.configured && wallet.authStatus.authMode === 'FIRST_RUN_CLAIM';
    return (
      <div className="flex-1 overflow-y-auto bg-[#07090E] p-6 font-mono text-[#E6EDF3]">
        <div className="max-w-lg mx-auto bg-[#0C1017] border border-[#1B2230] p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-[#1B2230] pb-3">
            <Lock className="w-4 h-4 text-[#00E5FF]" />
            <div>
              <h1 className="text-xs font-bold uppercase tracking-wider text-[#E6EDF3]">
                PIONEX WALLET (READ-ONLY) · EIGENTÜMER-SCHUTZ
              </h1>
              <p className="text-[10px] text-[#8B95A5]">
                Zugriff auf reale Salden und CSV-Journale erfordert eine explizite Eigentümer-Anmeldung.
              </p>
            </div>
          </div>

          <div className="p-2.5 bg-[#07090E] border border-[#1B2230] text-[10px] text-[#8B95A5] space-y-1">
            <div>• Strikt Nur-Lesen: Keine Order-, Quote-, Transfer- oder Auszahlungsfunktionen.</div>
            <div>• API-Zugangsdaten verbleiben ausschließlich in Server-Umgebungsvariablen.</div>
            <div>• Sitzungstoken wird nur im Arbeitsspeicher gehalten und beim Abmelden gelöscht.</div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void wallet.handleLoginOrClaim(needsClaim ? 'claim' : 'login', ownerIdInput, passcodeInput);
            }}
            className="space-y-3"
          >
            <div>
              <label className="text-[10px] text-[#8B95A5] uppercase block mb-1">Eigentümer-ID</label>
              <input
                type="text"
                value={ownerIdInput}
                onChange={(e) => setOwnerIdInput(e.target.value)}
                required
                className="w-full bg-[#07090E] border border-[#1B2230] px-2.5 py-1.5 text-xs text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
              />
            </div>
            <div>
              <label className="text-[10px] text-[#8B95A5] uppercase block mb-1">
                {needsClaim ? 'Neuen Eigentümer-Passcode festlegen (min. 8 Zeichen)' : 'Eigentümer-Passcode'}
              </label>
              <input
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                required
                minLength={needsClaim ? 8 : 1}
                className="w-full bg-[#07090E] border border-[#1B2230] px-2.5 py-1.5 text-xs text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
              />
            </div>

            {wallet.authError && (
              <div className="p-2 bg-[#F23645]/15 border border-[#F23645] text-[#FCA5A5] text-[10px]">
                {wallet.authError}
              </div>
            )}

            <button
              type="submit"
              disabled={wallet.authBusy}
              className="w-full py-2 bg-[#00E5FF]/20 hover:bg-[#00E5FF]/30 border border-[#00E5FF] text-[#00E5FF] font-bold uppercase text-xs flex items-center justify-center gap-1.5"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>
                {wallet.authBusy
                  ? 'PRÜFE...'
                  : needsClaim
                    ? 'EIGENTÜMER EINRICHTEN & ANMELDEN'
                    : 'ALS EIGENTÜMER ANMELDEN'}
              </span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  const grand = wallet.snapshot?.grandTotal;
  const spot = wallet.snapshot?.spotBalances;

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[#07090E] font-mono text-[#E6EDF3]">
      {/* Header Bar */}
      <div className="bg-[#0C1017] border-b border-[#1B2230] px-4 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <Wallet className="w-4 h-4 text-[#00E5FF]" />
          <span className="text-xs font-bold uppercase tracking-wider">PIONEX WALLET</span>
          <span className="text-[10px] text-[#089981] border border-[#089981]/50 px-1.5 py-0.5 uppercase">
            READ-ONLY · KEIN LIVE-TRADING
          </span>
          <span className="text-[10px] text-[#8B95A5]">
            Eigentümer: {wallet.authStatus?.ownerId ?? ownerIdInput}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-[#07090E] border border-[#1B2230] p-0.5 text-[10px]">
            {(
              [
                ['LIVE_READONLY', 'REALE WALLET (READ-ONLY)'],
                ['CSV_JOURNAL', 'TRANSAKTIONSJOURNAL (CSV/ZIP)'],
                ['RECONCILIATION_BRIDGE', 'ABGLEICH & PAPER-SNAPSHOT'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSubTab(key)}
                className={`px-2 py-1 font-bold whitespace-nowrap ${
                  subTab === key
                    ? 'bg-[#00E5FF]/20 text-[#00E5FF]'
                    : 'text-[#8B95A5] hover:text-[#E6EDF3]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={wallet.snapshotLoading}
            onClick={() => {
              void wallet.fetchSnapshot(true);
              void wallet.fetchJournalAndReconciliation();
            }}
            className="px-2 py-1 bg-[#07090E] border border-[#1B2230] hover:border-[#00E5FF] text-[10px] text-[#00E5FF] flex items-center gap-1 whitespace-nowrap"
          >
            <RefreshCw className={`w-3 h-3 ${wallet.snapshotLoading ? 'animate-spin' : ''}`} />
            <span>AKTUALISIEREN</span>
          </button>

          <button
            type="button"
            onClick={() => void wallet.handleLogout()}
            className="px-2 py-1 bg-[#07090E] border border-[#F23645]/60 text-[#F23645] hover:bg-[#F23645]/15 text-[10px] flex items-center gap-1 whitespace-nowrap"
          >
            <LogOut className="w-3 h-3" />
            <span>ABMELDEN</span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {wallet.snapshotError && (
          <div className="p-2.5 bg-[#F23645]/15 border border-[#F23645] text-[#FCA5A5] text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#F23645] shrink-0" />
            <span>{wallet.snapshotError}</span>
          </div>
        )}

        {wallet.snapshot?.rateLimitedUntilUtc && (
          <div className="p-2.5 bg-[#F59E0B]/15 border border-[#F59E0B] text-[#FCD34D] text-[11px]">
            Rate-Limit aktiv bis {wallet.snapshot.rateLimitedUntilUtc} UTC. Polling automatisch gedrosselt.
          </div>
        )}

        {subTab === 'LIVE_READONLY' && (
          <div className="space-y-4">
            {/* Block A: Official Grand Total (balancesFull) */}
            <section className="bg-[#0C1017] border border-[#1B2230] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2230] pb-2">
                <div className="text-xs font-bold uppercase text-[#00E5FF]">
                  1. OFFIZIELLES GESAMTVERMÖGEN (/api/v1/wallet/balancesFull)
                </div>
                <div className="text-[10px] text-[#8B95A5] tabular-nums">
                  Status: <strong className="text-[#E6EDF3]">{grand?.status ?? 'LADE...'}</strong> ·
                  Stand UTC: {grand?.fetchedAtUtc ?? '—'}
                </div>
              </div>

              {grand?.status === 'NOT_CONFIGURED' && (
                <div className="p-3 bg-[#07090E] border border-[#1B2230] text-[11px] text-[#8B95A5]">
                  Server-Read-Only API-Key ist nicht hinterlegt (<code>PIONEX_API_KEY</code> /{' '}
                  <code>PIONEX_API_SECRET</code>). Du kannst den CSV/ZIP-Import im zweiten Tab jederzeit unabhängig nutzen.
                </div>
              )}

              {grand?.error && grand.status !== 'NOT_CONFIGURED' && (
                <div className="p-2 bg-[#F59E0B]/10 border border-[#F59E0B]/60 text-[10px] text-[#FCD34D]">
                  {grand.error}
                </div>
              )}

              {grand?.data && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 tabular-nums">
                    <div className="bg-[#07090E] border border-[#1B2230] p-3">
                      <div className="text-[10px] text-[#8B95A5] uppercase">OFFIZIELLER GRAND TOTAL (USDT)</div>
                      <div className="text-2xl font-bold text-[#089981] mt-1">
                        {grand.data.grandTotalUsdt} USDT
                      </div>
                    </div>
                    <div className="bg-[#07090E] border border-[#1B2230] p-3">
                      <div className="text-[10px] text-[#8B95A5] uppercase">OFFIZIELLER GRAND TOTAL (BTC)</div>
                      <div className="text-2xl font-bold text-[#00E5FF] mt-1">
                        {grand.data.grandTotalBtc ? `${grand.data.grandTotalBtc} BTC` : '—'}
                      </div>
                    </div>
                  </div>

                  {grand.data.groups.length > 0 && (
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px] tabular-nums">
                      {grand.data.groups.map((g) => (
                        <div key={g.groupKey} className="bg-[#07090E] border border-[#1B2230] p-2">
                          <div className="text-[9px] text-[#8B95A5] uppercase truncate">
                            {g.label} {!g.isKnownGroup ? '(Roh-Gruppe)' : ''}
                          </div>
                          <div className="font-bold text-[#E6EDF3] mt-0.5">{g.totalUsdt} USDT</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Block B: Strictly Separate Spot Balances */}
            <section className="bg-[#0C1017] border border-[#1B2230] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2230] pb-2">
                <div>
                  <div className="text-xs font-bold uppercase text-[#E6EDF3]">
                    2. SPOT-COIN-BESTÄNDE (/api/v1/account/balances · STRIKT GETRENNT VOM GRAND TOTAL)
                  </div>
                  <div className="text-[10px] text-[#8B95A5]">
                    Spot-Coins werden NICHT zusätzlich auf das offizielle Gesamtvermögen addiert.
                  </div>
                </div>
                <div className="text-[10px] text-[#8B95A5] tabular-nums">
                  Status: <strong className="text-[#E6EDF3]">{spot?.status ?? 'LADE...'}</strong> ·
                  Stand UTC: {spot?.fetchedAtUtc ?? '—'}
                </div>
              </div>

              {spot?.error && spot.status !== 'NOT_CONFIGURED' && (
                <div className="p-2 bg-[#F59E0B]/10 border border-[#F59E0B]/60 text-[10px] text-[#FCD34D]">
                  {spot.error}
                </div>
              )}

              {spot?.data ? (
                <div className="overflow-x-auto max-h-96 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-[11px] tabular-nums">
                    <thead className="text-[10px] text-[#8B95A5] border-b border-[#1B2230] uppercase">
                      <tr>
                        <th className="py-1.5">Coin</th>
                        <th className="py-1.5 text-right">Frei (Free)</th>
                        <th className="py-1.5 text-right">Gesperrt (Frozen)</th>
                        <th className="py-1.5 text-right">Spot Gesamt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1B2230]/50">
                      {spot.data.assets.map((row) => (
                        <tr key={row.coin}>
                          <td className="py-1.5 font-bold text-[#00E5FF]">{row.coin}</td>
                          <td className="py-1.5 text-right text-[#E6EDF3]">{row.free}</td>
                          <td className="py-1.5 text-right text-[#F59E0B]">{row.frozen}</td>
                          <td className="py-1.5 text-right font-bold text-[#089981]">{row.total}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-[11px] text-[#8B95A5]">
                  Keine Live-Spot-Bestände verfügbar (kein synthetischer Nullwert erzeugt).
                </div>
              )}
            </section>
          </div>
        )}

        {subTab === 'CSV_JOURNAL' && (
          <PionexCsvImportPanel
            preview={wallet.preview}
            batches={wallet.batches}
            events={wallet.events}
            busy={wallet.importBusy}
            error={wallet.importError}
            lastCommit={wallet.lastCommit}
            onSelectFile={(f) => void wallet.handlePreviewFile(f)}
            onCommit={(src, res) => void wallet.handleCommitPreview(src, res)}
            onCancelPreview={wallet.clearPreview}
            onRollbackBatch={(id) => void wallet.handleRollbackBatch(id)}
          />
        )}

        {subTab === 'RECONCILIATION_BRIDGE' && (
          <div className="space-y-4">
            {/* Explicit One-Time Paper Capital Snapshot Bridge */}
            <section className="bg-[#0C1017] border border-[#1B2230] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2230] pb-2">
                <div className="flex items-center gap-2 text-xs font-bold uppercase text-[#00E5FF]">
                  <ArrowRightLeft className="w-4 h-4" />
                  <span>PAPER-STARTKAPITAL-BRÜCKE (NUR EINMALIGER SNAPSHOT)</span>
                </div>
                <span className="text-[10px] text-[#8B95A5]">Keine automatische Live-Synchronisierung</span>
              </div>

              <p className="text-[11px] text-[#8B95A5]">
                Übernimmt auf ausdrücklichen Klick den aktuellen offiziellen Pionex-Gesamtsaldo (USDT) einmalig als
                Startkapital in dein lokales Paper-/Backtest-Setup. Reale Wallet und Paper-Trading bleiben vollständig getrennt.
              </p>

              <button
                type="button"
                disabled={paperBusy || grand?.status !== 'OK'}
                onClick={() => void handlePaperImportClick()}
                className="px-3 py-1.5 bg-[#089981] hover:bg-[#089981]/90 disabled:opacity-40 text-white font-bold uppercase text-[10px]"
              >
                {paperBusy
                  ? 'ÜBERNEHME...'
                  : 'AKTUELLEN LIVE-SALDO EINMALIG ALS PAPER-STARTKAPITAL IMPORTIEREN'}
              </button>

              {paperNotice && (
                <div className="p-2 bg-[#089981]/15 border border-[#089981] text-[#089981] text-[10px] flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>{paperNotice}</span>
                </div>
              )}
              {paperError && (
                <div className="p-2 bg-[#F23645]/15 border border-[#F23645] text-[#FCA5A5] text-[10px]">
                  {paperError}
                </div>
              )}
            </section>

            {/* Honest Reconciliation Report */}
            <section className="bg-[#0C1017] border border-[#1B2230] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2230] pb-2">
                <div className="flex items-center gap-2 text-xs font-bold uppercase text-[#E6EDF3]">
                  <Shield className="w-4 h-4 text-[#F59E0B]" />
                  <span>ABGLEICH: CSV-JOURNAL VS. LIVE-SPOT-BESTAND</span>
                </div>
                <span
                  className={`text-[10px] font-bold uppercase px-2 py-0.5 border ${
                    wallet.reconciliation?.status === 'RECONCILED'
                      ? 'border-[#089981] text-[#089981]'
                      : 'border-[#F59E0B] text-[#F59E0B]'
                  }`}
                >
                  {wallet.reconciliation?.status ?? 'UNRECONCILED'}
                </span>
              </div>

              {wallet.reconciliation?.reasons.map((r, i) => (
                <div key={i} className="text-[10px] text-[#FCD34D]">
                  • {r}
                </div>
              ))}

              {wallet.reconciliation && wallet.reconciliation.assets.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[10px] tabular-nums">
                    <thead className="text-[#8B95A5] border-b border-[#1B2230] uppercase">
                      <tr>
                        <th className="py-1">Asset</th>
                        <th className="py-1 text-right">CSV Nettofluss</th>
                        <th className="py-1 text-right">Live Spot</th>
                        <th className="py-1 text-right">Differenz</th>
                        <th className="py-1">Hinweis</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1B2230]/50">
                      {wallet.reconciliation.assets.map((row) => (
                        <tr key={row.asset}>
                          <td className="py-1 font-bold text-[#00E5FF]">{row.asset}</td>
                          <td className="py-1 text-right">{row.ledgerNetFlow}</td>
                          <td className="py-1 text-right">{row.liveSpotTotal ?? '—'}</td>
                          <td className="py-1 text-right font-bold">{row.delta ?? '—'}</td>
                          <td className="py-1 text-[#8B95A5]">{row.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-[10px] text-[#8B95A5]">Keine Daten für Abgleich vorhanden.</div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
