export interface PionexCredentials { key: string; secret: string }
export function resolvePionexCredentials(env = process.env): PionexCredentials | null {
  const key = env.PIONEX_API_KEY?.trim();
  const secret = env.PIONEX_API_SECRET?.trim();
  return key && secret ? { key, secret } : null;
}
export interface TradingConfig {
  liveEnabled: boolean;
  allowedSymbols: string[];
  maxOrder: string;
  maxExposure: string;
  feeBps: string;
  paperFeeBps: string;
}
export function tradingConfig(env = process.env): TradingConfig {
  return {
    liveEnabled: env.PIONEX_LIVE_TRADING_ENABLED === 'true' && env.VERCEL_ENV !== 'preview',
    allowedSymbols: (env.PIONEX_ALLOWED_SYMBOLS || '').split(',').map((v) => v.trim()).filter(Boolean),
    maxOrder: env.PIONEX_MAX_ORDER_NOTIONAL_USDT || '',
    maxExposure: env.PIONEX_MAX_EXPOSURE_USDT || '',
    feeBps: env.PIONEX_LIVE_FEE_ALLOWANCE_BPS || '',
    paperFeeBps: env.PIONEX_PAPER_FEE_BPS || '10',
  };
}
