import type { Response } from 'express';
import WebSocket from 'ws';

export const MAX_SSE_CLIENTS = 100;
const WS_BACKPRESSURE_LIMIT_BYTES = 64 * 1024;

// Connected SSE clients, Port 1000 / Direct Kraken WS clients & Swarm WS clients
export const sseClients: Set<Response> = new Set();
export const wsPort1000Clients: Set<WebSocket> = new Set();
export const swarmWsClients: Set<WebSocket> = new Set();

export function broadcastSwarmRaw(serializedMessage: string, respectBackpressure = false): void {
  for (const client of swarmWsClients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    if (respectBackpressure && client.bufferedAmount > WS_BACKPRESSURE_LIMIT_BYTES) continue;
    try {
      client.send(serializedMessage);
    } catch {
      // Ignore transient socket write failures
    }
  }
}

export function broadcastSwarmJson(payload: unknown, respectBackpressure = false): void {
  if (swarmWsClients.size === 0) return;
  broadcastSwarmRaw(JSON.stringify(payload), respectBackpressure);
}

export function broadcastMarketTickRaw(serializedPayload: string): void {
  for (const client of sseClients) {
    try {
      if ((client as any).writableNeedDrain) continue;
      client.write(`event: market_update\ndata: ${serializedPayload}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  }

  for (const client of wsPort1000Clients) {
    try {
      if (client.readyState === WebSocket.OPEN) {
        if (client.bufferedAmount > WS_BACKPRESSURE_LIMIT_BYTES) continue;
        client.send(serializedPayload);
      } else {
        wsPort1000Clients.delete(client);
      }
    } catch {
      wsPort1000Clients.delete(client);
    }
  }
}

export function pruneDeadRealtimeClients(): void {
  for (const client of wsPort1000Clients) {
    if (client.readyState !== WebSocket.OPEN && client.readyState !== WebSocket.CONNECTING) {
      wsPort1000Clients.delete(client);
    }
  }
  for (const client of swarmWsClients) {
    if (client.readyState !== WebSocket.OPEN && client.readyState !== WebSocket.CONNECTING) {
      swarmWsClients.delete(client);
    }
  }
  for (const resClient of sseClients) {
    if ((resClient as any).writableEnded || (resClient as any).destroyed) {
      sseClients.delete(resClient);
    }
  }
}
