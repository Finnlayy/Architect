import { installGeminiFreeTierGuard } from './src/server/geminiFreeTierGuard.ts';
import { isMainEntryPoint } from './src/server/infrastructure/runtimeConfig.ts';
import { createServerApp } from './src/server/infrastructure/createServerApp.ts';
import { startServer } from './src/server/infrastructure/serverLifecycle.ts';

export type { SwarmBotServerState } from './src/server/features/swarm-bots/swarmState.ts';
export { createServerApp, startServer };

installGeminiFreeTierGuard();

if (isMainEntryPoint(import.meta.url)) {
  void startServer();
}
