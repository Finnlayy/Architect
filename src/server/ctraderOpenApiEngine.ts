import tls from 'node:tls';
import path from 'node:path';
import crypto from 'node:crypto';
import protobuf from 'protobufjs';
import type {
  CtraderAccountSummary,
  CtraderDealRecord,
  CtraderEnvironment,
  CtraderOpenPosition,
} from '../types/terminal.ts';

const CTRADER_HOSTS: Record<CtraderEnvironment, string> = {
  DEMO: 'demo.ctraderapi.com',
  LIVE: 'live.ctraderapi.com',
};
const CTRADER_PORT = 5035;
const HEARTBEAT_PAYLOAD_TYPE = 51;
const ERROR_RES_PAYLOAD_TYPE = 50;
const REQUEST_TIMEOUT_MS = 14_000;

interface ProtoCodecs {
  ProtoMessage: protobuf.Type;
  ProtoErrorRes: protobuf.Type;
  ProtoHeartbeatEvent: protobuf.Type;
  ProtoOAApplicationAuthReq: protobuf.Type;
  ProtoOAApplicationAuthRes: protobuf.Type;
  ProtoOAGetAccountListByAccessTokenReq: protobuf.Type;
  ProtoOAGetAccountListByAccessTokenRes: protobuf.Type;
  ProtoOAAccountAuthReq: protobuf.Type;
  ProtoOAAccountAuthRes: protobuf.Type;
  ProtoOATraderReq: protobuf.Type;
  ProtoOATraderRes: protobuf.Type;
  ProtoOASymbolsListReq: protobuf.Type;
  ProtoOASymbolsListRes: protobuf.Type;
  ProtoOASymbolByIdReq: protobuf.Type;
  ProtoOASymbolByIdRes: protobuf.Type;
  ProtoOAReconcileReq: protobuf.Type;
  ProtoOAReconcileRes: protobuf.Type;
  ProtoOAGetPositionUnrealizedPnLReq: protobuf.Type;
  ProtoOAGetPositionUnrealizedPnLRes: protobuf.Type;
  ProtoOADealListReq: protobuf.Type;
  ProtoOADealListRes: protobuf.Type;
  ProtoOANewOrderReq: protobuf.Type;
  ProtoOAClosePositionReq: protobuf.Type;
  ProtoOAExecutionEvent: protobuf.Type;
  ProtoOAErrorRes: protobuf.Type;
  payloadEnums: Record<string, number>;
}

let cachedCodecs: ProtoCodecs | null = null;

function getCodecs(): ProtoCodecs {
  if (cachedCodecs) return cachedCodecs;
  const protoDir = path.resolve(process.cwd(), 'src/server/proto');
  const root = new protobuf.Root();
  root.resolvePath = (_origin: string, target: string) => {
    if (path.isAbsolute(target)) return target;
    return path.join(protoDir, path.basename(target));
  };
  root.loadSync(path.join(protoDir, 'OpenApiMessages.proto'));
  root.resolveAll();

  const enumObj = root.lookupEnum('ProtoOAPayloadType').values as Record<string, number>;

  cachedCodecs = {
    ProtoMessage: root.lookupType('ProtoMessage'),
    ProtoErrorRes: root.lookupType('ProtoErrorRes'),
    ProtoHeartbeatEvent: root.lookupType('ProtoHeartbeatEvent'),
    ProtoOAApplicationAuthReq: root.lookupType('ProtoOAApplicationAuthReq'),
    ProtoOAApplicationAuthRes: root.lookupType('ProtoOAApplicationAuthRes'),
    ProtoOAGetAccountListByAccessTokenReq: root.lookupType('ProtoOAGetAccountListByAccessTokenReq'),
    ProtoOAGetAccountListByAccessTokenRes: root.lookupType('ProtoOAGetAccountListByAccessTokenRes'),
    ProtoOAAccountAuthReq: root.lookupType('ProtoOAAccountAuthReq'),
    ProtoOAAccountAuthRes: root.lookupType('ProtoOAAccountAuthRes'),
    ProtoOATraderReq: root.lookupType('ProtoOATraderReq'),
    ProtoOATraderRes: root.lookupType('ProtoOATraderRes'),
    ProtoOASymbolsListReq: root.lookupType('ProtoOASymbolsListReq'),
    ProtoOASymbolsListRes: root.lookupType('ProtoOASymbolsListRes'),
    ProtoOASymbolByIdReq: root.lookupType('ProtoOASymbolByIdReq'),
    ProtoOASymbolByIdRes: root.lookupType('ProtoOASymbolByIdRes'),
    ProtoOAReconcileReq: root.lookupType('ProtoOAReconcileReq'),
    ProtoOAReconcileRes: root.lookupType('ProtoOAReconcileRes'),
    ProtoOAGetPositionUnrealizedPnLReq: root.lookupType('ProtoOAGetPositionUnrealizedPnLReq'),
    ProtoOAGetPositionUnrealizedPnLRes: root.lookupType('ProtoOAGetPositionUnrealizedPnLRes'),
    ProtoOADealListReq: root.lookupType('ProtoOADealListReq'),
    ProtoOADealListRes: root.lookupType('ProtoOADealListRes'),
    ProtoOANewOrderReq: root.lookupType('ProtoOANewOrderReq'),
    ProtoOAClosePositionReq: root.lookupType('ProtoOAClosePositionReq'),
    ProtoOAExecutionEvent: root.lookupType('ProtoOAExecutionEvent'),
    ProtoOAErrorRes: root.lookupType('ProtoOAErrorRes'),
    payloadEnums: enumObj,
  };
  return cachedCodecs;
}

export interface CtraderSymbolSpec {
  symbolId: string;
  symbolName: string;
  digits: number;
  pipPosition: number;
  lotSizeCents: number;
  minVolumeCents: number;
  maxVolumeCents: number;
  stepVolumeCents: number;
  enabled: boolean;
}

interface PendingRpc {
  resolve: (msg: { payloadType: number; payload: Buffer; clientMsgId?: string }) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
  expectedClientMsgId: string;
}

class CtraderTlsSession {
  readonly environment: CtraderEnvironment;
  private socket: tls.TLSSocket | null = null;
  private rxBuffer: Buffer = Buffer.alloc(0);
  private pending = new Map<string, PendingRpc>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private appAuthed = false;
  private authedAccountIds = new Set<string>();
  private connectPromise: Promise<void> | null = null;

  constructor(environment: CtraderEnvironment) {
    this.environment = environment;
  }

  isConnected(): boolean {
    return Boolean(this.socket && !this.socket.destroyed && this.socket.writable);
  }

  private async ensureSocket(clientId: string, clientSecret: string): Promise<void> {
    if (this.isConnected() && this.appAuthed) return;
    if (this.connectPromise) return this.connectPromise;

    this.connectPromise = (async () => {
      try {
        await this.openRawSocket();
        await this.sendAppAuth(clientId, clientSecret);
        this.appAuthed = true;
      } finally {
        this.connectPromise = null;
      }
    })();

    return this.connectPromise;
  }

  private openRawSocket(): Promise<void> {
    this.destroySocket('Reopening connection');
    const host = CTRADER_HOSTS[this.environment];

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const sock = tls.connect({ host, port: CTRADER_PORT, servername: host }, () => {
        if (settled) return;
        settled = true;
        this.socket = sock;
        this.startHeartbeat();
        resolve();
      });

      const fail = (err: Error) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
        this.destroySocket(err.message);
      };

      sock.setTimeout(25_000, () => {
        // Keepalive via heartbeat; only reject if handshake hasn't completed
        if (!settled) fail(new Error(`cTrader TLS handshake timeout (${host}:${CTRADER_PORT})`));
      });
      sock.on('data', (chunk: Buffer) => this.handleData(chunk));
      sock.on('error', (err) => fail(err));
      sock.on('close', () => {
        this.destroySocket('Socket closed by cTrader proxy');
      });
    });
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (!this.isConnected()) return;
      try {
        const codecs = getCodecs();
        const inner = codecs.ProtoHeartbeatEvent.encode(
          codecs.ProtoHeartbeatEvent.create({ payloadType: HEARTBEAT_PAYLOAD_TYPE })
        ).finish();
        this.writeFrame(HEARTBEAT_PAYLOAD_TYPE, Buffer.from(inner));
      } catch {
        // Ignore heartbeat error; next RPC will reconnect
      }
    }, 20_000);
  }

  destroySocket(reason = 'Disconnected'): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.appAuthed = false;
    this.authedAccountIds.clear();
    this.rxBuffer = Buffer.alloc(0);
    if (this.socket) {
      try {
        this.socket.removeAllListeners();
        this.socket.destroy();
      } catch {
        // ignore
      }
      this.socket = null;
    }
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      this.pending.delete(id);
    }
  }

  private handleData(chunk: Buffer): void {
    this.rxBuffer = Buffer.concat([this.rxBuffer, chunk]);
    while (this.rxBuffer.length >= 4) {
      const frameLen = this.rxBuffer.readUInt32BE(0);
      if (frameLen === 0 || frameLen > 16 * 1024 * 1024) {
        this.destroySocket(`Invalid cTrader frame length: ${frameLen}`);
        return;
      }
      if (this.rxBuffer.length < 4 + frameLen) return;
      const frame = this.rxBuffer.subarray(4, 4 + frameLen);
      this.rxBuffer = this.rxBuffer.subarray(4 + frameLen);
      this.dispatchFrame(frame);
    }
  }

  private dispatchFrame(frame: Buffer): void {
    try {
      const codecs = getCodecs();
      const envelope = codecs.ProtoMessage.decode(frame) as unknown as {
        payloadType: number;
        payload?: Uint8Array;
        clientMsgId?: string;
      };
      const payloadType = Number(envelope.payloadType);
      const payloadBuf = envelope.payload ? Buffer.from(envelope.payload) : Buffer.alloc(0);
      const clientMsgId = envelope.clientMsgId ? String(envelope.clientMsgId) : undefined;

      if (payloadType === HEARTBEAT_PAYLOAD_TYPE) {
        return;
      }

      if (clientMsgId && this.pending.has(clientMsgId)) {
        const entry = this.pending.get(clientMsgId)!;
        clearTimeout(entry.timer);
        this.pending.delete(clientMsgId);

        if (payloadType === ERROR_RES_PAYLOAD_TYPE) {
          const decodedErr = codecs.ProtoErrorRes.decode(payloadBuf) as unknown as {
            errorCode?: string;
            description?: string;
          };
          entry.reject(
            new Error(
              `cTrader Proxy Error [${decodedErr.errorCode || 'ERROR'}]: ${decodedErr.description || 'Unknown error'}`
            )
          );
          return;
        }
        if (payloadType === codecs.payloadEnums['PROTO_OA_ERROR_RES']) {
          const decodedErr = codecs.ProtoOAErrorRes.decode(payloadBuf) as unknown as {
            errorCode?: string;
            description?: string;
          };
          entry.reject(
            new Error(
              `cTrader OA Error [${decodedErr.errorCode || 'OA_ERROR'}]: ${decodedErr.description || 'Request rejected'}`
            )
          );
          return;
        }

        entry.resolve({ payloadType, payload: payloadBuf, clientMsgId });
      }
    } catch (err: any) {
      console.warn('[cTrader OpenAPI] Failed to decode incoming frame:', err?.message || err);
    }
  }

  private writeFrame(payloadType: number, payload: Buffer, clientMsgId?: string): void {
    if (!this.socket || this.socket.destroyed) {
      throw new Error('cTrader socket is not connected.');
    }
    const codecs = getCodecs();
    const wrapped = codecs.ProtoMessage.encode(
      codecs.ProtoMessage.create({
        payloadType,
        payload,
        ...(clientMsgId ? { clientMsgId } : {}),
      })
    ).finish();
    const lenPrefix = Buffer.alloc(4);
    lenPrefix.writeUInt32BE(wrapped.length, 0);
    this.socket.write(Buffer.concat([lenPrefix, wrapped]));
  }

  private sendRpc(
    payloadTypeName: string,
    reqType: protobuf.Type,
    reqBody: Record<string, any>
  ): Promise<{ payloadType: number; payload: Buffer; clientMsgId?: string }> {
    const codecs = getCodecs();
    const payloadType = codecs.payloadEnums[payloadTypeName];
    if (!payloadType) {
      return Promise.reject(new Error(`Unknown cTrader payloadType: ${payloadTypeName}`));
    }
    const clientMsgId = `omega_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const errVerify = reqType.verify(reqBody);
    if (errVerify) {
      return Promise.reject(new Error(`Proto validation error (${payloadTypeName}): ${errVerify}`));
    }
    const encoded = Buffer.from(reqType.encode(reqType.create(reqBody)).finish());

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(clientMsgId);
        reject(new Error(`cTrader Open API timeout (${payloadTypeName})`));
      }, REQUEST_TIMEOUT_MS);

      this.pending.set(clientMsgId, {
        resolve,
        reject,
        timer,
        expectedClientMsgId: clientMsgId,
      });

      try {
        this.writeFrame(payloadType, encoded, clientMsgId);
      } catch (err: any) {
        clearTimeout(timer);
        this.pending.delete(clientMsgId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private async sendAppAuth(clientId: string, clientSecret: string): Promise<void> {
    const codecs = getCodecs();
    await this.sendRpc('PROTO_OA_APPLICATION_AUTH_REQ', codecs.ProtoOAApplicationAuthReq, {
      clientId,
      clientSecret,
    });
  }

  async ensureReady(
    clientId: string,
    clientSecret: string,
    accountId?: string,
    accessToken?: string
  ): Promise<void> {
    await this.ensureSocket(clientId, clientSecret);
    if (accountId && accessToken && !this.authedAccountIds.has(accountId)) {
      const codecs = getCodecs();
      await this.sendRpc('PROTO_OA_ACCOUNT_AUTH_REQ', codecs.ProtoOAAccountAuthReq, {
        ctidTraderAccountId: Number(accountId),
        accessToken,
      });
      this.authedAccountIds.add(accountId);
    }
  }

  async rpc(
    clientId: string,
    clientSecret: string,
    payloadTypeName: string,
    reqType: protobuf.Type,
    reqBody: Record<string, any>,
    accountId?: string,
    accessToken?: string
  ): Promise<{ payloadType: number; payload: Buffer }> {
    await this.ensureReady(clientId, clientSecret, accountId, accessToken);
    try {
      return await this.sendRpc(payloadTypeName, reqType, reqBody);
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.includes('not connected') || msg.includes('Socket closed') || msg.includes('ACCOUNT_NOT_AUTHORIZED')) {
        this.destroySocket('Reconnecting on stale session');
        await this.ensureReady(clientId, clientSecret, accountId, accessToken);
        return await this.sendRpc(payloadTypeName, reqType, reqBody);
      }
      throw err;
    }
  }
}

const sessionPool: Partial<Record<CtraderEnvironment, CtraderTlsSession>> = {};

function getSession(env: CtraderEnvironment): CtraderTlsSession {
  if (!sessionPool[env]) {
    sessionPool[env] = new CtraderTlsSession(env);
  }
  return sessionPool[env]!;
}

export function disconnectCtraderSession(env?: CtraderEnvironment): void {
  if (env) {
    sessionPool[env]?.destroySocket('Disconnected by user');
    return;
  }
  sessionPool.DEMO?.destroySocket('Disconnected by user');
  sessionPool.LIVE?.destroySocket('Disconnected by user');
}

function getCredentials(): { clientId: string; clientSecret: string } {
  const clientId = String(process.env['CTRADER_CLIENT_ID'] || '').trim();
  const clientSecret = String(process.env['CTRADER_CLIENT_SECRET'] || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error(
      'CTRADER_CLIENT_ID und CTRADER_CLIENT_SECRET fehlen in den Server-Umgebungsvariablen.'
    );
  }
  return { clientId, clientSecret };
}

export function areCtraderCredentialsConfigured(): boolean {
  return Boolean(
    String(process.env['CTRADER_CLIENT_ID'] || '').trim() &&
      String(process.env['CTRADER_CLIENT_SECRET'] || '').trim()
  );
}

function scaleMoney(raw: any, moneyDigits = 2): number {
  const n = Number(raw ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Number((n / Math.pow(10, moneyDigits)).toFixed(2));
}

function accessRightName(code: number | undefined): CtraderAccountSummary['accessRights'] {
  if (code === 1) return 'CLOSE_ONLY';
  if (code === 2) return 'NO_TRADING';
  if (code === 3) return 'NO_LOGIN';
  return 'FULL_ACCESS';
}

export async function fetchCtraderAccountsByToken(
  env: CtraderEnvironment,
  accessToken: string
): Promise<CtraderAccountSummary[]> {
  const { clientId, clientSecret } = getCredentials();
  const codecs = getCodecs();
  const sess = getSession(env);

  const listRes = await sess.rpc(
    clientId,
    clientSecret,
    'PROTO_OA_GET_ACCOUNTS_BY_ACCESS_TOKEN_REQ',
    codecs.ProtoOAGetAccountListByAccessTokenReq,
    { accessToken }
  );
  const decodedList = codecs.ProtoOAGetAccountListByAccessTokenRes.decode(
    listRes.payload
  ) as unknown as {
    ctidTraderAccount?: Array<{
      ctidTraderAccountId: any;
      isLive?: boolean;
      traderLogin?: any;
    }>;
  };

  const accounts: CtraderAccountSummary[] = [];
  for (const acc of decodedList.ctidTraderAccount || []) {
    const accountId = String(acc.ctidTraderAccountId);
    const matchesEnv = env === 'LIVE' ? Boolean(acc.isLive) : !acc.isLive;
    if (!matchesEnv) continue;

    try {
      const traderMsg = await sess.rpc(
        clientId,
        clientSecret,
        'PROTO_OA_TRADER_REQ',
        codecs.ProtoOATraderReq,
        { ctidTraderAccountId: Number(accountId) },
        accountId,
        accessToken
      );
      const traderObj = (
        codecs.ProtoOATraderRes.decode(traderMsg.payload) as unknown as { trader: any }
      ).trader;
      const digits = Number(traderObj?.moneyDigits ?? 2);
      accounts.push({
        ctidTraderAccountId: accountId,
        isLive: Boolean(acc.isLive),
        traderLogin: String(traderObj?.traderLogin ?? acc.traderLogin ?? accountId),
        brokerName: String(traderObj?.brokerName || 'cTrader Broker'),
        depositAssetId: String(traderObj?.depositAssetId || 'USD'),
        balance: scaleMoney(traderObj?.balance, digits),
        leverage: Number(((Number(traderObj?.leverageInCents ?? 10000)) / 100).toFixed(0)),
        accessRights: accessRightName(traderObj?.accessRights),
        isLimitedRisk: Boolean(traderObj?.isLimitedRisk),
        moneyDigits: digits,
      });
    } catch {
      accounts.push({
        ctidTraderAccountId: accountId,
        isLive: Boolean(acc.isLive),
        traderLogin: String(acc.traderLogin ?? accountId),
        brokerName: 'cTrader',
        depositAssetId: 'USD',
        balance: 0,
        leverage: 100,
        accessRights: 'FULL_ACCESS',
        isLimitedRisk: false,
        moneyDigits: 2,
      });
    }
  }
  return accounts;
}

const symbolCache = new Map<
  string,
  { fetchedAt: number; symbols: Array<{ symbolId: string; symbolName: string; enabled: boolean }> }
>();

export async function listCtraderSymbols(
  env: CtraderEnvironment,
  accountId: string,
  accessToken: string
): Promise<Array<{ symbolId: string; symbolName: string; enabled: boolean }>> {
  const cacheKey = `${env}:${accountId}`;
  const cached = symbolCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < 10 * 60 * 1000) {
    return cached.symbols;
  }

  const { clientId, clientSecret } = getCredentials();
  const codecs = getCodecs();
  const sess = getSession(env);
  const res = await sess.rpc(
    clientId,
    clientSecret,
    'PROTO_OA_SYMBOLS_LIST_REQ',
    codecs.ProtoOASymbolsListReq,
    { ctidTraderAccountId: Number(accountId), includeArchivedSymbols: false },
    accountId,
    accessToken
  );
  const decoded = codecs.ProtoOASymbolsListRes.decode(res.payload) as unknown as {
    symbol?: Array<{ symbolId: any; symbolName?: string; enabled?: boolean }>;
  };
  const symbols = (decoded.symbol || []).map((s) => ({
    symbolId: String(s.symbolId),
    symbolName: String(s.symbolName || s.symbolId),
    enabled: s.enabled !== false,
  }));
  symbolCache.set(cacheKey, { fetchedAt: Date.now(), symbols });
  return symbols;
}

function normalizeSymKey(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/USDTP$/, 'USD').replace(/USDT$/, 'USD');
}

export async function resolveCtraderSymbolSpec(
  env: CtraderEnvironment,
  accountId: string,
  accessToken: string,
  requestedSymbol: string
): Promise<CtraderSymbolSpec> {
  const { clientId, clientSecret } = getCredentials();
  const codecs = getCodecs();
  const sess = getSession(env);
  const list = await listCtraderSymbols(env, accountId, accessToken);
  const targetNorm = normalizeSymKey(requestedSymbol);

  let found =
    list.find((s) => s.enabled && normalizeSymKey(s.symbolName) === targetNorm) ||
    list.find((s) => s.enabled && normalizeSymKey(s.symbolName).includes(targetNorm)) ||
    list.find((s) => s.enabled && targetNorm.includes(normalizeSymKey(s.symbolName)));

  // Common index / metal aliases on cTrader prop brokers
  if (!found && (targetNorm === 'NAS100' || targetNorm === 'USTEC' || targetNorm === 'NDX')) {
    found = list.find((s) =>
      s.enabled && ['USTEC', 'NAS100', 'US100', 'NDX100'].includes(normalizeSymKey(s.symbolName))
    );
  }
  if (!found && (targetNorm === 'XAUUSD' || targetNorm === 'GOLD')) {
    found = list.find((s) => s.enabled && ['XAUUSD', 'GOLD'].includes(normalizeSymKey(s.symbolName)));
  }

  if (!found) {
    throw new Error(
      `Symbol "${requestedSymbol}" wurde auf dem verbundenen cTrader Konto (#${accountId}) nicht gefunden.`
    );
  }

  const fullRes = await sess.rpc(
    clientId,
    clientSecret,
    'PROTO_OA_SYMBOL_BY_ID_REQ',
    codecs.ProtoOASymbolByIdReq,
    { ctidTraderAccountId: Number(accountId), symbolId: [Number(found.symbolId)] },
    accountId,
    accessToken
  );
  const fullDecoded = codecs.ProtoOASymbolByIdRes.decode(fullRes.payload) as unknown as {
    symbol?: Array<any>;
  };
  const sym = fullDecoded.symbol?.[0];
  return {
    symbolId: found.symbolId,
    symbolName: found.symbolName,
    digits: Number(sym?.digits ?? 5),
    pipPosition: Number(sym?.pipPosition ?? 4),
    lotSizeCents: Number(sym?.lotSize ?? 10_000_000),
    minVolumeCents: Number(sym?.minVolume ?? 100_000),
    maxVolumeCents: Number(sym?.maxVolume ?? 10_000_000_000),
    stepVolumeCents: Number(sym?.stepVolume ?? 100_000),
    enabled: sym?.tradingMode === undefined || Number(sym.tradingMode) === 0,
  };
}

export async function syncCtraderAccountSnapshot(
  env: CtraderEnvironment,
  accountId: string,
  accessToken: string
): Promise<{
  account: CtraderAccountSummary;
  equity: number;
  unrealizedPnl: number;
  usedMargin: number;
  freeMargin: number;
  positions: CtraderOpenPosition[];
  recentDeals: CtraderDealRecord[];
}> {
  const { clientId, clientSecret } = getCredentials();
  const codecs = getCodecs();
  const sess = getSession(env);

  const [traderMsg, reconcileMsg, pnlMsg, symbolsList, dealsMsg] = await Promise.all([
    sess.rpc(
      clientId,
      clientSecret,
      'PROTO_OA_TRADER_REQ',
      codecs.ProtoOATraderReq,
      { ctidTraderAccountId: Number(accountId) },
      accountId,
      accessToken
    ),
    sess.rpc(
      clientId,
      clientSecret,
      'PROTO_OA_RECONCILE_REQ',
      codecs.ProtoOAReconcileReq,
      { ctidTraderAccountId: Number(accountId) },
      accountId,
      accessToken
    ),
    sess.rpc(
      clientId,
      clientSecret,
      'PROTO_OA_GET_POSITION_UNREALIZED_PNL_REQ',
      codecs.ProtoOAGetPositionUnrealizedPnLReq,
      { ctidTraderAccountId: Number(accountId) },
      accountId,
      accessToken
    ),
    listCtraderSymbols(env, accountId, accessToken),
    sess.rpc(
      clientId,
      clientSecret,
      'PROTO_OA_DEAL_LIST_REQ',
      codecs.ProtoOADealListReq,
      {
        ctidTraderAccountId: Number(accountId),
        fromTimestamp: Date.now() - 14 * 86_400_000,
        toTimestamp: Date.now() + 60_000,
        maxRows: 100,
      },
      accountId,
      accessToken
    ),
  ]);

  const symNameById = new Map<string, string>();
  for (const s of symbolsList) {
    symNameById.set(s.symbolId, s.symbolName);
  }

  const traderObj = (codecs.ProtoOATraderRes.decode(traderMsg.payload) as unknown as { trader: any }).trader;
  const digits = Number(traderObj?.moneyDigits ?? 2);
  const balance = scaleMoney(traderObj?.balance, digits);

  const account: CtraderAccountSummary = {
    ctidTraderAccountId: accountId,
    isLive: env === 'LIVE',
    traderLogin: String(traderObj?.traderLogin ?? accountId),
    brokerName: String(traderObj?.brokerName || 'cTrader'),
    depositAssetId: String(traderObj?.depositAssetId || 'USD'),
    balance,
    leverage: Number(((Number(traderObj?.leverageInCents ?? 10000)) / 100).toFixed(0)),
    accessRights: accessRightName(traderObj?.accessRights),
    isLimitedRisk: Boolean(traderObj?.isLimitedRisk),
    moneyDigits: digits,
  };

  const pnlDecoded = codecs.ProtoOAGetPositionUnrealizedPnLRes.decode(pnlMsg.payload) as unknown as {
    positionUnrealizedPnL?: Array<{
      positionId: any;
      grossUnrealizedPnL: any;
      netUnrealizedPnL: any;
    }>;
    moneyDigits?: number;
  };
  const pnlDigits = Number(pnlDecoded.moneyDigits ?? digits);
  const pnlByPos = new Map<string, { gross: number; net: number }>();
  for (const item of pnlDecoded.positionUnrealizedPnL || []) {
    pnlByPos.set(String(item.positionId), {
      gross: scaleMoney(item.grossUnrealizedPnL, pnlDigits),
      net: scaleMoney(item.netUnrealizedPnL, pnlDigits),
    });
  }

  const recDecoded = codecs.ProtoOAReconcileRes.decode(reconcileMsg.payload) as unknown as {
    position?: Array<any>;
  };

  let totalNetUnrealized = 0;
  let totalUsedMargin = 0;
  const positions: CtraderOpenPosition[] = (recDecoded.position || []).map((p) => {
    const posId = String(p.positionId);
    const posDigits = Number(p.moneyDigits ?? digits);
    const symId = String(p.tradeData?.symbolId ?? '');
    const symName = symNameById.get(symId) || symId;
    const volCents = Number(p.tradeData?.volume ?? 0);
    const pnl = pnlByPos.get(posId) || { gross: 0, net: 0 };
    const usedMargin = scaleMoney(p.usedMargin, posDigits);
    totalNetUnrealized += pnl.net;
    totalUsedMargin += usedMargin;

    return {
      positionId: posId,
      symbolId: symId,
      symbolName: symName,
      side: Number(p.tradeData?.tradeSide) === 2 ? 'SHORT' : 'LONG',
      volumeUnits: Number((volCents / 100).toFixed(2)),
      volumeProtocolCents: volCents,
      lots: Number((volCents / 10_000_000).toFixed(4)),
      entryPrice: Number(p.price ?? 0),
      stopLoss: p.stopLoss != null ? Number(p.stopLoss) : null,
      takeProfit: p.takeProfit != null ? Number(p.takeProfit) : null,
      swap: scaleMoney(p.swap, posDigits),
      commission: scaleMoney(p.commission, posDigits),
      usedMargin,
      grossUnrealizedPnl: pnl.gross,
      netUnrealizedPnl: pnl.net,
      openTimestamp: Number(p.tradeData?.openTimestamp ?? Date.now()),
      label: p.tradeData?.label ? String(p.tradeData.label) : undefined,
    };
  });

  const dealsDecoded = codecs.ProtoOADealListRes.decode(dealsMsg.payload) as unknown as {
    deal?: Array<any>;
  };
  const recentDeals: CtraderDealRecord[] = (dealsDecoded.deal || [])
    .filter((d) => Number(d.dealStatus ?? 2) === 2)
    .map((d): CtraderDealRecord => {
      const dDigits = Number(d.moneyDigits ?? digits);
      const cpd = d.closePositionDetail;
      const cpdDigits = Number(cpd?.moneyDigits ?? dDigits);
      const grossProfit = cpd ? scaleMoney(cpd.grossProfit, cpdDigits) : 0;
      const swap = cpd ? scaleMoney(cpd.swap, cpdDigits) : 0;
      const commission = cpd
        ? scaleMoney(cpd.commission, cpdDigits)
        : scaleMoney(d.commission, dDigits);
      const netPnl = cpd ? Number((grossProfit + swap + commission).toFixed(2)) : commission;
      const symId = String(d.symbolId ?? '');
      return {
        dealId: String(d.dealId),
        orderId: String(d.orderId),
        positionId: String(d.positionId),
        symbolId: symId,
        symbolName: symNameById.get(symId) || symId,
        side: Number(d.tradeSide) === 2 ? 'SHORT' : 'LONG',
        volumeLots: Number((Number(d.filledVolume || d.volume || 0) / 10_000_000).toFixed(4)),
        entryPrice: cpd?.entryPrice != null ? Number(cpd.entryPrice) : null,
        executionPrice: Number(d.executionPrice ?? 0),
        grossProfit,
        swap,
        commission,
        netPnl,
        balanceAfter: cpd?.balance != null ? scaleMoney(cpd.balance, cpdDigits) : null,
        executionTimestamp: Number(d.executionTimestamp ?? Date.now()),
        isClosingDeal: Boolean(cpd),
      };
    })
    .sort((a, b) => b.executionTimestamp - a.executionTimestamp);

  const equity = Number((balance + totalNetUnrealized).toFixed(2));
  const freeMargin = Number(Math.max(0, equity - totalUsedMargin).toFixed(2));

  return {
    account,
    equity,
    unrealizedPnl: Number(totalNetUnrealized.toFixed(2)),
    usedMargin: Number(totalUsedMargin.toFixed(2)),
    freeMargin,
    positions,
    recentDeals,
  };
}

export async function placeCtraderMarketOrder(params: {
  env: CtraderEnvironment;
  accountId: string;
  accessToken: string;
  symbolName: string;
  side: 'LONG' | 'SHORT';
  volumeProtocolCents: number;
  relativeStopLoss: number;
  relativeTakeProfit: number;
  guaranteedStopLoss?: boolean;
  label?: string;
  comment?: string;
}): Promise<{ positionId: string | null; executionPrice: number | null; executionType: number }> {
  const { clientId, clientSecret } = getCredentials();
  const codecs = getCodecs();
  const sess = getSession(params.env);

  const spec = await resolveCtraderSymbolSpec(
    params.env,
    params.accountId,
    params.accessToken,
    params.symbolName
  );
  if (!spec.enabled) {
    throw new Error(`Symbol ${spec.symbolName} ist aktuell auf cTrader gesperrt (Close-Only).`);
  }

  const step = Math.max(1, spec.stepVolumeCents);
  const clampedVol = Math.max(
    spec.minVolumeCents,
    Math.min(spec.maxVolumeCents, Math.round(params.volumeProtocolCents / step) * step)
  );

  // relativeStopLoss & relativeTakeProfit are specified in 1/100000 of a price unit per OpenApiMessages.proto
  const relSl = Math.max(10, Math.round(params.relativeStopLoss));
  const relTp = Math.max(10, Math.round(params.relativeTakeProfit));

  const res = await sess.rpc(
    clientId,
    clientSecret,
    'PROTO_OA_NEW_ORDER_REQ',
    codecs.ProtoOANewOrderReq,
    {
      ctidTraderAccountId: Number(params.accountId),
      symbolId: Number(spec.symbolId),
      orderType: 1, // MARKET
      tradeSide: params.side === 'LONG' ? 1 : 2, // BUY : SELL
      volume: clampedVol,
      timeInForce: 3, // IMMEDIATE_OR_CANCEL
      relativeStopLoss: relSl,
      relativeTakeProfit: relTp,
      ...(params.guaranteedStopLoss ? { guaranteedStopLoss: true } : {}),
      label: (params.label || 'OMEGA_PROP').slice(0, 96),
      comment: (params.comment || 'OMEGA Priority Prop Challenge').slice(0, 500),
    },
    params.accountId,
    params.accessToken
  );

  const ev = codecs.ProtoOAExecutionEvent.decode(res.payload) as unknown as {
    executionType?: number;
    errorCode?: string;
    position?: { positionId?: any; price?: number };
    order?: { executionPrice?: number };
  };

  if (ev.errorCode || ev.executionType === 7) {
    throw new Error(`cTrader Order abgelehnt: ${ev.errorCode || 'ORDER_REJECTED'}`);
  }

  return {
    positionId: ev.position?.positionId ? String(ev.position.positionId) : null,
    executionPrice:
      ev.order?.executionPrice != null
        ? Number(ev.order.executionPrice)
        : ev.position?.price != null
          ? Number(ev.position.price)
          : null,
    executionType: Number(ev.executionType ?? 0),
  };
}

export async function closeCtraderPosition(params: {
  env: CtraderEnvironment;
  accountId: string;
  accessToken: string;
  positionId: string;
  volumeProtocolCents: number;
}): Promise<void> {
  const { clientId, clientSecret } = getCredentials();
  const codecs = getCodecs();
  const sess = getSession(params.env);

  const res = await sess.rpc(
    clientId,
    clientSecret,
    'PROTO_OA_CLOSE_POSITION_REQ',
    codecs.ProtoOAClosePositionReq,
    {
      ctidTraderAccountId: Number(params.accountId),
      positionId: Number(params.positionId),
      volume: Math.round(params.volumeProtocolCents),
    },
    params.accountId,
    accessTokenOrThrow(params.accessToken)
  );

  const ev = codecs.ProtoOAExecutionEvent.decode(res.payload) as unknown as {
    executionType?: number;
    errorCode?: string;
  };
  if (ev.errorCode || ev.executionType === 7) {
    throw new Error(`cTrader Close abgelehnt: ${ev.errorCode || 'ORDER_REJECTED'}`);
  }
}

function accessTokenOrThrow(token: string): string {
  if (!token) throw new Error('cTrader Access Token fehlt.');
  return token;
}
