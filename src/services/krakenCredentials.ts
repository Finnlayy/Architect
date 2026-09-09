/**
 * Resolve Kraken spot + futures credentials without logging secrets.
 * Order: process.env → ~/.config/kraken/config.toml (kraken-cli auth).
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

export interface KrakenCredentialSet {
  apiKey: string;
  apiSecret: string;
}

export interface ResolvedCredentials {
  spot: KrakenCredentialSet | null;
  futures: KrakenCredentialSet | null;
  spotSource: 'env' | 'kraken-cli' | null;
  futuresSource: 'env' | 'kraken-cli' | null;
}

/** Public status only — never includes key material */
export interface CredentialStatus {
  spotConfigured: boolean;
  futuresConfigured: boolean;
  spotSource: 'env' | 'kraken-cli' | null;
  futuresSource: 'env' | 'kraken-cli' | null;
  /** Live probe result once checked */
  spotAuth: 'unknown' | 'ok' | 'invalid' | 'error';
  futuresAuth: 'unknown' | 'ok' | 'invalid' | 'error';
  spotAuthMessage?: string;
  futuresAuthMessage?: string;
  lastCheckedAt?: number;
}

function readEnvPair(keyName: string, secretName: string): KrakenCredentialSet | null {
  const apiKey = (process.env[keyName] || '').trim();
  const apiSecret = (process.env[secretName] || '').trim();
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret };
}

/** Minimal TOML string/table extractor for kraken-cli config — no deps */
function parseSimpleToml(text: string): Record<string, Record<string, string> | string> {
  const root: Record<string, any> = {};
  let section = root;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const sec = line.match(/^\[([^\]]+)\]$/);
    if (sec) {
      const name = sec[1].trim();
      if (!root[name] || typeof root[name] !== 'object') root[name] = {};
      section = root[name];
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.*)$/);
    if (!kv) continue;
    let val = kv[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    section[kv[1]] = val;
  }
  return root;
}

function readCliConfigFile(): Record<string, any> | null {
  const candidates = [
    path.join(os.homedir(), '.config', 'kraken', 'config.toml'),
    path.join(os.homedir(), '.config', 'kraken-cli', 'config.toml'),
    path.join(os.homedir(), '.kraken', 'config.toml'),
  ];
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      return parseSimpleToml(text);
    } catch {
      continue;
    }
  }
  return null;
}

function pickFromCli(
  cfg: Record<string, any> | null,
  keyFields: string[],
  secretFields: string[]
): KrakenCredentialSet | null {
  if (!cfg) return null;

  const bags: Record<string, any>[] = [cfg];
  for (const [k, v] of Object.entries(cfg)) {
    if (v && typeof v === 'object') bags.push(v as Record<string, any>);
  }

  let apiKey = '';
  let apiSecret = '';
  for (const bag of bags) {
    for (const f of keyFields) {
      if (typeof bag[f] === 'string' && bag[f].trim()) {
        apiKey = bag[f].trim();
        break;
      }
    }
    for (const f of secretFields) {
      if (typeof bag[f] === 'string' && bag[f].trim()) {
        apiSecret = bag[f].trim();
        break;
      }
    }
  }
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret };
}

/** Resolve credentials in memory — never log return values */
export function resolveKrakenCredentials(): ResolvedCredentials {
  const spotEnv = readEnvPair('KRAKEN_API_KEY', 'KRAKEN_API_SECRET');
  const futuresEnv = readEnvPair('KRAKEN_FUTURES_API_KEY', 'KRAKEN_FUTURES_API_SECRET');

  let spot = spotEnv;
  let futures = futuresEnv;
  let spotSource: ResolvedCredentials['spotSource'] = spotEnv ? 'env' : null;
  let futuresSource: ResolvedCredentials['futuresSource'] = futuresEnv ? 'env' : null;

  if (!spot || !futures) {
    const cfg = readCliConfigFile();
    if (!spot) {
      const fromCli = pickFromCli(
        cfg,
        ['api_key', 'apiKey', 'key', 'spot_api_key', 'KRAKEN_API_KEY'],
        ['api_secret', 'apiSecret', 'secret', 'spot_api_secret', 'KRAKEN_API_SECRET']
      );
      if (fromCli) {
        spot = fromCli;
        spotSource = 'kraken-cli';
      }
    }
    if (!futures) {
      const fromCli = pickFromCli(
        cfg,
        [
          'futures_api_key',
          'futuresApiKey',
          'futures_key',
          'KRAKEN_FUTURES_API_KEY',
        ],
        [
          'futures_api_secret',
          'futuresApiSecret',
          'futures_secret',
          'KRAKEN_FUTURES_API_SECRET',
        ]
      );
      if (fromCli) {
        futures = fromCli;
        futuresSource = 'kraken-cli';
      }
    }
  }

  return { spot, futures, spotSource, futuresSource };
}

export function credentialsToPublicStatus(
  resolved: ResolvedCredentials,
  auth?: Partial<Pick<CredentialStatus, 'spotAuth' | 'futuresAuth' | 'spotAuthMessage' | 'futuresAuthMessage' | 'lastCheckedAt'>>
): CredentialStatus {
  return {
    spotConfigured: !!resolved.spot,
    futuresConfigured: !!resolved.futures,
    spotSource: resolved.spotSource,
    futuresSource: resolved.futuresSource,
    spotAuth: auth?.spotAuth ?? 'unknown',
    futuresAuth: auth?.futuresAuth ?? 'unknown',
    spotAuthMessage: auth?.spotAuthMessage,
    futuresAuthMessage: auth?.futuresAuthMessage,
    lastCheckedAt: auth?.lastCheckedAt,
  };
}
