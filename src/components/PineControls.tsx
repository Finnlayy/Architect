import React, { useRef } from 'react';
import { Play, RotateCcw, Square, Upload, Zap } from 'lucide-react';
import type { PineInputMeta, PineInputValue, PineLiveSession, PineRunInfo } from '../types/terminal';

interface PineControlsProps {
  /** A script of the user drives the active strategy. */
  isApplied: boolean;
  /** The editor holds changes that are not applied yet. */
  isDirty: boolean;
  isBusy: boolean;
  pine: PineRunInfo | undefined;
  tradesCount: number;
  inputs: Record<string, PineInputValue>;
  live: PineLiveSession | null;
  onApply: () => void;
  onLoadFile: (file: File) => void;
  onReset: () => void;
  onChangeInput: (id: string, value: PineInputValue) => void;
  onToggleLive: () => void;
}

const BUTTON =
  'px-2 py-0.5 bg-[#0C1017] border border-[#1B2230] text-[10px] font-mono flex items-center gap-1 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed';

export const PineInputField: React.FC<{
  meta: PineInputMeta;
  value: PineInputValue;
  disabled: boolean;
  onChange: (value: PineInputValue) => void;
}> = ({ meta, value, disabled, onChange }) => {
  const field =
    'bg-[#0C1017] border border-[#1B2230] px-1 py-0.5 text-[10px] font-mono text-[#E6EDF3] focus:outline-none focus:border-[#A855F7]';
  if (typeof meta.defval === 'boolean') {
    return (
      <input
        type="checkbox"
        aria-label={meta.title}
        checked={value === true}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    );
  }
  if (meta.options?.length) {
    return (
      <select
        aria-label={meta.title}
        value={String(value)}
        disabled={disabled}
        onChange={(e) => onChange(meta.options!.find((o) => String(o) === e.target.value)!)}
        className={field}
      >
        {meta.options.map((o) => (
          <option key={String(o)} value={String(o)}>
            {String(o)}
          </option>
        ))}
      </select>
    );
  }
  const isNumber = typeof meta.defval === 'number';
  const commit = (el: HTMLInputElement) => {
    const next = isNumber ? Number(el.value) : el.value;
    const invalid =
      isNumber &&
      (el.value.trim() === '' ||
        !Number.isFinite(next) ||
        (meta.minval !== undefined && Number(next) < meta.minval) ||
        (meta.maxval !== undefined && Number(next) > meta.maxval));
    if (invalid) el.value = String(value);
    else if (next !== value) onChange(next);
  };
  return (
    <input
      key={String(value)}
      type={isNumber ? 'number' : 'text'}
      aria-label={meta.title}
      defaultValue={String(value)}
      min={meta.minval}
      max={meta.maxval}
      step={isNumber ? meta.step || 'any' : undefined}
      disabled={disabled}
      onBlur={(e) => commit(e.target)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit(e.currentTarget);
      }}
      className={`${field} w-20`}
    />
  );
};

export const PineControls: React.FC<PineControlsProps> = ({
  isApplied,
  isDirty,
  isBusy,
  pine,
  tradesCount,
  inputs,
  live,
  onApply,
  onLoadFile,
  onReset,
  onChangeInput,
  onToggleLive,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const running = Boolean(live?.running);
  const openTrades = live?.trades.filter((t) => t.exitTime === undefined).length ?? 0;
  const locked = isBusy || running;

  return (
    <div className="mb-1.5 space-y-1.5 shrink-0">
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={onApply}
          disabled={locked || (isApplied && !isDirty)}
          className={`${BUTTON} text-[#A855F7] hover:border-[#A855F7] font-bold`}
        >
          <Zap className="w-3 h-3" />
          <span>AUF CHART ANWENDEN</span>
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={locked}
          className={`${BUTTON} text-[#00E5FF] hover:border-[#00E5FF]`}
        >
          <Upload className="w-3 h-3" />
          <span>.PINE LADEN</span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".pine,.txt"
          aria-label="Pine-Datei laden"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) onLoadFile(file);
          }}
        />
        {isApplied && (
          <>
            <button
              type="button"
              onClick={onReset}
              disabled={locked}
              className={`${BUTTON} text-[#8B95A5] hover:border-[#8B95A5]`}
            >
              <RotateCcw className="w-3 h-3" />
              <span>EINGEBAUTE LOGIK</span>
            </button>
          </>
        )}
        {(running || (isApplied ? pine?.kind !== 'indicator' : !isDirty)) && (
          <button
            type="button"
            onClick={onToggleLive}
            disabled={!running && (isBusy || isDirty)}
            className={`${BUTTON} font-bold ${
              running ? 'text-[#F23645] hover:border-[#F23645]' : 'text-[#089981] hover:border-[#089981]'
            }`}
          >
            {running ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            <span>{running ? 'AUSFÜHRUNG STOPPEN' : 'AUSFÜHREN (PAPIER)'}</span>
          </button>
        )}
        <span className="text-[10px] font-mono text-[#8B95A5]">
          {running
            ? `Läuft seit ${new Date(live!.startedAt).toLocaleString('de-DE')} · ${live!.trades.length} Trades, ${openTrades} offen`
            : isApplied
              ? isDirty
                ? 'Geändert, noch nicht angewendet'
                : pine
                  ? `Signale aus "${pine.title}"${
                      pine.kind === 'indicator'
                        ? ' (Indikator, keine Trades)'
                        : tradesCount === 0
                          ? ' · keine Trades in diesem Zeitraum (Symbol, Zeitrahmen und Eingaben prüfen)'
                          : ''
                    }`
                  : ''
              : 'Signale aus der eingebauten Logik'}
        </span>
      </div>
      {live?.lastError && (
        <div role="alert" className="text-[10px] font-mono text-[#F59E0B]">
          {live.lastError}
        </div>
      )}
      {isApplied && pine?.warnings.map((w) => (
        <div key={w} className="text-[10px] font-mono text-[#F59E0B]">
          {w}
        </div>
      ))}
      {isApplied && Boolean(pine?.inputs.length) && (
        <details className="border border-[#1B2230] bg-[#07090E]">
          <summary className="px-2 py-0.5 text-[10px] font-mono text-[#8B95A5] cursor-pointer">
            EINGABEN ({pine!.inputs.length})
          </summary>
          <div className="px-2 py-1 max-h-32 overflow-y-auto flex flex-wrap gap-x-3 gap-y-1">
            {pine!.inputs.map((meta) => (
              <label key={meta.id} className="flex items-center gap-1 text-[10px] font-mono text-[#8B95A5]">
                <span>{meta.title}</span>
                <PineInputField
                  meta={meta}
                  value={inputs[meta.id] ?? meta.defval}
                  disabled={locked || isDirty}
                  onChange={(value) => onChangeInput(meta.id, value)}
                />
              </label>
            ))}
          </div>
        </details>
      )}
    </div>
  );
};
