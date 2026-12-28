// Loads a small script, changes an input, optimizes and takes over the best variant, on real prices.
//   node scripts/pine-optimizer-browser-check.mjs http://127.0.0.1:3010 [folder for screenshots]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const url = process.argv[2] || 'http://127.0.0.1:3010';
const shots = process.argv[3];
const source = `//@version=6
strategy("Durchschnitt", overlay=true, initial_capital=1000)
len = input.int(20, "Länge", minval=2)
shorts = input.bool(false, "Shorts")
avg = ta.sma(close, len)
plot(avg)
if ta.crossover(close, avg)
    strategy.entry("L", strategy.long, qty=900 / close)
if ta.crossunder(close, avg)
    strategy.close("L")
    if shorts
        strategy.entry("S", strategy.short, qty=900 / close)
`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1700, height: 1000 }, deviceScaleFactor: shots ? 2 : 1 });
page.setDefaultTimeout(30000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const store = async () => (await (await page.request.get(`${url}/api/strategies`)).json());
const active = async () => {
  const s = await store();
  return { strategy: s.strategies.find((x) => x.id === s.activeStrategyId), result: s.lastResults[s.activeStrategyId] };
};
const until = async (fn, what) => {
  for (let i = 0; i < 60; i++) {
    const v = await fn();
    if (v) return v;
    await page.waitForTimeout(500);
  }
  throw new Error(`timeout: ${what}`);
};

await page.goto(url, { waitUntil: 'domcontentloaded' });
const openTab = () => page.getByRole('button', { name: /Pine v6/ }).first().click();
await openTab();
await page.getByRole('button', { name: '.PINE LADEN' }).first().waitFor();
await page.waitForTimeout(3000);
await page.getByLabel('Pine-Datei laden').first().setInputFiles({ name: 'test.pine', mimeType: 'text/plain', buffer: Buffer.from(source) });
const first = await until(async () => { const a = await active(); return a.result?.pine?.title === 'Durchschnitt' && a; }, 'first backtest');
assert.equal(first.result.isSynthetic, false);
console.log('ok    Skript geladen,', first.result.metrics.totalTrades, 'Trades');

await page.getByText(/^EINGABEN \(/).first().click();
const field = page.getByLabel('Länge', { exact: true }).first();
await until(() => field.isEnabled(), 'inputs enabled');
await field.fill('9');
await field.press('Enter');
const changed = await until(async () => { const a = await active(); return a.result?.metrics && Object.values(a.strategy.pineInputs || {}).includes(9) && a.result.executedAt !== first.result.executedAt && a; }, 'changed backtest');
assert.notEqual(changed.result.metrics.netProfitUsd, first.result.metrics.netProfitUsd);
await page.reload({ waitUntil: 'domcontentloaded' });
await openTab();
await page.getByText(/^EINGABEN \(/).first().click();
assert.equal(await page.getByLabel('Länge', { exact: true }).first().inputValue(), '9');
console.log('ok    Eingabe wirkt und bleibt nach dem Neuladen');

await page.getByRole('button', { name: /OPTIMIZER/ }).first().click();
const panel = page.getByTestId('pine-optimizer');
await panel.getByRole('checkbox').first().check();
await panel.getByLabel('Länge min').fill('5');
await panel.getByLabel('Länge max').fill('30');
await panel.getByLabel('Länge step').fill('5');
await panel.getByRole('button', { name: '7 VARIANTEN TESTEN' }).click();
await panel.getByText('fertig').waitFor({ timeout: 60000 });
if (shots) await page.screenshot({ path: `${shots}/optimizer.png` });
const row = panel.locator('tbody tr').filter({ has: page.getByRole('button', { name: 'ÜBERNEHMEN' }) }).first();
const cells = await row.locator('td').allTextContents();
await row.getByRole('button', { name: 'ÜBERNEHMEN' }).click();
const len = Number(cells[0]);
const taken = await until(async () => { const a = await active(); return Object.values(a.strategy.pineInputs || {}).includes(len) && a.result.executedAt > changed.result.executedAt && a; }, 'applied backtest');
assert.equal(taken.strategy.pineSource.trim(), source.trim());
assert.equal(taken.result.metrics.totalTrades, parseInt(cells[1], 10));
assert.equal(`${taken.result.metrics.netReturnPct.toFixed(2)}%`, cells[2]);
await until(async () => (await panel.locator('tr', { hasText: 'AKTIV' }).count()) === 1, 'active row');
console.log(`ok    Länge ${len} übernommen, Backtest zeigt dieselben Zahlen: ${cells.slice(1, 6).join(' | ')}`);
assert.deepEqual(errors, []);
console.log('pine-optimizer-browser-check: OK');
await browser.close();
