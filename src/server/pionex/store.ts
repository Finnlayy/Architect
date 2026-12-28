import { Pool } from 'pg';
import type { OrderIntent, OrderPreview, OrderRecord, PaperAccount } from '../../types/pionex';
import { PionexError } from './contracts';

export interface StoredPreview {
  owner: string;
  preview: OrderPreview;
  fingerprint: string;
  revision: number;
  used?: boolean;
}
export interface PionexState {
  orders: OrderRecord[];
  paper: Record<string, PaperAccount>;
  previews: Record<string, StoredPreview>;
  liquidity: Record<string, { timestamp: number; used: Record<string, string> }>;
}
export interface Connection {
  query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>;
  release(): void;
}
export interface ConnectionPool { connect(): Promise<Connection> }
export class PionexStore {
  // Local serialization also supports embedded PostgreSQL; the row lock coordinates processes.
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private pool: ConnectionPool | null) {}
  async transaction<T>(fn: (state: PionexState, audit: (event: object) => void) => T | Promise<T>): Promise<T> {
    const run = this.tail.then(async () => {
      if (!this.pool) throw new PionexError('STORAGE_UNAVAILABLE', 'Configure PostgreSQL and apply the Pionex migration.', 503);
      let conn: Connection;
      try { conn = await this.pool.connect(); }
      catch { throw new PionexError('STORAGE_UNAVAILABLE', 'Pionex database is unavailable; writes are blocked.', 503); }
      try {
        await conn.query('BEGIN');
        const { rows } = await conn.query('SELECT document FROM pionex_state WHERE id = 1 FOR UPDATE');
        if (!rows.length) throw new Error('migration required');
        const state: PionexState = rows[0].document;
        const original = new Set(state.orders.map((o) => o.id));
        const events: object[] = [];
        const result = await fn(state, (event) => events.push(event));
        for (const order of state.orders.filter((o) => !original.has(o.id))) {
          await conn.query(
            'INSERT INTO pionex_order_keys (id, owner_uid, mode, idempotency_key, client_order_id) VALUES ($1,$2,$3,$4,$5)',
            [order.id, order.owner, order.intent.mode, order.idempotencyKey, order.clientOrderId]);
        }
        await conn.query('UPDATE pionex_state SET document = $1::jsonb WHERE id = 1', [JSON.stringify(state)]);
        for (const event of events) await conn.query('INSERT INTO pionex_audit (event) VALUES ($1::jsonb)', [JSON.stringify(event)]);
        await conn.query('COMMIT');
        return result;
      } catch (err) {
        await conn.query('ROLLBACK').catch(() => {});
        if (err instanceof PionexError) throw err;
        // Never propagate driver errors: they may contain connection strings or SQL values.
        throw new PionexError('TRANSACTION_FAILED', 'Pionex transaction rolled back; check database/migration health.', 503);
      } finally { conn.release(); }
    });
    this.tail = run.catch(() => {});
    return run;
  }
  read(): Promise<PionexState> { return this.transaction((state) => state); }
}
export function createPionexStore(url?: string): { store: PionexStore; close: () => Promise<void> } {
  const pool = url ? new Pool({ connectionString: url, max: 4, connectionTimeoutMillis: 3000 }) : null;
  pool?.on('error', () => { console.warn('[Pionex] Database connection interrupted'); });
  return { store: new PionexStore(pool), close: () => pool?.end() ?? Promise.resolve() };
}
