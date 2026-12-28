import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const modulePath = '../src/components/PionexView.tsx';
const { PionexWorkspace } = await import(modulePath);
const base = {
  user: null, authReady: true, busy: false, error: '', notice: '', status: null, wallet: null,
  paper: null, symbols: [], orders: [], quote: null, updatedAt: null, nextCursor: null,
  login: async () => {}, refresh: async () => {}, verify: async () => {},
  setMode: async () => {}, resetPaper: async () => {}, loadQuote: async () => {},
  preview: async () => {}, submit: async () => {}, cancel: async () => {}, loadOrders: async () => {},
  exchangeHistory: async () => ({ orders: [] }),
};
const signedOut = renderToStaticMarkup(<PionexWorkspace controller={base as any} />);
assert.match(signedOut, /Sign in to access your Pionex wallet/);
assert.doesNotMatch(signedOut, /Preview order/);
const blocked = renderToStaticMarkup(<PionexWorkspace controller={{
  ...base, user: { uid: 'owner', email: 'owner@example.invalid' },
  status: { configured: true, storageReady: false, mode: 'PAPER', lastVerifiedAt: null,
    liveEnabled: false, liveBlockers: ['PostgreSQL is unavailable'] },
} as any} />);
assert.match(blocked, /PostgreSQL/);
assert.match(blocked, /unavailable/i);
assert.match(blocked, /Preview order/);
assert.match(blocked, /disabled/);
assert.doesNotMatch(blocked, /500,000/);
console.log('Pionex signed-out privacy and unavailable-storage UI tests passed');
