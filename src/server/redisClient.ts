/**
 * Small Redis client over one lasting connection (RESP2, no extra dependency).
 * REDIS_URL picks server and database; default is database 1 of the local Redis.
 */
import net from 'node:net';
import tls from 'node:tls';

const DEFAULT_URL = 'redis://127.0.0.1:6379/1';
const COMMAND_TIMEOUT_MS = 4_000;
const RETRY_MS = 2_000;

type Reply = string | number | null | Reply[];
type Pending = { resolve: (value: Reply) => void; reject: (err: Error) => void; timer: NodeJS.Timeout };

let socket: net.Socket | null = null;
let ready = false;
let lastError = '';
let buffer: Buffer = Buffer.alloc(0);
let pending: Pending[] = [];

function encode(args: (string | number)[]): Buffer {
  const parts: Buffer[] = [Buffer.from(`*${args.length}\r\n`)];
  for (const arg of args) {
    const value = Buffer.from(String(arg), 'utf8');
    parts.push(Buffer.from(`$${value.length}\r\n`), value, Buffer.from('\r\n'));
  }
  return Buffer.concat(parts);
}

/** One complete reply starting at `at`, or null while bytes are still missing. */
function parse(buf: Buffer, at: number): { value: Reply | Error; end: number } | null {
  const lineEnd = buf.indexOf('\r\n', at);
  if (lineEnd < 0) return null;
  const line = buf.toString('utf8', at + 1, lineEnd);
  const next = lineEnd + 2;
  switch (String.fromCharCode(buf[at])) {
    case '+':
      return { value: line, end: next };
    case '-':
      return { value: new Error(line), end: next };
    case ':':
      return { value: Number(line), end: next };
    case '$': {
      const length = Number(line);
      if (length < 0) return { value: null, end: next };
      if (buf.length < next + length + 2) return null;
      return { value: buf.toString('utf8', next, next + length), end: next + length + 2 };
    }
    case '*': {
      const count = Number(line);
      if (count < 0) return { value: null, end: next };
      const items: Reply[] = [];
      let end = next;
      for (let i = 0; i < count; i++) {
        const item = parse(buf, end);
        if (!item) return null;
        if (item.value instanceof Error) return { value: item.value, end: item.end };
        items.push(item.value);
        end = item.end;
      }
      return { value: items, end };
    }
    default:
      return { value: new Error('Unlesbare Redis-Antwort'), end: buf.length };
  }
}

function send(args: (string | number)[]): Promise<Reply> {
  return new Promise((resolve, reject) => {
    if (!socket) return reject(new Error('Redis ist nicht verbunden'));
    // A late reply would be matched to the wrong command, so a timeout ends the connection.
    const timer = setTimeout(() => socket?.destroy(new Error('Redis antwortet nicht')), COMMAND_TIMEOUT_MS);
    pending.push({ resolve, reject, timer });
    socket.write(encode(args));
  });
}

export function redisCommand(...args: (string | number)[]): Promise<Reply> {
  return ready ? send(args) : Promise.reject(new Error(lastError || 'Redis ist nicht verbunden'));
}

export function isRedisReady(): boolean {
  return ready;
}

export function getRedisError(): string {
  return ready ? '' : lastError || 'noch nicht verbunden';
}

let started = false;
/** Connects and stays connected. `onReady` runs after every successful connect. */
export function startRedis(onReady: () => Promise<void>): void {
  if (started) return;
  started = true;
  const url = new URL((process.env.REDIS_URL || '').trim() || DEFAULT_URL);
  const host = url.hostname || '127.0.0.1';
  const port = Number(url.port) || 6379;
  const database = Number(url.pathname.slice(1)) || 0;

  const connect = () => {
    const s = url.protocol === 'rediss:' ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
    socket = s;
    buffer = Buffer.alloc(0);
    s.setKeepAlive(true, 10_000);

    s.on(url.protocol === 'rediss:' ? 'secureConnect' : 'connect', async () => {
      try {
        if (url.password) {
          const auth = [decodeURIComponent(url.password)];
          if (url.username) auth.unshift(decodeURIComponent(url.username));
          await send(['AUTH', ...auth]);
        }
        await send(['SELECT', database]);
        await send(['PING']);
        ready = true;
        lastError = '';
        console.log(`[Redis] verbunden mit ${host}:${port}, Datenbank ${database}.`);
        await onReady();
      } catch (err: any) {
        s.destroy(err);
      }
    });
    s.on('data', (chunk) => {
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
      let at = 0;
      while (at < buffer.length) {
        const reply = parse(buffer, at);
        if (!reply) break;
        at = reply.end;
        const command = pending.shift();
        if (!command) continue;
        clearTimeout(command.timer);
        if (reply.value instanceof Error) command.reject(reply.value);
        else command.resolve(reply.value);
      }
      buffer = buffer.subarray(at);
    });
    s.on('error', (err: NodeJS.ErrnoException) => {
      const text = err.code || err.message;
      if (text !== lastError) console.error(`[Redis] nicht erreichbar (${host}:${port}): ${text}`);
      lastError = text;
    });
    s.on('close', () => {
      ready = false;
      socket = null;
      lastError ||= 'Verbindung getrennt';
      for (const command of pending) {
        clearTimeout(command.timer);
        command.reject(new Error(lastError));
      }
      pending = [];
      setTimeout(connect, RETRY_MS);
    });
  };
  connect();
}
