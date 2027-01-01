import React, { useRef, useState } from 'react';
import { Play, RotateCcw, SlidersHorizontal, Square, Upload, Zap } from 'lucide-react';
import type {
  PineExecutionMode,
  PineIndicatorSignalMapping,
  PineInputMeta,
  PineInputValue,
  PineLiveSession,
  PineRunInfo,
} from '../types/terminal';

interface PineControlsProps {
  /** A script of the user drives the active strategy. */
  isApplied: boolean;
  /** The editor holds changes that are not applied yet. */
  isDirty: boolean;
  isBusy: boolean;
  pine: PineRunInfo | undefined;
  tradesCount: number;
  inputs: Record<string, PineInputValue>;
  executionMode?: PineExecutionMode;
  signalMapping?: PineIndicatorSignalMapping;
  live: PineLiveSession | null;
  onApply: () => void;
  onLoadFile: (file: File) => void;
  onReset: () => void;
  onChangeInput: (id: string, value: PineInputValue) => void;
  onChangeExecutionMode?: (mode: PineExecutionMode) => void;
  onChangeSignalMapping?: (mapping: PineIndicatorSignalMapping) => void;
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
  executionMode = 'AUTO',
  signalMapping,
  live,
  onApply,
  onLoadFile,
  onReset,
  onChangeInput,
  onChangeExecutionMode,
  onChangeSignalMapping,
  onToggleLive,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const running = Boolean(live?.running);
  const openTrades = live?.trades.filter((t) => t.exitTime === undefined).length ?? 0;
  const locked = isBusy || running;
  const availablePlots = pine?.availablePlots || [];
  const activeMapping = signalMapping || pine?.resolvedSignalMapping || {};

  return (
    <div
      className={`mb-1.5 space-y-1.5 shrink-0 transition-colors ${
        isDragOver ? 'ring-1 ring-[#00E5FF] bg-[#00E5FF]/5 p-1' : ''
      }`}
      onDragOver={(e) => {
        if (locked) return;
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (locked) return;
        const dropped = (Array.from(e.dataTransfer.files || []) as File[]).find((f) =>
          /\.(pine|txt)$/i.test(f.name)
        );
        if (dropped) onLoadFile(dropped);
      }}
    >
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
                      pine.executionMode === 'INDICATOR_SIGNAL_ENGINE'
                        ? ' (Indikator → OMEGA Engine)'
                        : pine.kind === 'indicator'
                          ? ' (Indikator, keine Signal-Plots)'
                          : tradesCount === 0
                            ? ' · keine Trades in diesem Zeitraum (Symbol, Zeitrahmen und Eingaben prüfen)'
                            : ' (PineTS Broker)'
                    }`
                  : ''
              : 'Signale aus der eingebauten Logik · .pine per Klick oder Drag & Drop laden'}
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
      {isApplied && pine?.kind === 'indicator' && availablePlots.length > 0 && onChangeSignalMapping && (
        <details className="border border-[#1B2230] bg-[#07090E]">
          <summary className="px-2 py-0.5 text-[10px] font-mono text-[#00E5FF] cursor-pointer flex items-center gap-1.5">
            <SlidersHorizontal className="w-3 h-3 inline" />
            <span>
              INDIKATOR SIGNAL-MAPPING ({availablePlots.length} Plots ·{' '}
              {executionMode === 'PINETS_BROKER' ? 'Nur Chart-Overlay' : 'OMEGA Fill-Engine'})
            </span>
          </summary>
          <div className="px-2 py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[10px] font-mono text-[#8B95A5]">
            {onChangeExecutionMode && (
              <label className="flex items-center gap-1">
                <span>Modus</span>
                <select
                  value={executionMode}
                  disabled={locked || isDirty}
                  onChange={(e) => onChangeExecutionMode(e.target.value as PineExecutionMode)}
                  className="bg-[#0C1017] border border-[#1B2230] px-1 py-0.5 text-[10px] text-[#E6EDF3]"
                >
                  <option value="AUTO">Auto (Signal-Engine)</option>
                  <option value="INDICATOR_SIGNAL_ENGINE">Signal-Engine erzwingen</option>
                  <option value="PINETS_BROKER">Nur Indikator (0 Trades)</option>
                </select>
              </label>
            )}
            {(
              [
                ['longPlot', 'Long Entry'],
                ['shortPlot', 'Short Entry'],
                ['exitLongPlot', 'Exit Long'],
                ['exitShortPlot', 'Exit Short'],
              ] as Array<[keyof PineIndicatorSignalMapping, string]>
            ).map(([field, label]) => (
              <label key={field} className="flex items-center gap-1">
                <span>{label}</span>
                <select
                  value={activeMapping[field] || ''}
                  disabled={locked || isDirty || executionMode === 'PINETS_BROKER'}
                  onChange={(e) => {
                    const next: PineIndicatorSignalMapping = {
                      ...activeMapping,
                      [field]: e.target.value || undefined,
                    };
                    onChangeSignalMapping(next);
                  }}
                  className="bg-[#0C1017] border border-[#1B2230] px-1 py-0.5 text-[10px] text-[#E6EDF3] max-w-[140px]"
                >
                  <option value="">— aus —</option>
                  {availablePlots.map((plotName) => (
                    <option key={plotName} value={plotName}>
                      {plotName}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </details>
      )}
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
