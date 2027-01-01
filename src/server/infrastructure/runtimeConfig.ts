import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ServerRuntimeConfig {
  port: number;
  host: string;
}

export function getCliArg(name: string, argv: string[] = process.argv): string | undefined {
  const idx = argv.indexOf(name);
  if (idx !== -1 && idx + 1 < argv.length) return argv[idx + 1];
  const prefixed = argv.find((a) => a.startsWith(`${name}=`));
  return prefixed ? prefixed.slice(name.length + 1) : undefined;
}

export function resolveServerConfig(
  argv: string[] = process.argv,
  env: NodeJS.ProcessEnv = process.env
): ServerRuntimeConfig {
  const cliPort = Number(getCliArg('--port', argv));
  const envPort = Number(env.PORT);
  const nginxPort = Number(env.NGINX_PORT);
  const port =
    (Number.isFinite(cliPort) && cliPort > 0 ? cliPort : 0) ||
    (Number.isFinite(envPort) && envPort > 0 && envPort !== nginxPort ? envPort : 0) ||
    Number(env.DEFAULT_APP_PORT) ||
    3000;
  // There is no login, so only this computer may connect unless HOST says otherwise
  const host = getCliArg('--host', argv) || env.HOST || '127.0.0.1';
  return { port, host };
}

let processGuardsInstalled = false;

/**
 * 24/7 Process Resilience Guards: Prevent transient network/socket errors from terminating the server.
 * Idempotent so calling startServer() never stacks duplicate handlers.
 */
export function installProcessResilienceGuards(): void {
  if (processGuardsInstalled) return;
  processGuardsInstalled = true;

  process.on('uncaughtException', (err) => {
    console.error('[24/7 Watchdog] Caught uncaughtException (server kept alive):', err?.message || err);
  });

  process.on('unhandledRejection', (reason: any) => {
    console.error('[24/7 Watchdog] Caught unhandledRejection (server kept alive):', reason?.message || reason);
  });
}

/**
 * Detects whether the current module is being executed directly as the process entry point
 * (supports both ESM via `tsx server.ts` and CJS bundles via `node dist/server.cjs`).
 */
export function isMainEntryPoint(metaUrl?: string): boolean {
  if (process.env.OMEGA_DISABLE_AUTOSTART === '1') return false;

  // CommonJS runtime (e.g. esbuild dist/server.cjs)
  try {
    if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
      return true;
    }
  } catch {
    // ESM environment without CJS require
  }

  const entryArg = process.argv[1];
  if (!entryArg) return false;

  if (metaUrl && metaUrl.startsWith('file:')) {
    try {
      const currentFile = path.resolve(fileURLToPath(metaUrl));
      const executedFile = path.resolve(entryArg);
      return currentFile === executedFile;
    } catch {
      return false;
    }
  }

  // Fallback for CJS bundled entry where import.meta.url is shimmed to empty
  return /server\.(cjs|js|ts)$/.test(path.basename(entryArg));
}
