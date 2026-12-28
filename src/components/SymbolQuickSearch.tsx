import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CmcIntelligencePayload,
  DataProviderId,
  PionexUniversePayload,
  ScreenerScheduleStatus,
  StrategyDefinition,
} from '../types/terminal';
import { ArrowRight, Check, ChevronDown, GripHorizontal, Pin, PinOff, Search, Star, X } from 'lucide-react';
import {
  isSymbolSearchFavorite,
  listSymbolSearchFavorites,
  loadSymbolSearchFavoriteState,
  recordSymbolSearchSelection,
  saveSymbolSearchFavoriteState,
  type SymbolSearchFavoriteState,
} from '../features/symbol-search/symbolSearchFavorites';

type SourceFilter = 'ALL' | 'FAVORITES' | 'SCREENER' | 'PIONEX' | 'CMC_DEX';

export interface SymbolSearchOption {
  symbol: string;
  label: string;
  sourceBucket: 'SCREENER' | 'PIONEX' | 'CMC_DEX';
  sourceDetail: string;
  searchTokens: string;
  baseAsset: string;
  price?: number;
  change24hPct?: number;
  volume24hUsd?: number;
  cmcRank?: number;
}

interface SymbolQuickSearchProps {
  activeSymbol: string;
  activeProvider: DataProviderId;
  screenerStatus: ScreenerScheduleStatus | null;
  pionexData: PionexUniversePayload | null;
  cmcData: CmcIntelligencePayload | null;
  strategies: StrategyDefinition[];
  isJobRunning?: boolean;
  onSelectSymbol: (symbol: string) => void;
}

function formatCompactPrice(val?: number): string {
  if (val === undefined || !Number.isFinite(val) || val <= 0) return '—';
  if (val >= 1000) {
    return `$${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (val >= 1) return `$${val.toFixed(4)}`;
  if (val >= 0.01) return `$${val.toFixed(5)}`;
  return `$${val.toFixed(7)}`;
}

function formatCompactVolume(val?: number): string {
  if (val === undefined || !Number.isFinite(val) || val <= 0) return '—';
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `$${(val / 1e3).toFixed(1)}K`;
  return `$${Math.round(val)}`;
}

function extractBaseAsset(sym: string): string {
  const upper = sym.toUpperCase().trim();
  if (upper.endsWith('_USDT_PERP')) return upper.slice(0, -10);
  if (upper.endsWith('_USDT')) return upper.slice(0, -5);
  if (upper.endsWith('USDT.P')) return upper.slice(0, -6);
  if (upper.includes('/')) return upper.split('/')[0];
  if (upper.endsWith('USDT') && upper.length > 4) return upper.slice(0, -4);
  if (upper.endsWith('USD') && upper.length > 3) return upper.slice(0, -3);
  return upper;
}

function normalizeSearchKey(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export const SymbolQuickSearch: React.FC<SymbolQuickSearchProps> = ({
  activeSymbol,
  activeProvider,
  screenerStatus,
  pionexData,
  cmcData,
  strategies,
  isJobRunning = false,
  onSelectSymbol,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [keepOpen, setKeepOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('ALL');
  const [favoriteState, setFavoriteState] = useState<SymbolSearchFavoriteState>(() =>
    loadSymbolSearchFavoriteState(typeof window === 'undefined' ? null : window.localStorage)
  );
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ mouseX: number; mouseY: number; startX: number; startY: number } | null>(
    null
  );

  // Build unified deduplicated symbol directory across Screener, Pionex (Spot+Perp), CMC, DEX & Saved Strategies
  const allOptions = useMemo<SymbolSearchOption[]>(() => {
    const byKey = new Map<string, SymbolSearchOption>();

    const upsert = (opt: SymbolSearchOption) => {
      const key = opt.symbol.toUpperCase();
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, opt);
        return;
      }
      byKey.set(key, {
        ...existing,
        price: existing.price ?? opt.price,
        change24hPct: existing.change24hPct ?? opt.change24hPct,
        volume24hUsd: Math.max(existing.volume24hUsd || 0, opt.volume24hUsd || 0) || undefined,
        cmcRank: existing.cmcRank ?? opt.cmcRank,
        searchTokens: `${existing.searchTokens} ${opt.searchTokens}`,
      });
    };

    // 1. Screener Universe
    for (const row of screenerStatus?.tickers || []) {
      const base = extractBaseAsset(row.symbol);
      upsert({
        symbol: row.symbol,
        label: row.name,
        sourceBucket: 'SCREENER',
        sourceDetail: `${row.provider} · ${row.category.replace('CRYPTO_', '')}`,
        searchTokens: `${row.symbol} ${row.name} ${base} ${base}/USDT ${base}USDT ${row.provider}`.toUpperCase(),
        baseAsset: base,
        price: row.price,
        change24hPct: row.change24hPct,
        volume24hUsd: row.volume24hUsd,
        cmcRank: row.cmcRank,
      });
    }

    // 2. Pionex Full USDT Universe (Spot & Perpetuals, e.g. ACTUSDT.P / ACT_USDT_PERP)
    for (const row of pionexData?.tickers || []) {
      const base = row.baseAsset || extractBaseAsset(row.canonicalSymbol);
      upsert({
        symbol: row.canonicalSymbol,
        label: `Pionex ${row.marketType === 'PERP' ? 'Perpetual' : 'Spot'}`,
        sourceBucket: 'PIONEX',
        sourceDetail: `PIONEX ${row.marketType}`,
        searchTokens: `${row.canonicalSymbol} ${row.symbol} ${base} ${base}/USDT ${base}-USDT ${base}_USDT ${base}USDT.P PIONEX ${row.marketType}`.toUpperCase(),
        baseAsset: base,
        price: row.price,
        change24hPct: row.change24hPct,
        volume24hUsd: row.amount24hUsd,
      });
    }

    // 3. CoinMarketCap Ranked Assets
    for (const asset of cmcData?.rankedAssets || []) {
      const base = asset.symbol.toUpperCase();
      const sym = base === 'BTC' || base === 'ETH' || base === 'SOL' ? `${base}/USD` : `${base}/USDT`;
      upsert({
        symbol: sym,
        label: asset.name,
        sourceBucket: 'CMC_DEX',
        sourceDetail: `CMC #${asset.cmcRank}`,
        searchTokens: `${sym} ${base} ${base}/USDT ${base}/USD ${asset.name} CMC`.toUpperCase(),
        baseAsset: base,
        price: asset.price,
        change24hPct: asset.change24hPct,
        volume24hUsd: asset.volume24hUsd,
        cmcRank: asset.cmcRank,
      });
    }

    // 4. CoinMarketCap DEX Pairs
    for (const dex of cmcData?.dexPairs || []) {
      const base = dex.baseToken.toUpperCase();
      upsert({
        symbol: dex.pairSymbol,
        label: `${dex.dexName} (${dex.network})`,
        sourceBucket: 'CMC_DEX',
        sourceDetail: `DEX · ${dex.network}`,
        searchTokens: `${dex.pairSymbol} ${base} ${base}/USDT ${dex.dexName} ${dex.network} DEX`.toUpperCase(),
        baseAsset: base,
        price: dex.priceUsd,
        change24hPct: dex.change24hPct,
        volume24hUsd: dex.volume24hUsd,
      });
    }

    // 5. Saved Strategy Symbols
    for (const strat of strategies) {
      if (!strat.symbol) continue;
      const base = extractBaseAsset(strat.symbol);
      upsert({
        symbol: strat.symbol.toUpperCase(),
        label: strat.name,
        sourceBucket: 'SCREENER',
        sourceDetail: 'STRATEGIE',
        searchTokens: `${strat.symbol} ${strat.name} ${base}`.toUpperCase(),
        baseAsset: base,
      });
    }

    return Array.from(byKey.values());
  }, [screenerStatus, pionexData, cmcData, strategies]);

  const counts = useMemo(() => {
    let screener = 0;
    let pionex = 0;
    let cmcDex = 0;
    for (const opt of allOptions) {
      if (opt.sourceBucket === 'SCREENER') screener++;
      else if (opt.sourceBucket === 'PIONEX') pionex++;
      else cmcDex++;
    }
    return { total: allOptions.length, screener, pionex, cmcDex };
  }, [allOptions]);

  const favoriteSymbols = useMemo(() => listSymbolSearchFavorites(favoriteState), [favoriteState]);

  const filteredOptions = useMemo(() => {
    const rawQ = query.trim().toUpperCase();
    const normQ = normalizeSearchKey(rawQ);
    const queryBase = rawQ ? extractBaseAsset(rawQ) : '';
    const favoriteRank = new Map<string, number>(favoriteSymbols.map((sym, idx) => [sym, idx]));

    const optionBySymbol = new Map(allOptions.map((opt) => [opt.symbol.toUpperCase(), opt]));
    const favoriteOptions: SymbolSearchOption[] = favoriteSymbols.map((sym) => {
      const existing = optionBySymbol.get(sym);
      if (existing) return existing;
      return {
        symbol: sym,
        label: 'Favorit aus wiederholter Suche',
        sourceBucket: 'SCREENER',
        sourceDetail: 'Favorit',
        searchTokens: `${sym} ${extractBaseAsset(sym)} FAVORIT`,
        baseAsset: extractBaseAsset(sym),
      };
    });

    const extraFavorites = favoriteOptions.filter(
      (opt) => !optionBySymbol.has(opt.symbol.toUpperCase())
    );
    const pool =
      sourceFilter === 'ALL'
        ? [...extraFavorites, ...allOptions]
        : sourceFilter === 'FAVORITES'
          ? favoriteOptions
          : allOptions.filter((o) => o.sourceBucket === sourceFilter);

    if (!rawQ) {
      return [...pool]
        .sort((a, b) => {
          const aFav = favoriteRank.has(a.symbol.toUpperCase()) ? 1 : 0;
          const bFav = favoriteRank.has(b.symbol.toUpperCase()) ? 1 : 0;
          if (aFav !== bFav) return bFav - aFav;
          if (aFav && bFav) {
            return (favoriteRank.get(a.symbol.toUpperCase()) ?? 0) - (favoriteRank.get(b.symbol.toUpperCase()) ?? 0);
          }
          const aActive = a.symbol.toUpperCase() === activeSymbol.toUpperCase() ? 1 : 0;
          const bActive = b.symbol.toUpperCase() === activeSymbol.toUpperCase() ? 1 : 0;
          if (aActive !== bActive) return bActive - aActive;
          const aScr = a.sourceBucket === 'SCREENER' ? 1 : 0;
          const bScr = b.sourceBucket === 'SCREENER' ? 1 : 0;
          if (aScr !== bScr) return bScr - aScr;
          return (b.volume24hUsd || 0) - (a.volume24hUsd || 0);
        })
        .slice(0, 120);
    }

    const scored: Array<{ opt: SymbolSearchOption; score: number }> = [];
    for (const opt of pool) {
      const symUpper = opt.symbol.toUpperCase();
      const normSym = normalizeSearchKey(symUpper);

      let score = 0;
      if (symUpper === rawQ || normSym === normQ) {
        score = 1000;
      } else if (opt.baseAsset === rawQ || (queryBase && opt.baseAsset === queryBase)) {
        score = 850;
      } else if (symUpper.startsWith(rawQ) || normSym.startsWith(normQ)) {
        score = 700;
      } else if (opt.baseAsset.startsWith(rawQ)) {
        score = 620;
      } else if (opt.searchTokens.includes(rawQ) || (normQ && normSym.includes(normQ))) {
        score = 450;
      }

      if (score > 0) {
        if (favoriteRank.has(opt.symbol.toUpperCase())) score += 80;
        if (opt.sourceBucket === 'SCREENER') score += 30;
        if (opt.volume24hUsd) {
          score += Math.min(25, Math.log10(Math.max(10, opt.volume24hUsd)) * 2.5);
        }
        scored.push({ opt, score });
      }
    }

    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, 120)
      .map((s) => s.opt);
  }, [allOptions, query, sourceFilter, activeSymbol, favoriteSymbols]);

  const cleanTypedQuery = query.trim().toUpperCase();
  const hasExactMatch = useMemo(() => {
    if (!cleanTypedQuery) return true;
    return filteredOptions.some((o) => o.symbol.toUpperCase() === cleanTypedQuery);
  }, [filteredOptions, cleanTypedQuery]);

  // Global Ctrl+K / Cmd+K shortcut + Escape to close
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsOpen((prev) => !prev);
      } else if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [isOpen]);

  // Focus input when pop-up opens
  useEffect(() => {
    if (isOpen) {
      setHighlightedIdx(0);
      const timer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 15);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen]);

  useEffect(() => {
    setHighlightedIdx(0);
  }, [query, sourceFilter]);

  // Drag handlers for moving the external pop-up freely
  useEffect(() => {
    if (!isDragging) return;
    const handleMouseMove = (e: MouseEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      const dx = e.clientX - start.mouseX;
      const dy = e.clientY - start.mouseY;
      const maxX = Math.max(120, window.innerWidth * 0.42);
      const maxY = Math.max(100, window.innerHeight * 0.4);
      setDragOffset({
        x: Math.max(-maxX, Math.min(maxX, start.startX + dx)),
        y: Math.max(-maxY, Math.min(maxY, start.startY + dy)),
      });
    };
    const handleMouseUp = () => {
      setIsDragging(false);
      dragStartRef.current = null;
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging]);

  const startDrag = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      dragStartRef.current = {
        mouseX: e.clientX,
        mouseY: e.clientY,
        startX: dragOffset.x,
        startY: dragOffset.y,
      };
      setIsDragging(true);
    },
    [dragOffset]
  );

  const commitSelection = (sym: string) => {
    const clean = sym.trim().toUpperCase();
    if (!clean) return;
    setFavoriteState((prev) => {
      const next = recordSymbolSearchSelection(prev, clean, Date.now());
      saveSymbolSearchFavoriteState(typeof window === 'undefined' ? null : window.localStorage, next);
      return next;
    });
    if (!keepOpen) {
      setIsOpen(false);
      setQuery('');
    }
    onSelectSymbol(clean);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (filteredOptions.length > 0 && cleanTypedQuery) {
      const target = filteredOptions[Math.min(highlightedIdx, filteredOptions.length - 1)];
      if (target) {
        commitSelection(target.symbol);
        return;
      }
    }
    if (cleanTypedQuery) {
      commitSelection(cleanTypedQuery);
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((prev) =>
        filteredOptions.length === 0 ? 0 : Math.min(filteredOptions.length - 1, prev + 1)
      );
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((prev) => Math.max(0, prev - 1));
    }
  };

  const popupModal =
    isOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${
              keepOpen ? 'pointer-events-none' : 'bg-black/60 backdrop-blur-[1px]'
            }`}
            onMouseDown={(e) => {
              if (!keepOpen && e.target === e.currentTarget) {
                setIsOpen(false);
              }
            }}
          >
            <div
              ref={modalRef}
              role="dialog"
              aria-modal={!keepOpen}
              aria-label="Markt- & Symbol-Suche Pop-up"
              style={{ transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)` }}
              className="pointer-events-auto w-[680px] max-w-[95vw] max-h-[80vh] bg-[#0C1017] border border-[#2A3548] shadow-[0_24px_64px_rgba(0,0,0,0.8)] flex flex-col select-none"
            >
              {/* Pop-up Window Header (Draggable) */}
              <div
                onMouseDown={startDrag}
                className="px-3.5 py-2.5 bg-[#07090E] border-b border-[#1B2230] flex items-center justify-between gap-3 cursor-move shrink-0"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <GripHorizontal className="w-3.5 h-3.5 text-[#8B95A5] shrink-0" />
                  <Search className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />
                  <span className="text-xs font-bold tracking-wide text-[#E6EDF3] whitespace-nowrap">
                    Markt- &amp; Symbol-Suche
                  </span>
                  <span className="text-[11px] font-mono text-[#8B95A5] truncate hidden sm:inline">
                    · {counts.total} Märkte · Aktiv: <span className="text-[#00E5FF]">{activeSymbol}</span>
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setKeepOpen((prev) => !prev)}
                    title={
                      keepOpen
                        ? 'Pop-up schließt nach Auswahl automatisch'
                        : 'Pop-up angepinnt & offen lassen, während der Chart im Hintergrund wechselt'
                    }
                    className={`px-2 py-1 border text-[10px] font-mono font-semibold flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                      keepOpen
                        ? 'bg-[#00E5FF]/15 border-[#00E5FF] text-[#00E5FF]'
                        : 'bg-[#0C1017] border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
                    }`}
                  >
                    {keepOpen ? <Pin className="w-3 h-3" /> : <PinOff className="w-3 h-3" />}
                    <span>{keepOpen ? 'Offen lassen: AN' : 'Offen lassen'}</span>
                  </button>

                  {dragOffset.x !== 0 || dragOffset.y !== 0 ? (
                    <button
                      type="button"
                      onClick={() => setDragOffset({ x: 0, y: 0 })}
                      className="px-2 py-1 bg-[#0C1017] border border-[#1B2230] text-[10px] font-mono text-[#8B95A5] hover:text-[#E6EDF3] whitespace-nowrap shrink-0"
                    >
                      Zentrieren
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    aria-label="Symbol-Suche schließen"
                    className="p-1 bg-[#0C1017] border border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3] hover:border-[#2E3A52]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Search Input & Source Tabs */}
              <form
                onSubmit={handleSubmit}
                className="p-3 border-b border-[#1B2230] bg-[#090D14] space-y-2.5 shrink-0"
              >
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 flex items-center">
                    <Search className="w-4 h-4 text-[#8B95A5] absolute left-2.5 pointer-events-none" />
                    <input
                      ref={inputRef}
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={handleInputKeyDown}
                      placeholder="Symbol suchen oder direkt eingeben (z.B. ACT/USDT, SOL, BTCUSDT.P)..."
                      className="w-full bg-[#07090E] border border-[#1B2230] focus:border-[#00E5FF] pl-8 pr-7 py-2 text-xs font-mono text-[#E6EDF3] placeholder-[#6B7280] focus:outline-none"
                    />
                    {query && (
                      <button
                        type="button"
                        onClick={() => {
                          setQuery('');
                          inputRef.current?.focus();
                        }}
                        aria-label="Suche leeren"
                        className="absolute right-2 text-[#8B95A5] hover:text-[#E6EDF3]"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={!cleanTypedQuery && filteredOptions.length === 0}
                    className="px-3.5 py-2 bg-[#00E5FF]/15 hover:bg-[#00E5FF]/25 border border-[#00E5FF]/70 text-xs font-mono font-bold text-[#00E5FF] uppercase whitespace-nowrap shrink-0 disabled:opacity-40"
                  >
                    {isJobRunning ? 'Neu laden' : 'Laden'}
                  </button>
                </div>

                {/* Source Filter Segmented Tabs */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSourceFilter('ALL')}
                      className={`px-2.5 py-1 border whitespace-nowrap transition-colors ${
                        sourceFilter === 'ALL'
                          ? 'bg-[#131924] border-[#00E5FF]/70 text-[#00E5FF] font-bold'
                          : 'bg-[#07090E] border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      Alle ({counts.total})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSourceFilter('FAVORITES')}
                      className={`px-2.5 py-1 border whitespace-nowrap transition-colors ${
                        sourceFilter === 'FAVORITES'
                          ? 'bg-[#131924] border-[#F59E0B]/70 text-[#F59E0B] font-bold'
                          : 'bg-[#07090E] border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      Favoriten ({favoriteSymbols.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSourceFilter('SCREENER')}
                      className={`px-2.5 py-1 border whitespace-nowrap transition-colors ${
                        sourceFilter === 'SCREENER'
                          ? 'bg-[#131924] border-[#00E5FF]/70 text-[#00E5FF] font-bold'
                          : 'bg-[#07090E] border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      Screener ({counts.screener})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSourceFilter('PIONEX')}
                      className={`px-2.5 py-1 border whitespace-nowrap transition-colors ${
                        sourceFilter === 'PIONEX'
                          ? 'bg-[#131924] border-[#00E5FF]/70 text-[#00E5FF] font-bold'
                          : 'bg-[#07090E] border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      Pionex ({counts.pionex})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSourceFilter('CMC_DEX')}
                      className={`px-2.5 py-1 border whitespace-nowrap transition-colors ${
                        sourceFilter === 'CMC_DEX'
                          ? 'bg-[#131924] border-[#00E5FF]/70 text-[#00E5FF] font-bold'
                          : 'bg-[#07090E] border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      CMC / DEX ({counts.cmcDex})
                    </button>
                  </div>

                  <span className="text-[10px] text-[#8B95A5] tabular-nums">
                    {filteredOptions.length} Treffer
                  </span>
                </div>
              </form>

              {/* Direct Cascade Entry Banner for Any Typed Symbol */}
              {cleanTypedQuery && !hasExactMatch && (
                <button
                  type="button"
                  onClick={() => commitSelection(cleanTypedQuery)}
                  className="w-full px-3.5 py-2.5 bg-[#00E5FF]/10 hover:bg-[#00E5FF]/20 border-b border-[#1B2230] flex items-center justify-between text-left transition-colors shrink-0"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-mono font-bold text-[#00E5FF] truncate">
                      Direkt laden: {cleanTypedQuery}
                    </div>
                    <div className="text-[11px] text-[#8B95A5]">
                      Automatischer Abruf über Pionex · MEXC · Binance · Kraken Kaskade
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#00E5FF] shrink-0 ml-2" />
                </button>
              )}

              {/* Column Header Row */}
              <div className="px-3.5 py-1.5 bg-[#07090E] border-b border-[#1B2230] grid grid-cols-[1fr_92px_104px_84px] gap-2 text-[10px] font-mono uppercase text-[#8B95A5] shrink-0">
                <span>Symbol · Quelle</span>
                <span className="text-right">24h Vol</span>
                <span className="text-right">Preis</span>
                <span className="text-right">24h %</span>
              </div>

              {/* Scrollable Results Table */}
              <div className="flex-1 min-h-[220px] max-h-[420px] overflow-y-auto divide-y divide-[#1B2230]/60">
                {filteredOptions.length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-[#8B95A5]">
                    {cleanTypedQuery ? (
                      <span>
                        Kein lokaler Treffer für{' '}
                        <span className="font-mono text-[#E6EDF3]">{cleanTypedQuery}</span> — oben
                        klicken oder Enter drücken, um direkt über die Börsen-Kaskade zu laden.
                      </span>
                    ) : sourceFilter === 'FAVORITES' ? (
                      <span>Noch keine Favoriten. Ein Symbol wird Favorit, sobald du es zweimal suchst.</span>
                    ) : (
                      <span>Märkte werden geladen...</span>
                    )}
                  </div>
                ) : (
                  filteredOptions.map((opt, idx) => {
                    const isSelected = opt.symbol.toUpperCase() === activeSymbol.toUpperCase();
                    const isHighlighted = idx === highlightedIdx;
                    const priceLabel = formatCompactPrice(opt.price);
                    const volLabel = formatCompactVolume(opt.volume24hUsd);
                    const hasPct =
                      opt.change24hPct !== undefined && Number.isFinite(opt.change24hPct);
                    const pctPositive = (opt.change24hPct || 0) >= 0;

                    return (
                      <button
                        key={`${opt.sourceBucket}_${opt.symbol}`}
                        type="button"
                        onMouseEnter={() => setHighlightedIdx(idx)}
                        onClick={() => commitSelection(opt.symbol)}
                        className={`w-full px-3.5 py-2 grid grid-cols-[1fr_92px_104px_84px] items-center gap-2 text-left transition-colors ${
                          isSelected
                            ? 'bg-[#00E5FF]/12'
                            : isHighlighted
                            ? 'bg-[#131924]'
                            : 'hover:bg-[#131924]/70'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-mono font-bold text-[#E6EDF3] truncate">
                              {opt.symbol}
                            </span>
                            {isSymbolSearchFavorite(favoriteState, opt.symbol) && (
                              <Star className="w-3 h-3 text-[#F59E0B] fill-[#F59E0B] shrink-0" />
                            )}
                            {isSelected && <Check className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />}
                          </div>
                          <div className="text-[11px] text-[#8B95A5] truncate">
                            <span>{opt.sourceDetail}</span>
                            {opt.label && opt.label !== opt.symbol && (
                              <>
                                <span className="mx-1">·</span>
                                <span>{opt.label}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="text-right text-[11px] font-mono tabular-nums text-[#8B95A5]">
                          {volLabel}
                        </div>

                        <div className="text-right text-[11px] font-mono font-semibold tabular-nums text-[#E6EDF3]">
                          {priceLabel}
                        </div>

                        <div
                          className={`text-right text-[11px] font-mono tabular-nums ${
                            !hasPct
                              ? 'text-[#8B95A5]'
                              : pctPositive
                              ? 'text-[#089981]'
                              : 'text-[#F23645]'
                          }`}
                        >
                          {!hasPct
                            ? '—'
                            : `${pctPositive ? '+' : ''}${opt.change24hPct!.toFixed(2)}%`}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Footer Shortcuts Bar */}
              <div className="px-3.5 py-1.5 bg-[#07090E] border-t border-[#1B2230] flex items-center justify-between gap-2 text-[10px] font-mono text-[#8B95A5] shrink-0">
                <span>Enter: Laden · ↑↓: Navigieren · Esc: Schließen</span>
                <span>Titelzeile ziehen zum Verschieben · Ctrl+K</span>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-label="Symbol Schnellauswahl"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        title={`Symbol-Suche als Pop-up öffnen (${counts.total} Märkte · Shortcut: Ctrl+K)`}
        className={`h-7 px-2.5 bg-[#07090E] border text-xs font-mono font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
          isOpen
            ? 'border-[#00E5FF] text-[#00E5FF]'
            : 'border-[#1B2230] hover:border-[#2E3A52] text-[#E6EDF3]'
        }`}
      >
        <Search className="w-3 h-3 text-[#00E5FF] shrink-0" />
        <span className="max-w-[120px] truncate">{activeSymbol}</span>
        <span className="text-[10px] text-[#8B95A5] hidden xl:inline">{activeProvider}</span>
        <ChevronDown
          className={`w-3 h-3 text-[#8B95A5] transition-transform ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {popupModal}
    </div>
  );
};
