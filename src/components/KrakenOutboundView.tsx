import React, { useState } from 'react';
import { Radio, Trash2, Copy, Check, ShieldAlert, Terminal, Zap } from 'lucide-react';
import { KrakenOutboundLogEntry } from '../types/trading';
import type { ExecutionMode } from '../data/symbolRouter';

interface KrakenOutboundViewProps {
  entries: KrakenOutboundLogEntry[];
  onClear: () => void;
  executionMode?: ExecutionMode;
  onSetExecutionMode?: (mode: ExecutionMode) => void;
  credentialStatus?: {
    spotConfigured: boolean;
    futuresConfigured: boolean;
    spotAuth: string;
    futuresAuth: string;
    spotAuthMessage?: string;
    futuresAuthMessage?: string;
  } | null;
}

export const KrakenOutboundView: React.FC<KrakenOutboundViewProps> = ({
  entries,
  onClear,
  executionMode = 'PAPER',
  onSetExecutionMode,
  credentialStatus,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(entries[0]?.id ?? null);
  const [copied, setCopied] = useState(false);

  const selected = entries.find((e) => e.id === selectedId) ?? entries[0] ?? null;

  const handleCopy = async () => {
    if (!selected) return;
    const text = JSON.stringify(selected.payload, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const authHint =
    credentialStatus?.spotAuth === 'invalid' || credentialStatus?.futuresAuth === 'invalid'
      ? 'Keys present but invalid (rotate via `kraken auth set`). LIVE submits will be blocked until fixed.'
      : credentialStatus?.spotConfigured || credentialStatus?.futuresConfigured
        ? 'Credentials configured — LIVE available when auth probe OK.'
        : 'No credentials — LIVE disabled; PAPER only.';

  return (
    <div className="space-y-4">
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-300">
            <Zap className="w-4 h-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-100">Execution mode</div>
            <p className="text-xs text-slate-400 mt-0.5 max-w-xl">{authHint}</p>
            {credentialStatus && (
              <p className="text-[10px] font-mono text-slate-500 mt-1">
                spot={credentialStatus.spotAuth}
                {credentialStatus.spotAuthMessage ? `:${credentialStatus.spotAuthMessage}` : ''} ·
                futures={credentialStatus.futuresAuth}
                {credentialStatus.futuresAuthMessage
                  ? `:${credentialStatus.futuresAuthMessage}`
                  : ''}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onSetExecutionMode?.('PAPER')}
            className={`text-xs px-3 py-1.5 rounded-lg border font-semibold ${
              executionMode === 'PAPER'
                ? 'bg-amber-500/20 border-amber-500/40 text-amber-200'
                : 'border-slate-700 text-slate-400 hover:bg-slate-800'
            }`}
          >
            PAPER
          </button>
          <button
            type="button"
            onClick={() => onSetExecutionMode?.('LIVE')}
            className={`text-xs px-3 py-1.5 rounded-lg border font-semibold ${
              executionMode === 'LIVE'
                ? 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                : 'border-slate-700 text-slate-400 hover:bg-slate-800'
            }`}
          >
            LIVE
          </button>
        </div>
      </div>

      <div
        className={`border rounded-lg p-3 flex items-start gap-3 ${
          executionMode === 'LIVE'
            ? 'bg-rose-500/10 border-rose-500/30'
            : 'bg-amber-500/10 border-amber-500/30'
        }`}
      >
        <ShieldAlert
          className={`w-5 h-5 shrink-0 mt-0.5 ${
            executionMode === 'LIVE' ? 'text-rose-400' : 'text-amber-400'
          }`}
        />
        <div>
          <div
            className={`text-sm font-semibold ${
              executionMode === 'LIVE' ? 'text-rose-200' : 'text-amber-200'
            }`}
          >
            {executionMode === 'LIVE' ? 'LIVE gateway armed' : 'PAPER dry-run monitor'}
          </div>
          <p
            className={`text-xs mt-1 leading-relaxed ${
              executionMode === 'LIVE' ? 'text-rose-100/70' : 'text-amber-100/70'
            }`}
          >
            {executionMode === 'LIVE'
              ? 'Writes go through SymbolRouter → Kraken / Kraken Pro private APIs. Auth failures stay transmitted=false and are labeled clearly.'
              : 'Judge fills map to AddOrder-shaped payloads via the bidirectional gateway. Nothing is submitted until you switch to LIVE with valid keys.'}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm text-slate-200">
          <Radio className="w-4 h-4 text-emerald-400" />
          <span className="font-semibold">Outbound queue</span>
          <span className="font-mono text-xs text-slate-400">{entries.length} entries</span>
        </div>
        <button
          type="button"
          onClick={onClear}
          disabled={entries.length === 0}
          className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Clear log
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-3 py-2 border-b border-slate-800 text-[11px] font-mono text-slate-400 uppercase tracking-wide">
            Kraken / Kraken Pro submissions
          </div>
          {entries.length === 0 ? (
            <div className="p-6 text-center text-slate-500 text-xs font-mono">
              No outbound payloads yet. Start the engine or inject a test signal.
            </div>
          ) : (
            <div className="max-h-[28rem] overflow-y-auto divide-y divide-slate-800/80">
              {entries.map((entry) => {
                const active = selected?.id === entry.id;
                const isLive = entry.mode === 'LIVE';
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => setSelectedId(entry.id)}
                    className={`w-full text-left px-3 py-2.5 transition-colors ${
                      active ? 'bg-slate-800/80' : 'hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-slate-400">
                        {new Date(entry.timestamp).toLocaleTimeString()}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border ${
                            isLive
                              ? entry.transmitted
                                ? 'border-emerald-500/40 text-emerald-300'
                                : 'border-rose-500/40 text-rose-300'
                              : 'border-amber-500/40 text-amber-300'
                          }`}
                        >
                          {isLive
                            ? entry.transmitted
                              ? 'LIVE · sent'
                              : entry.authBlocked
                                ? 'LIVE · auth blocked'
                                : 'LIVE · failed'
                            : 'PAPER'}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded border border-slate-700 text-slate-400">
                          {entry.venue}
                        </span>
                      </div>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-sm">
                      <span
                        className={`font-bold text-xs px-1.5 py-0.5 rounded ${
                          entry.side === 'BUY'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {entry.side}
                      </span>
                      <span className="font-mono text-slate-100">{entry.payload.pair}</span>
                      <span className="font-mono text-slate-400">{entry.payload.volume}</span>
                      <span className="text-[10px] text-blue-400 ml-auto">{entry.executionRoute}</span>
                    </div>
                    {entry.error && (
                      <div className="mt-1 font-mono text-[10px] text-rose-400 truncate">
                        {entry.error}
                      </div>
                    )}
                    <div className="mt-1 font-mono text-[10px] text-slate-500 truncate">
                      transmitted={String(entry.transmitted)} · {entry.httpBody}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden flex flex-col min-h-[20rem]">
          <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 uppercase tracking-wide">
              <Terminal className="w-3.5 h-3.5" />
              Payload detail
            </div>
            {selected && (
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-white"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copied ? 'Copied' : 'Copy JSON'}
              </button>
            )}
          </div>

          {!selected ? (
            <div className="flex-1 flex items-center justify-center text-slate-500 text-xs font-mono p-6">
              Select an entry to inspect the AddOrder body.
            </div>
          ) : (
            <div className="p-3 space-y-3 overflow-y-auto">
              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                <div className="bg-slate-950 border border-slate-800 rounded p-2">
                  <div className="text-slate-500">Endpoint</div>
                  <div className="text-slate-200 break-all mt-0.5">{selected.endpoint}</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded p-2">
                  <div className="text-slate-500">Mode / transmitted</div>
                  <div className="text-amber-300 mt-0.5">
                    {selected.mode} · {String(selected.transmitted)}
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded p-2">
                  <div className="text-slate-500">Route / urgency</div>
                  <div className="text-slate-200 mt-0.5">
                    {selected.executionRoute} · {selected.urgency} · {selected.sliceCount} slices
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded p-2">
                  <div className="text-slate-500">Limit / slip</div>
                  <div className="text-slate-200 mt-0.5">
                    ${selected.limitPrice} · max {selected.maxSlippageBps} bps
                  </div>
                </div>
              </div>

              {selected.error && (
                <div className="bg-rose-950/40 border border-rose-500/30 rounded p-2 text-[11px] font-mono text-rose-300">
                  {selected.error}
                </div>
              )}

              <pre className="bg-slate-950 border border-slate-800 rounded-lg p-3 text-[11px] font-mono text-emerald-300/90 overflow-x-auto">
                {JSON.stringify(selected.payload, null, 2)}
              </pre>

              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                  application/x-www-form-urlencoded body
                </div>
                <code className="block bg-slate-950 border border-slate-800 rounded-lg p-3 text-[11px] font-mono text-slate-300 break-all">
                  {selected.httpBody}
                </code>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
