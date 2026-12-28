// Plays a prop challenge from choosing the strategy to aborting it, on real prices and paper money.
// Needs a test server with an empty challenge list. Never point it at an app that is in use.
//   node scripts/prop-challenge-browser-check.mjs http://127.0.0.1:3010 [folder for screenshots] [command that restarts the server]
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const [, , url = 'http://127.0.0.1:3010', shots, restart] = process.argv;
// Holds for some candles, then pauses, so that trades come up quickly on 1m candles
const pulse = (title, side) => `//@version=6
strategy("${title}", overlay=true, initial_capital=1000)
hold = input.int(3, "Kerzen halten", minval=1, maxval=50)
share = input.float(0.5, "Anteil", minval=0.1, maxval=1)
if strategy.position_size == 0 and bar_index % 2 == 0
    strategy.entry("E", strategy.${side}, qty=strategy.equity * share / close)
if strategy.position_size != 0 and bar_index - strategy.opentrades.entry_bar_index(0) >= hold
    strategy.close("E")
`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1700, height: 1100 }, deviceScaleFactor: shots ? 2 : 1 });
page.setDefaultTimeout(30000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const ok = (text) => console.log(`ok    ${text}`);
const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
const state = async () => (await (await page.request.get(`${url}/api/prop-firm/state`)).json()).state;
const session = async (id) => (await state()).liveSessions.find((s) => s.id === id);
const until = async (fn, what, seconds = 40) => {
  for (let i = 0; i < seconds * 2; i++) {
    const v = await fn();
    if (v) return v;
    await page.waitForTimeout(500);
  }
  throw new Error(`timeout: ${what}`);
};
const button = (name) => page.getByRole('button', { name });

assert.equal((await state()).liveSessions.length, 0, 'the test server already has challenges');
const store = await (await page.request.get(`${url}/api/strategies`)).json();
const base = store.strategies[store.strategies.length - 1];
const make = (id, name, symbol, side) => ({
  ...base, id, name, symbol, timeframe: '1m', pineSource: pulse(name, side), pineInputs: {}, updatedAt: Date.now(),
});
const mine = [
  make('test_puls_a', 'Puls A', 'BTC/USD', 'long'),
  make('test_puls_b', 'Puls B', 'BTC/USD', 'short'),
  make('test_puls_c', 'Puls C', 'ETH/USD', 'long'),
];
for (const strategy of [...mine].reverse()) {
  const saved = await page.request.post(`${url}/api/strategies`, { data: { strategy, activeStrategyId: store.activeStrategyId } });
  assert.ok(saved.ok(), await saved.text());
}

const openOverview = async () => {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await button(/PROP-FIRM|PROP FIRM/).first().click();
  const arena = button('PROP FIRM ARENA');
  if (await arena.count()) await arena.click();
  await button(/^LAUFENDE CHALLENGES/).click();
  await page.getByTestId('challenge-overview').waitFor();
};

// 1. Choose, set, optimize, start
await openOverview();
await page.getByText('Noch keine Challenge läuft.').waitFor();
await shot('prop-leer');
await button('CHALLENGE STARTEN').click();
const selects = page.locator('label', { hasText: '2. Strategie' }).locator('select');
await selects.selectOption('SAVED_STRATEGY:test_puls_a');
await page.getByText('Größe, Stop und Ziel kommen vom Skript.').waitFor();
await page.getByText('4. PARAMETER EINSTELLEN UND OPTIMIEREN').click();
const setup = page.getByTestId('prop-bot-setup');
await setup.waitFor();
const hold = setup.getByLabel('Kerzen halten', { exact: true });
await hold.fill('4');
await hold.press('Enter');
const panel = page.getByTestId('pine-optimizer');
await panel.getByRole('checkbox').first().check();
await panel.getByLabel('Kerzen halten min').fill('1');
await panel.getByLabel('Kerzen halten max').fill('3');
await panel.getByLabel('Kerzen halten step').fill('1');
await button('4 VARIANTEN TESTEN').click();
await panel.getByText('fertig').waitFor({ timeout: 90000 });
assert.equal(await panel.getByText(/^(gehalten|gerissen) \(/).count(), 4);
await shot('prop-optimieren');
const row = panel.locator('tbody tr').filter({ has: page.getByRole('cell', { name: '2', exact: true }) }).filter({ has: button('ÜBERNEHMEN') }).first();
await row.getByRole('button', { name: 'ÜBERNEHMEN' }).click();
assert.equal(await hold.inputValue(), '2');
ok('Parameter eingestellt, optimiert und übernommen');

const start = async () => {
  const before = (await state()).liveSessions.map((s) => s.id);
  await button(/^PARALLEL STARTEN/).click();
  const found = await until(async () => (await state()).liveSessions.find((s) => !before.includes(s.id)), 'challenge started', 60);
  await page.getByTestId('challenge-metrics').waitFor();
  return found;
};
const first = await start();
assert.equal(first.run.strategyName, 'Puls A');
assert.equal(first.run.inputs.find((i) => i.title === 'Kerzen halten').value, 2);
assert.equal(first.trades.length + first.openPositions.length, 0);
ok(`Challenge gestartet, ${first.preset.firmName}, Kurs ${first.lastLivePrice} von ${first.lastProvider}`);

// 2. The strategy trades by itself, on closed candles only
const traded = await until(async () => { const s = await session(first.id); return s.openPositions.some((p) => p.entryId) && s; }, 'first strategy trade', 300);
ok(`Strategie-Trade geöffnet zu ${traded.openPositions[0].entryPrice}`);
await page.getByTestId('open-position').first().waitFor();

// 3. Trades by hand: a double click opens one position
await button('LONG ÖFFNEN').dblclick();
const withManual = await until(async () => { const s = await session(first.id); return s.openPositions.some((p) => !p.entryId) && s; }, 'manual trade');
await page.waitForTimeout(1500);
assert.equal((await session(first.id)).openPositions.filter((p) => !p.entryId).length, 1);
await shot('prop-metrikseite');
const manual = withManual.openPositions.find((p) => !p.entryId);
await page.getByTestId('open-position').filter({ hasText: 'Manuelle' }).getByRole('button', { name: 'Beenden' }).click();
await until(async () => (await session(first.id)).trades.some((t) => t.source === 'MANUAL'), 'manual trade closed');
assert.equal((await session(first.id)).trades.filter((t) => t.entryTime === manual.entryTime).length, 1);
ok('Trade von Hand geöffnet und beendet, Doppelklick gab nur einen');

const own = await until(async () => (await session(first.id)).openPositions.find((p) => p.entryId), 'strategy trade to close', 240);
await page.getByTestId('open-position').first().getByRole('button', { name: 'Beenden' }).click();
await page.getByText(/öffnet diesen Trade nicht wieder/).waitFor();
await button('TRADE BEENDEN').click();
await until(async () => !(await session(first.id)).openPositions.some((p) => p.id === own.id), 'strategy trade closed');
const byHand = (await session(first.id)).trades.filter((t) => t.entryTime === own.entryTime && t.source === 'STRATEGY');
assert.equal(byHand.length, 1);
ok(`Strategie-Trade beendet (${byHand[0].exitReason}), genau einmal gebucht`);

// 4. Detach the bot, refuse another market, put in another bot
await button('BOT LÖSEN').click();
await page.getByRole('alertdialog').getByRole('button', { name: 'BOT LÖSEN' }).click();
const free = await until(async () => { const s = await session(first.id); return !s.run && s; }, 'bot detached');
assert.equal(free.status, 'ACTIVE');
await page.getByText('Kein Bot eingesetzt', { exact: true }).waitFor();
await button('BOT EINSETZEN').click();
await page.getByLabel('Neuer Bot').selectOption('test_puls_c');
await button('EINSETZEN').last().click();
await page.getByText(/muss auf demselben Symbol und Zeitrahmen laufen/).waitFor();
assert.equal((await session(first.id)).run, null);
ok('Bot gelöst, Bot mit anderem Markt abgelehnt, Challenge bleibt aktiv');
await button('BOT EINSETZEN').click();
await page.getByLabel('Neuer Bot').selectOption('test_puls_b');
await button('EINSETZEN').last().click();
const swapped = await until(async () => { const s = await session(first.id); return s.run?.strategyName === 'Puls B' && s; }, 'bot swapped');
assert.equal(swapped.balanceUsd, free.balanceUsd);
assert.equal(swapped.trades.length, free.trades.length);
assert.equal(swapped.drawdownFloorUsd, free.drawdownFloorUsd);
ok('Anderer Bot eingesetzt, Kontostand, Grenzen und Trades unverändert');

// 5. A second challenge with the same strategy has its own account
await button(/NEUE CHALLENGE/).click();
await selects.selectOption('SAVED_STRATEGY:test_puls_a');
const second = await start();
assert.equal(second.balanceUsd, second.preset.accountSizeUsd);
assert.equal(second.trades.length, 0);
await button('ZUR ÜBERSICHT').click();
assert.equal(await page.getByTestId('challenge-card').count(), 2);
await shot('prop-uebersicht');
ok('Zweite Challenge mit eigenem Konto, beide in der Übersicht');

// 6. Everything survives a restart
await page.getByTestId('challenge-card').last().click();
await button('PAUSE').click();
const paused = await until(async () => { const s = await session(first.id); return s.status === 'PAUSED' && s; }, 'paused');
if (restart) {
  execSync(restart, { stdio: 'ignore' });
  const after = await until(() => session(first.id).catch(() => null), 'server back', 60);
  for (const key of ['status', 'balanceUsd', 'phase', 'drawdownFloorUsd', 'dailyFloorUsd']) assert.equal(after[key], paused[key], key);
  assert.equal(after.trades.length, paused.trades.length);
  assert.equal(after.run.strategyName, 'Puls B');
  ok('Nach dem Neustart ist alles noch da');
}
const refused = await page.request.post(`${url}/api/prop-firm/live/control`, { data: { action: 'REMOVE', sessionId: first.id } });
assert.equal(refused.status(), 409);
await openOverview();
await page.getByTestId('challenge-card').filter({ hasText: 'PAUSIERT' }).click();
await button('FORTSETZEN').click();
await until(async () => (await session(first.id)).status === 'ACTIVE', 'resumed');

// 7. New attempt and abort are no failures
await button('NEUER VERSUCH').click();
await button('NEU STARTEN').click();
const fresh = await until(async () => { const s = await state(); return s.history.some((h) => h.id === first.id) && s; }, 'new attempt', 60);
assert.equal(fresh.history.find((h) => h.id === first.id).status, 'RESET_NEW_ATTEMPT');
await page.getByTestId('challenge-metrics').waitFor();
const third = fresh.liveSessions.find((s) => s.id !== second.id);
assert.equal(third.balanceUsd, third.preset.accountSizeUsd);
await button('CHALLENGE ABBRECHEN').click();
await button('ABBRECHEN').last().click();
await until(async () => (await session(third.id)).status === 'ABANDONED', 'aborted');
await page.getByText(/ABGEBROCHEN/).first().waitFor();
await button('ZUR ÜBERSICHT').click();
const finished = page.getByTestId('finished-challenges');
await finished.getByText('ABGEBROCHEN').first().waitFor();
await finished.getByText('NEUER VERSUCH').first().waitFor();
assert.equal(await finished.getByText(/GESCHEITERT/).count(), 0);
await shot('prop-beendet');
await button('Aus Cockpit nehmen').click();
await until(async () => !(await session(third.id)), 'removed');
ok('Neuer Versuch und Abbrechen zählen nicht als gescheitert, Entfernen erst danach');

assert.deepEqual(errors, []);
console.log('prop-challenge-browser-check: OK');
await browser.close();
