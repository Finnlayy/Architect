import React, { useEffect, useMemo, useRef } from 'react';
import {
  AreaSeries,
  ColorType,
  CrosshairMode,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
} from 'lightweight-charts';
import type { EquityCurvePoint } from '../../types/terminal';
import { buildEquityBundle, type SanitizedBar } from './lwcDataSanitizer';
import {
  THEME_CHANGE_EVENT,
  getActiveThemeTokens,
} from '../../theme/themeStore';

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(139, 149, 165, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface LwcSingleSeriesViewProps {
  mode: 'EQUITY' | 'DRAWDOWN';
  bars: SanitizedBar[];
  equityCurve: EquityCurvePoint[];
  initialCapital: number;
  showShadowEquity: boolean;
  height?: number;
}

export const LwcSingleSeriesView: React.FC<LwcSingleSeriesViewProps> = React.memo(({
  mode,
  bars,
  equityCurve,
  initialCapital,
  showShadowEquity,
  height = 445,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);

  const bundle = useMemo(
    () => buildEquityBundle(bars, equityCurve, initialCapital),
    [bars, equityCurve, initialCapital]
  );

  const eqSeriesRef = useRef<ReturnType<IChartApi['addSeries']> | null>(null);
  const bmSeriesRef = useRef<ReturnType<IChartApi['addSeries']> | null>(null);
  const shSeriesRef = useRef<ReturnType<IChartApi['addSeries']> | null>(null);
  const ddSeriesRef = useRef<ReturnType<IChartApi['addSeries']> | null>(null);
  const didFitRef = useRef<boolean>(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const theme = getActiveThemeTokens();
    const chart = createChart(el, {
      width: el.clientWidth || 800,
      height,
      layout: {
        background: { type: ColorType.Solid, color: theme.bgCanvas },
        textColor: theme.textMuted,
        fontFamily: 'JetBrains Mono, ui-monospace, SFMono-Regular, monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: theme.gridColor },
        horzLines: { color: theme.gridColor },
      },
      rightPriceScale: {
        borderColor: theme.border,
        minimumWidth: 88,
      },
      timeScale: {
        borderColor: theme.border,
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: hexToRgba(theme.accentPrimary, 0.45),
          style: LineStyle.Dashed,
          labelBackgroundColor: theme.bgElevated,
        },
        horzLine: {
          color: hexToRgba(theme.textMuted, 0.35),
          style: LineStyle.Dashed,
          labelBackgroundColor: theme.bgElevated,
        },
      },
    });
    chartRef.current = chart;
    didFitRef.current = false;

    if (mode === 'EQUITY') {
      const eqSeries = chart.addSeries(AreaSeries, {
        lineColor: theme.accentBull,
        topColor: hexToRgba(theme.accentBull, 0.28),
        bottomColor: hexToRgba(theme.accentBull, 0.02),
        lineWidth: 2,
      });
      eqSeries.createPriceLine({
        price: initialCapital,
        color: theme.borderStrong,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'BASIS',
      });
      eqSeriesRef.current = eqSeries;
      bmSeriesRef.current = chart.addSeries(LineSeries, {
        color: theme.textMuted,
        lineWidth: 1,
      });
      shSeriesRef.current = chart.addSeries(LineSeries, {
        color: theme.vwap,
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
      });
      ddSeriesRef.current = null;
    } else {
      const ddSeries = chart.addSeries(AreaSeries, {
        lineColor: theme.accentBear,
        topColor: hexToRgba(theme.accentBear, 0.04),
        bottomColor: hexToRgba(theme.accentBear, 0.32),
        lineWidth: 2,
      });
      ddSeries.createPriceLine({
        price: 0,
        color: theme.borderStrong,
        lineWidth: 1,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: '0%',
      });
      ddSeriesRef.current = ddSeries;
      eqSeriesRef.current = null;
      bmSeriesRef.current = null;
      shSeriesRef.current = null;
    }

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (containerRef.current && chartRef.current) {
              chartRef.current.applyOptions({
                width: Math.max(320, containerRef.current.clientWidth),
                height,
              });
            }
          })
        : null;
    observer?.observe(el);

    return () => {
      observer?.disconnect();
      chart.remove();
      chartRef.current = null;
      eqSeriesRef.current = null;
      bmSeriesRef.current = null;
      shSeriesRef.current = null;
      ddSeriesRef.current = null;
    };
  }, [mode, height, initialCapital]);

  // Live theme sync without destroying/recreating chart
  useEffect(() => {
    const onThemeChange = () => {
      const theme = getActiveThemeTokens();
      chartRef.current?.applyOptions({
        layout: {
          background: { type: ColorType.Solid, color: theme.bgCanvas },
          textColor: theme.textMuted,
        },
        grid: {
          vertLines: { color: theme.gridColor },
          horzLines: { color: theme.gridColor },
        },
        rightPriceScale: { borderColor: theme.border },
        timeScale: { borderColor: theme.border },
        crosshair: {
          vertLine: {
            color: hexToRgba(theme.accentPrimary, 0.45),
            labelBackgroundColor: theme.bgElevated,
          },
          horzLine: {
            color: hexToRgba(theme.textMuted, 0.35),
            labelBackgroundColor: theme.bgElevated,
          },
        },
      });
      eqSeriesRef.current?.applyOptions({
        lineColor: theme.accentBull,
        topColor: hexToRgba(theme.accentBull, 0.28),
        bottomColor: hexToRgba(theme.accentBull, 0.02),
      });
      bmSeriesRef.current?.applyOptions({ color: theme.textMuted });
      shSeriesRef.current?.applyOptions({ color: theme.vwap });
      ddSeriesRef.current?.applyOptions({
        lineColor: theme.accentBear,
        topColor: hexToRgba(theme.accentBear, 0.04),
        bottomColor: hexToRgba(theme.accentBear, 0.32),
      });
    };
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
  }, []);

  useEffect(() => {
    if (mode === 'EQUITY') {
      eqSeriesRef.current?.setData(bundle.equityPoints);
      bmSeriesRef.current?.setData(bundle.benchmarkPoints);
      shSeriesRef.current?.setData(showShadowEquity ? bundle.shadowPoints : []);
    } else {
      ddSeriesRef.current?.setData(bundle.drawdownPoints);
    }
    if (!didFitRef.current && bundle.equityPoints.length > 0 && chartRef.current) {
      chartRef.current.timeScale().fitContent();
      didFitRef.current = true;
    }
  }, [mode, bundle, showShadowEquity]);

  return (
    <div className="relative w-full bg-[#07090E] lwc-fade-enter" style={{ height }}>
      <div ref={containerRef} className="w-full h-full" />
      <div className="absolute top-2 left-3 z-10 flex items-center gap-2 font-mono tabular-nums text-[10px] pointer-events-none">
        {mode === 'EQUITY' ? (
          <>
            <span className="text-[#10B981] font-semibold">EQUITY</span>
            <span className="text-[#E6EDF3]">${bundle.latestEquity.toFixed(2)}</span>
            <span className="text-[#566173]">·</span>
            <span className={bundle.totalReturnPct >= 0 ? 'text-[#10B981]' : 'text-[#F23645]'}>
              {bundle.totalReturnPct >= 0 ? '+' : ''}
              {bundle.totalReturnPct.toFixed(2)}%
            </span>
            <span className="text-[#566173]">·</span>
            <span className="text-[#94A3B8]">Benchmark ${bundle.latestBenchmark.toFixed(2)}</span>
          </>
        ) : (
          <>
            <span className="text-[#F23645] font-semibold">DRAWDOWN</span>
            <span className="text-[#E6EDF3]">-{bundle.latestDrawdownPct.toFixed(2)}%</span>
            <span className="text-[#566173]">·</span>
            <span className="text-[#94A3B8]">Max -{bundle.maxDrawdownPct.toFixed(2)}%</span>
          </>
        )}
      </div>
    </div>
  );
});
