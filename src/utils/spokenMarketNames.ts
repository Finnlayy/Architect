/**
 * Shared Spoken Asset & Venue Normalizer for Hands-Free Remote Trading Voice Cues.
 * Converts technical tickers (e.g. BTCUSDT.P, PORTO/USDT) and venue tags into natural
 * German radio dispatches with concrete timeframes and exact percentages.
 */

const SPOKEN_ASSET_MAP: Record<string, string> = {
  BTC: 'Bitcoin',
  XBT: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  XRP: 'Ripple',
  ADA: 'Cardano',
  DOGE: 'Dogecoin',
  AVAX: 'Avalanche',
  DOT: 'Polkadot',
  LINK: 'Chainlink',
  LTC: 'Litecoin',
  BCH: 'Bitcoin Cash',
  SUI: 'Sui',
  TON: 'Toncoin',
  TRX: 'Tron',
  PEPE: 'Pepe',
  SHIB: 'Shiba Inu',
  WIF: 'Dogwifhat',
  ARB: 'Arbitrum',
  OP: 'Optimism',
  APT: 'Aptos',
  NEAR: 'Near',
  INJ: 'Injective',
  HYPE: 'Hype',
  BNB: 'BNB',
  UNI: 'Uniswap',
  AAVE: 'Aave',
  TIA: 'Celestia',
  SEI: 'Sei',
  BONK: 'Bonk',
  PORTO: 'Porto',
  NVDA: 'Nvidia',
  AAPL: 'Apple',
  TSLA: 'Tesla',
  MSFT: 'Microsoft',
  AMZN: 'Amazon',
  META: 'Meta',
  GOOGL: 'Google',
  GOOG: 'Google',
  NIO: 'Nio',
  AMD: 'AMD',
  PLTR: 'Palantir',
  COIN: 'Coinbase',
  MSTR: 'MicroStrategy',
  SPY: 'S und P 500',
  QQQ: 'Nasdaq',
  EURUSD: 'Euro-Dollar',
  GBPUSD: 'Pfund-Dollar',
  USDJPY: 'Dollar-Yen',
  XAUUSD: 'Gold',
  XAGUSD: 'Silber',
};

const KEEP_UPPER_ACRONYMS = new Set([
  'AMD',
  'BNB',
  'IBM',
  'TSM',
  'ARM',
  'XRP',
  'LTC',
  'BCH',
  'ETC',
  'EOS',
  'MKR',
  'CRV',
  'GMX',
  'DYDX',
  'FTM',
  'ICP',
  'FIL',
  'RNDR',
  'GRT',
  'IMX',
  'ENS',
  'LDO',
  'SNX',
  'YFI',
  'ZEC',
  'XMR',
  'XLM',
  'VET',
  'QNT',
  'THETA',
  'HBAR',
  'ALGO',
  'XTZ',
  'KAVA',
  'COMP',
  'ANKR',
  'CHZ',
  'WLD',
  'JUP',
  'PYTH',
  'JTO',
  'STRK',
  'ZK',
  'ENA',
  'W',
  'AI',
  'TAO',
  'FET',
  'AGIX',
  'AKT',
]);

export function toSpokenAssetName(rawSymbol: string): string {
  const cleaned = (rawSymbol || '').trim().toUpperCase();
  if (!cleaned) return 'Bitcoin';

  const compactPair = cleaned.replace(/[\s/_.-]+/g, '');
  if (SPOKEN_ASSET_MAP[compactPair]) {
    return SPOKEN_ASSET_MAP[compactPair];
  }

  const base = cleaned
    .replace(/USDT\.P$/i, '')
    .replace(/USD\.P$/i, '')
    .replace(/\/(USDT|USDC|USD|EUR|BTC|ETH|SOL)$/i, '')
    .replace(/-(USDT|USDC|USD|EUR)$/i, '')
    .replace(/(USDT|USDC)$/i, '')
    .replace(/[^A-Z0-9]/g, '')
    .trim();

  if (base && SPOKEN_ASSET_MAP[base]) {
    return SPOKEN_ASSET_MAP[base];
  }

  const token = base || cleaned;
  // Pronounceable 4+ letter tokens (e.g. PORTO, RENDER, JUPITER, BARCA) read naturally in Title Case
  if (
    token.length >= 4 &&
    !KEEP_UPPER_ACRONYMS.has(token) &&
    /^[A-Z]+$/.test(token) &&
    /[AEIOUY]/.test(token)
  ) {
    return token.charAt(0) + token.slice(1).toLowerCase();
  }
  return token;
}

export function toSpokenVenuePhrase(rawProviderOrNote?: string): string {
  const upper = (rawProviderOrNote || '').toUpperCase();
  if (upper.includes('PIONEX')) return 'auf Pionex';
  if (upper.includes('KRAKEN')) return 'auf Kraken';
  if (upper.includes('BINANCE')) return 'auf Binance';
  if (upper.includes('BYBIT')) return 'auf Bybit';
  if (upper.includes('OKX')) return 'auf OKX';
  if (upper.includes('MEXC')) return 'auf MEXC';
  if (upper.includes('HYPERLIQUID')) return 'auf Hyperliquid';
  if (upper.includes('DEX')) return 'on-chain';
  if (upper.includes('ALPACA') || upper.includes('YAHOO') || upper.includes('MSN')) {
    return 'an der Börse';
  }
  return 'am Markt';
}

export function formatSpokenPct(rawPct: number): string {
  const abs = Math.abs(rawPct);
  if (!Number.isFinite(abs)) return '0 Prozent';
  const rounded = abs >= 10 ? abs.toFixed(1) : abs >= 0.1 ? abs.toFixed(1) : abs.toFixed(2);
  const cleaned = rounded.replace(/\.0$/, '').replace('.', ',');
  return `${cleaned} Prozent`;
}

export function normalizeWindowLabel(rawLabel?: string): string {
  const s = (rawLabel || '').trim().toLowerCase();
  if (!s) return 'auf 24-Stunden-Sicht';
  if (s.includes('5 min') || s === '5m') return 'in den letzten 5 Minuten';
  if (s.includes('15 min') || s === '15m') return 'in den letzten 15 Minuten';
  if (s.includes('min')) {
    return s.startsWith('in ') ? rawLabel!.trim() : `in den letzten ${rawLabel!.trim()}`;
  }
  if (s.includes('1 stunde') || s.includes('1h') || s.includes('stunde')) {
    return 'in der letzten Stunde';
  }
  if (s.includes('24')) return 'auf 24-Stunden-Sicht';
  return rawLabel!.trim();
}

export type RemoteCueDirection = 'UP' | 'DOWN' | 'FLAT';

export function buildRemoteCueSentence(opts: {
  symbol: string;
  direction: RemoteCueDirection;
  venueHint?: string;
  strength?: 'STRONG' | 'MODERATE';
  variantIndex?: number;
  isSecondary?: boolean;
  changePct?: number;
  windowLabel?: string;
  shortChangePct?: number;
  shortWindowLabel?: string;
}): string {
  const asset = toSpokenAssetName(opts.symbol);
  const venue = toSpokenVenuePhrase(opts.venueHint);
  const idx = Math.abs(Math.floor(opts.variantIndex ?? 0));

  const hasShort =
    typeof opts.shortChangePct === 'number' &&
    Number.isFinite(opts.shortChangePct) &&
    Math.abs(opts.shortChangePct) >= 0.2;
  const hasMain =
    typeof opts.changePct === 'number' &&
    Number.isFinite(opts.changePct) &&
    Math.abs(opts.changePct) >= 0.2;

  // Prefer genuine short-window move (e.g. 5 minutes) whenever available
  const primaryPct = hasShort ? opts.shortChangePct! : hasMain ? opts.changePct! : null;
  const primaryWindow = hasShort
    ? normalizeWindowLabel(opts.shortWindowLabel || 'in den letzten 5 Minuten')
    : normalizeWindowLabel(opts.windowLabel || 'auf 24-Stunden-Sicht');

  const effectiveDir: RemoteCueDirection =
    primaryPct !== null
      ? primaryPct > 0.15
        ? 'UP'
        : primaryPct < -0.15
        ? 'DOWN'
        : opts.direction
      : opts.direction;

  if (opts.isSecondary) {
    if (primaryPct !== null && effectiveDir !== 'FLAT') {
      const pctText = formatSpokenPct(primaryPct);
      if (effectiveDir === 'UP') {
        const secUp = [
          `Außerdem ist ${asset} ${venue} ${primaryWindow} um ${pctText} gestiegen.`,
          `Daneben legt ${asset} ${venue} ${primaryWindow} um ${pctText} zu.`,
        ];
        return secUp[idx % secUp.length];
      }
      const secDown = [
        `Außerdem ist ${asset} ${venue} ${primaryWindow} um ${pctText} gefallen.`,
        `Daneben gibt ${asset} ${venue} ${primaryWindow} um ${pctText} nach.`,
      ];
      return secDown[idx % secDown.length];
    }
    return '';
  }

  // Primary concrete announcement with exact timeframe + exact percentage
  if (primaryPct !== null && effectiveDir !== 'FLAT') {
    const pctText = formatSpokenPct(primaryPct);
    const hasSecondary24hContext =
      hasShort &&
      hasMain &&
      Math.abs(opts.changePct!) >= 1.5 &&
      Math.sign(opts.changePct!) === Math.sign(opts.shortChangePct!) &&
      Math.abs(opts.changePct! - opts.shortChangePct!) >= 0.8;
    const contextTail = hasSecondary24hContext
      ? Math.abs(opts.changePct!) >= 15
        ? ` Auf 24-Stunden-Sicht liegt der Kurs bereits ${opts.changePct! >= 0 ? 'plus' : 'minus'} ${formatSpokenPct(opts.changePct!)}.`
        : ` Auf 24-Stunden-Sicht sind das ${opts.changePct! >= 0 ? 'plus' : 'minus'} ${formatSpokenPct(opts.changePct!)}.`
      : '';

    if (effectiveDir === 'UP') {
      const pool = [
        `${asset} ist ${venue} ${primaryWindow} um ${pctText} gestiegen.${contextTail}`,
        `Update zu ${asset}: ${venue} liegt der Kurs ${primaryWindow} mit ${pctText} im Plus.${contextTail}`,
        `${asset} legt ${venue} ${primaryWindow} um ${pctText} zu.${contextTail}`,
      ];
      return pool[idx % pool.length].trim();
    }

    const pool = [
      `${asset} ist ${venue} ${primaryWindow} um ${pctText} gefallen.${contextTail}`,
      `Warnung zu ${asset}: ${venue} liegt der Kurs ${primaryWindow} mit ${pctText} im Minus.${contextTail}`,
      `${asset} gibt ${venue} ${primaryWindow} um ${pctText} nach.${contextTail}`,
    ];
    return pool[idx % pool.length].trim();
  }

  if (opts.direction === 'UP') {
    return `${asset} tendiert ${venue} aktuell leicht nach oben, eine konkrete Prozentbewegung über den Schwellwert steht noch aus.`;
  }
  if (opts.direction === 'DOWN') {
    return `${asset} tendiert ${venue} aktuell leicht nach unten, eine konkrete Prozentbewegung über den Schwellwert steht noch aus.`;
  }

  const flatPool = [
    `Am Markt ist es gerade ruhig — bei ${asset} gibt es aktuell keine klare Prozentbewegung, erstmal abwarten.`,
    `Kurzer Check: Bei ${asset} bewegt sich ${venue} momentan unter einem halben Prozent, lieber abwarten.`,
  ];
  return flatPool[idx % flatPool.length];
}

export function isQuietWaitText(text?: string | null): boolean {
  const lower = (text || '').toLowerCase();
  if (!lower.trim()) return true;
  return (
    /keine klare richtung|noch keine klare bewegung|keine klare prozentbewegung|unter einem halben prozent|ist es gerade ruhig|aktuell ruhig|einfach abwarten|erstmal abwarten|lieber abwarten/.test(
      lower
    )
  );
}

export function inferCueDirectionFromText(text?: string | null): RemoteCueDirection {
  const lower = (text || '').toLowerCase();
  if (isQuietWaitText(lower)) return 'FLAT';
  if (
    /nach oben|gestiegen|steigt|zugelegt|legt .* zu|im plus|aufwärts|kaufdruck|ausbruch.*oben|long/.test(
      lower
    )
  ) {
    return 'UP';
  }
  if (
    /nach unten|gefallen|fällt|gesunken|verloren|abgegeben|gibt .* nach|im minus|abwärts|verkaufsdruck|rutscht|short/.test(
      lower
    )
  ) {
    return 'DOWN';
  }
  return 'FLAT';
}

export type PredictionFollowUpOutcome =
  | 'INVALIDATED'
  | 'RECOVERED_BREAKOUT'
  | 'STILL_INVALIDATED'
  | 'CONFIRMED_30M'
  | 'STALLED_30M'
  | 'INVALIDATED_30M';

export function buildPredictionFollowUpSentence(opts: {
  symbol: string;
  direction: RemoteCueDirection;
  outcome: PredictionFollowUpOutcome;
  venueHint?: string;
  variantIndex?: number;
  willRecheck15m?: boolean;
  movePct?: number;
  maxFavorablePct?: number;
}): string {
  const asset = toSpokenAssetName(opts.symbol);
  const venue = toSpokenVenuePhrase(opts.venueHint);
  const dirLabel = opts.direction === 'UP' ? 'nach oben' : opts.direction === 'DOWN' ? 'nach unten' : '';
  const idx = Math.abs(Math.floor(opts.variantIndex ?? 0));

  const hasMove = typeof opts.movePct === 'number' && Number.isFinite(opts.movePct);
  const movePhrase = hasMove
    ? opts.movePct! >= 0
      ? ` und liegt aktuell ${formatSpokenPct(opts.movePct!)} im Gewinn zur Ansage`
      : ` und liegt aktuell ${formatSpokenPct(opts.movePct!)} gegen die Ansage`
    : '';

  switch (opts.outcome) {
    case 'INVALIDATED': {
      const recheckTail = opts.willRecheck15m
        ? ' Ich prüfe in 15 Minuten noch einmal nach, ob der Ausbruch doch noch kommt.'
        : ' Erstmal abwarten.';
      const pool = [
        `Revision zu ${asset}: Die Ansage von vorhin ${dirLabel} wurde ${venue} invalidiert${movePhrase}.${recheckTail}`,
        `Update zu ${asset}: Der Ausbruch ${dirLabel} ist ${venue} abgeflacht und gebrochen${movePhrase}.${recheckTail}`,
      ];
      return pool[idx % pool.length].replace(/\s+/g, ' ').trim();
    }
    case 'RECOVERED_BREAKOUT': {
      const pool = [
        `15-Minuten-Check zu ${asset}: Entwarnung — der Ausbruch ${dirLabel} hat ${venue} doch noch gezündet${movePhrase}.`,
        `Nachprüfung zu ${asset}: Die Bewegung ${dirLabel} hat sich ${venue} durchgesetzt${movePhrase}.`,
      ];
      return pool[idx % pool.length].replace(/\s+/g, ' ').trim();
    }
    case 'STILL_INVALIDATED': {
      const pool = [
        `15-Minuten-Check zu ${asset}: Die Prognose bleibt invalidiert${movePhrase}, kein neuer Ausbruch. Weiter abwarten.`,
        `Nachprüfung zu ${asset}: Die alte Ansage ${dirLabel} bleibt gebrochen${movePhrase}, kein Follow-Through.`,
      ];
      return pool[idx % pool.length].replace(/\s+/g, ' ').trim();
    }
    case 'CONFIRMED_30M': {
      const pool = [
        `30-Minuten-Bilanz zu ${asset}: Die Ansage ${dirLabel} hat zugetroffen${movePhrase}.`,
        `Check zu ${asset}: Die Prognose von vorhin ${dirLabel} ist ${venue} sauber aufgegangen${movePhrase}.`,
      ];
      return pool[idx % pool.length].replace(/\s+/g, ' ').trim();
    }
    case 'STALLED_30M': {
      const pool = [
        `30-Minuten-Bilanz zu ${asset}: Der Kurs ist ${venue} zum Stillstand gekommen${movePhrase}.`,
        `Check zu ${asset}: Nach der letzten Ansage herrscht ${venue} aktuell Stillstand${movePhrase}.`,
      ];
      return pool[idx % pool.length].replace(/\s+/g, ' ').trim();
    }
    case 'INVALIDATED_30M': {
      const pool = [
        `30-Minuten-Bilanz zu ${asset}: Die Aussage ${dirLabel} hat sich nicht gehalten und ist invalidiert${movePhrase}.`,
        `Check zu ${asset}: Die frühere Richtung ${dirLabel} ist ${venue} gebrochen${movePhrase}.`,
      ];
      return pool[idx % pool.length].replace(/\s+/g, ' ').trim();
    }
  }
}
