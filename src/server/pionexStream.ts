/**
 * Pionex price stream (read only). The public stream carries the prices and needs no key.
 * With PIONEX_API_KEY and PIONEX_API_SECRET a signed connection stays open next to it.
 * This module never sends orders.
 */
import crypto from 'node:crypto';
import WebSocket from 'ws';

const PUBLIC_URL = 'wss://ws.pionex.com/wsPub';
const PRIVATE_PATH = '/ws';
/** The server pings every 15 s; without any message for this long the connection is dead. */
const SILENCE_LIMIT_MS = 45_000;
const MAX_RETRY_MS = 60_000;
const PRICE_MAX_AGE_MS = 60_000;

/** Markets of the app that Pionex trades. */
export const PIONEX_STREAM_SYMBOLS = [
  ...'BTC ETH SOL AVAX HYPE PEPE KAS ONDO TAO BONK AERO CAKE WIF LINK DOGE SUI XRP ZEC ADA DOT'.split(' ').map((b) => `${b}_USDT`),
  ...'BTC PEPE KAS ZEC'.split(' ').map((b) => `${b}_USDT_PERP`),
];

type Channel = 'public' | 'private';
type ChannelState = { connected: boolean; reconnects: number; lastMessageAt: number; lastError: string };

const prices = new Map<string, { price: number; at: number }>();
const state: Record<Channel, ChannelState> = {
  public: { connected: false, reconnects: 0, lastMessageAt: 0, lastError: '' },
  private: { connected: false, reconnects: 0, lastMessageAt: 0, lastError: '' },
};

/** Last trade price of a Pionex symbol such as BTC_USDT, or 0 when older than a minute. */
export function getPionexStreamPrice(pionexSymbol: string): number {
  const row = prices.get(pionexSymbol);
  return row && Date.now() - row.at <= PRICE_MAX_AGE_MS ? row.price : 0;
}

export function getPionexStreamStatus() {
  return {
    keyConfigured: Boolean(process.env.PIONEX_API_KEY && process.env.PIONEX_API_SECRET),
    symbolsWithPrice: [...prices.keys()].filter((s) => getPionexStreamPrice(s) > 0).length,
    public: { ...state.public },
    private: { ...state.private },
  };
}

export function signedPrivateUrl(key: string, secret: string, timestamp: number): string {
  const path = `${PRIVATE_PATH}?key=${key}&timestamp=${timestamp}`;
  const signature = crypto.createHmac('sha256', secret).update(`${path}websocket_auth`).digest('hex');
  return `wss://ws.pionex.com${path}&signature=${signature}`;
}

function run(channel: Channel, url: () => string, topics: object[], onMessage: (msg: any) => void): void {
  const s = state[channel];
  let failures = 0;

  const connect = () => {
    const ws = new WebSocket(url(), { handshakeTimeout: 10_000 });
    s.lastMessageAt = Date.now();
    const watchdog = setInterval(() => {
      if (Date.now() - s.lastMessageAt > SILENCE_LIMIT_MS) ws.terminate();
    }, 5_000);
    watchdog.unref();

    ws.on('open', () => {
      s.connected = true;
      // Pionex closes the connection (1008 rate limit) when many subscriptions arrive at once
      topics.forEach((topic, i) =>
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 'SUBSCRIBE', ...topic }));
        }, i * 250)
      );
    });
    ws.on('message', (raw) => {
      s.lastMessageAt = Date.now();
      let msg: any;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.op === 'PING') {
        ws.send(JSON.stringify({ op: 'PONG', timestamp: Date.now() }));
        failures = 0;
        return;
      }
      if (msg.type === 'ERROR' || msg.op === 'CLOSE') s.lastError = String(msg.message || msg.code || msg.op);
      onMessage(msg);
    });
    ws.on('error', (err) => {
      // Never log the URL: it contains the key and the signature.
      s.lastError = err.message.replace(/key=\S+/g, 'key=***');
    });
    ws.on('close', (code, reason) => {
      s.lastError = `${code} ${reason.toString()}`.trim() || s.lastError;
      clearInterval(watchdog);
      s.connected = false;
      s.reconnects += 1;
      failures += 1;
      if (failures === 1 || failures % 10 === 0) {
        console.warn(`[Pionex Stream] ${channel} getrennt, verbinde neu. ${s.lastError}`);
      }
      setTimeout(connect, Math.min(MAX_RETRY_MS, 1_000 * 2 ** Math.min(failures - 1, 6)));
    });
  };
  connect();
}

let started = false;
export function startPionexStream(pionexSymbols: string[]): void {
  if (started) return;
  started = true;
  const symbols = [...new Set(pionexSymbols)];
  run('public', () => PUBLIC_URL, symbols.map((symbol) => ({ topic: 'TRADE', symbol })), (msg) => {
    if (msg.topic !== 'TRADE' || !Array.isArray(msg.data)) return;
    const price = Number(msg.data[0]?.price);
    if (price > 0) prices.set(String(msg.symbol), { price, at: Date.now() });
  });

  const key = process.env.PIONEX_API_KEY;
  const secret = process.env.PIONEX_API_SECRET;
  if (key && secret && symbols.length) {
    // Account data that arrives here is not used; the subscription only keeps the connection busy.
    run('private', () => signedPrivateUrl(key, secret, Date.now()), [{ topic: 'ORDER', symbol: symbols[0] }], () => {});
  }
}
