// Places every drawing tool with real mouse clicks. Needs Playwright and a running test server:
//   node scripts/drawing-tools-browser-check.mjs http://127.0.0.1:3010 [folder for screenshots]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const url = process.argv[2] || 'http://127.0.0.1:3010';
const shots = process.argv[3];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1700, height: 1000 }, deviceScaleFactor: shots ? 2 : 1 });
page.setDefaultTimeout(6000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let failed = 0;
const check = async (name, fn) => {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  try {
    await fn();
    console.log(`ok    ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${name}: ${String(err.message).slice(0, process.env.VERBOSE ? 3000 : 160)}`);
  }
};
const shot = (name) => (shots ? page.screenshot({ path: `${shots}/${name}.png` }) : null);

await page.goto(url, { waitUntil: 'domcontentloaded' });
const bar = page.getByLabel('TradingView / Pionex Zeichentools');
const pane = page.locator('[data-lwc-pane="candles"]').first();
await page.locator('[data-drawing-layer]').first().waitFor({ timeout: 60000 });
await pane.scrollIntoViewIfNeeded();
await page.waitForTimeout(1500);

const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('omega_chart_drawings_v1') || '{}'));
const all = async () => Object.values(await stored()).flat();
const clear = async () => {
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  if (!(await all()).length) return;
  await bar.getByLabel('Alle Zeichnungen löschen').click();
  await bar.getByRole('button', { name: 'Löschen', exact: true }).click();
};
// The forecast window covers the left quarter, so everything happens to the right of it
const at = async (rx, fy) => {
  const fx = 0.24 + rx * 0.72;
  const b = await pane.boundingBox();
  return [b.x + (b.width - 88) * fx, b.y + (b.height - 28) * fy];
};
const click = async (fx, fy) => {
  const [x, y] = await at(fx, fy);
  await page.mouse.move(x, y, { steps: 3 });
  await page.waitForTimeout(40);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(60);
};
const dragMouse = async (from, to) => {
  await page.mouse.move(...(await at(...from)), { steps: 2 });
  await page.mouse.down();
  await page.mouse.move(...(await at(...to)), { steps: 15 });
  await page.waitForTimeout(40);
  await page.mouse.up();
  await page.waitForTimeout(100);
};
const GROUPS = {
  'Fadenkreuz & Cursor': ['Fadenkreuz', 'Punkt-Cursor', 'Pfeil'],
  lines: ['Trendlinie', 'Strahl', 'Horizontale Linie', 'Vertikale Linie'],
  fib: ['Fib-Retracement', 'Trend-Fib-Extension', 'Paralleler Kanal'],
  patterns: ['Rechteck / Zone', 'XABCD-Muster', 'Kopf-Schulter (SKS)'],
  positions: ['Long-Position (CRV)', 'Short-Position (CRV)', 'Preisspanne / Prognose'],
  brush: ['Pinsel (Freihand)', 'Textmarker'],
  text: ['Textnotiz', 'Callout-Hinweis'],
  stamp: ['Chart-Marker / Stempel'],
};
const arm = async (label) => {
  const group = Object.values(GROUPS).find((g) => g.includes(label));
  if (!group) return bar.getByLabel(label, { exact: true }).click();
  let button = null;
  for (const name of group) {
    const b = bar.locator(`button[aria-label="${name}"]`);
    if (await b.count()) button = b;
  }
  if (group.length === 1) return button.click();
  await button.click({ button: 'right' });
  await bar.locator('.absolute.left-full').getByRole('button', { name: label }).first().click();
};
const range = () =>
  page.evaluate(() => document.querySelector('[data-drawing-id] line')?.getAttribute('x1') ?? null);

const P5 = [[0.12, 0.6], [0.2, 0.3], [0.28, 0.5], [0.36, 0.25], [0.44, 0.55]];
const SKS = [[0.12, 0.45], [0.2, 0.6], [0.28, 0.25], [0.36, 0.6], [0.44, 0.45]];
const TOOLS = [
  ['trend_line', 'Trendlinie', P5.slice(0, 2)],
  ['trend_ray', 'Strahl', P5.slice(0, 2)],
  ['trend_horizontal', 'Horizontale Linie', [[0.3, 0.4]]],
  ['trend_vertical', 'Vertikale Linie', [[0.3, 0.4]]],
  ['fib_retracement', 'Fib-Retracement', [[0.2, 0.7], [0.4, 0.3]]],
  ['fib_extension', 'Trend-Fib-Extension', [[0.1, 0.8], [0.2, 0.6], [0.3, 0.7]]],
  ['parallel_channel', 'Paralleler Kanal', [[0.15, 0.6], [0.4, 0.4], [0.3, 0.7]]],
  ['pattern_rectangle', 'Rechteck / Zone', [[0.2, 0.3], [0.4, 0.6]]],
  ['pattern_xabcd', 'XABCD-Muster', P5],
  ['pattern_head_shoulders', 'Kopf-Schulter (SKS)', SKS],
  ['position_long', 'Long-Position (CRV)', [[0.3, 0.5]]],
  ['position_short', 'Short-Position (CRV)', [[0.3, 0.5]]],
  ['price_range_forecast', 'Preisspanne / Prognose', [[0.2, 0.7], [0.4, 0.3]]],
  ['marker_stamp', 'Chart-Marker / Stempel', [[0.3, 0.4]]],
];

await clear();
for (const [id, label, points] of TOOLS) {
  await check(id, async () => {
    await clear();
    await arm(label);
    for (const p of points) await click(...p);
    const list = await all();
    assert.equal(list.length, 1, `gespeichert: ${list.length}`);
    assert.equal(list[0].toolId, id);
    const g = page.locator(`[data-drawing-id][data-drawing-tool="${id}"]`).first();
    const box = await g.boundingBox();
    assert.ok(box && box.width + box.height > 8, 'nicht sichtbar');
    assert.equal(await page.locator('[data-drawing-preview]').count(), 0);
    assert.equal(await page.locator('[data-drawing-cursor="cursor_crosshair"]').count(), 1, 'Werkzeug bleibt aktiv');
    await shot(id);
  });
}
for (const [id, label] of [['brush', 'Pinsel (Freihand)'], ['highlighter', 'Textmarker']]) {
  await check(id, async () => {
    await clear();
    await arm(label);
    await dragMouse([0.2, 0.3], [0.4, 0.6]);
    const [d] = await all();
    assert.equal(d?.toolId, id);
    assert.ok(d.anchors.length > 5, `${d.anchors.length} Punkte`);
    await shot(id);
  });
}
await check('text_note', async () => {
  await clear();
  await arm('Textnotiz');
  await click(0.3, 0.4);
  await page.keyboard.type('Hallo <b>Finn</b>');
  await page.keyboard.press('Enter');
  assert.equal((await all())[0]?.text, 'Hallo <b>Finn</b>');
  const [x, y] = await at(0.3, 0.4);
  await page.mouse.dblclick(x + 20, y - 3);
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Neu');
  await page.keyboard.press('Enter');
  const list = await all();
  assert.deepEqual(list.map((d) => d.text), ['Neu']);
});
await check('text_callout', async () => {
  await clear();
  await arm('Callout-Hinweis');
  await click(0.3, 0.6);
  await click(0.4, 0.3);
  await page.keyboard.type('Ausbruch');
  await page.keyboard.press('Enter');
  assert.equal((await all())[0]?.text, 'Ausbruch');
  await shot('text_callout');
});
await check('ruler_measure', async () => {
  await clear();
  await arm('Lineal');
  await click(0.2, 0.7);
  await click(0.4, 0.3);
  const text = await page.locator('[data-drawing-tool="ruler_measure"]').first().textContent();
  assert.match(text, /%.*Kerzen/);
  assert.equal((await all()).length, 0, 'Lineal darf nicht gespeichert werden');
  await shot('ruler_measure');
  await click(0.7, 0.2);
  assert.equal(await page.locator('[data-drawing-tool="ruler_measure"]').count(), 0);
});

const drawLine = async (a = [0.55, 0.65], b = [0.75, 0.35]) => {
  await clear();
  await arm('Trendlinie');
  await click(...a);
  await click(...b);
  return (await all())[0];
};
await check('zoom_in und Reset', async () => {
  await drawLine();
  await page.waitForTimeout(300);
  const before = await range();
  await arm('Zoom-In');
  await dragMouse([0.5, 0.2], [0.8, 0.8]);
  await page.waitForTimeout(400);
  const zoomed = await range();
  assert.ok(Math.abs(zoomed - before) > 20, 'kein Zoom');
  await shot('zoom_in');
  await page.getByRole('button', { name: 'Reset', exact: false }).first().click();
  await page.waitForTimeout(600);
  assert.ok(Math.abs((await range()) - before) < 3, `Reset: ${await range()} statt ${before}`);
});
await check('Cursor-Arten', async () => {
  for (const [label, id] of [['Punkt-Cursor', 'cursor_dot'], ['Pfeil', 'cursor_arrow'], ['Fadenkreuz', 'cursor_crosshair']]) {
    await arm(label);
    await page.mouse.move(...(await at(0.4, 0.5)));
    await page.waitForTimeout(150);
    assert.equal(await page.locator(`[data-drawing-cursor="${id}"]`).count(), 1);
    await shot(id);
  }
  await arm('Punkt-Cursor');
  await arm('Strahl');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-drawing-cursor="cursor_dot"]').count(), 1, 'letzter Cursor fehlt');
  await arm('Fadenkreuz');
});
await check('Verschieben, Griff ziehen, Sperren', async () => {
  const d0 = await drawLine();
  await dragMouse([0.65, 0.5], [0.6, 0.4]);
  const d1 = (await all())[0];
  assert.notDeepEqual(d1.anchors, d0.anchors);
  const slope = (d) => d.anchors[1].price - d.anchors[0].price;
  assert.ok(Math.abs(slope(d1) - slope(d0)) < Math.abs(slope(d0)) * 1e-6);
  await dragMouse([0.7, 0.25], [0.8, 0.6]);
  const d2 = (await all())[0];
  assert.deepEqual(d2.anchors[0], d1.anchors[0]);
  assert.notDeepEqual(d2.anchors[1], d1.anchors[1]);
  await bar.getByLabel('Alle Zeichnungen sperren').click();
  await dragMouse([0.8, 0.6], [0.7, 0.3]);
  assert.deepEqual((await all())[0].anchors, d2.anchors);
  await page.keyboard.press('Delete');
  assert.equal((await all()).length, 1, 'gesperrt gelöscht');
  await bar.getByLabel('Alle Zeichnungen entsperren').click();
});
await check('Ausblenden, Entf, Esc, Zeichenmodus halten', async () => {
  await drawLine();
  await bar.getByLabel('Alle Zeichnungen ausblenden').click();
  assert.equal(await page.locator('[data-drawing-id]').count(), 0);
  await bar.getByLabel('Alle Zeichnungen einblenden').click();
  assert.equal(await page.locator('[data-drawing-id]').count(), 1);
  await click(0.65, 0.5);
  await page.keyboard.press('Delete');
  assert.equal((await all()).length, 0);
  await arm('Trendlinie');
  await click(0.3, 0.3);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-drawing-preview]').count(), 0);
  assert.equal(await page.locator('[data-drawing-cursor="tool"]').count(), 1);
  await page.keyboard.press('Escape');
  await bar.getByLabel('Zeichenmodus aktiv halten').click();
  await arm('Horizontale Linie');
  await click(0.3, 0.3);
  await click(0.3, 0.5);
  assert.equal((await all()).length, 2);
  await page.keyboard.press('Escape');
  await bar.getByLabel('Zeichenmodus aktiv halten').click();
});
await check('Position: Ziel kann nicht unter den Einstieg', async () => {
  await clear();
  await arm('Long-Position (CRV)');
  await click(0.3, 0.5);
  const [h] = await page.locator('[data-drawing-handle="1"]').all();
  const b = await h.boundingBox();
  const [, y] = await at(0.3, 0.95);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, y, { steps: 8 });
  await page.mouse.up();
  const [entry, target, stop] = (await all())[0].anchors.map((a) => a.price);
  assert.ok(target > entry && stop < entry);
});
await check('Magnet', async () => {
  await clear();
  await bar.getByLabel('Magnet-Modus').click();
  await arm('Horizontale Linie');
  const [x, y0] = await at(0.6, 0);
  // Walk down until the price snaps: then two neighbouring rows give the same price
  const prices = [];
  await bar.getByLabel('Zeichenmodus aktiv halten').click();
  for (let y = y0 + 60; y < y0 + 330; y += 6) {
    await page.mouse.click(x, y);
    prices.push((await all())[0].anchors[0].price);
  }
  await bar.getByLabel('Zeichenmodus aktiv halten').click();
  await bar.getByLabel('Magnet-Modus').click();
  assert.ok(new Set(prices).size < prices.length, 'rastet nicht ein');
});
await check('Kürzel', async () => {
  await clear();
  for (const [key, id] of [['Alt+t', 'Trendlinie'], ['Alt+h', 'Horizontale Linie'], ['Alt+v', 'Vertikale Linie'], ['Alt+f', 'Fib-Retracement']]) {
    await page.keyboard.press(key);
    await page.getByText(`Werkzeug: ${id}`).waitFor({ timeout: 2000 });
  }
  await page.keyboard.press('Escape');
});
await check('Chart verschiebt sich nur ohne Werkzeug', async () => {
  await drawLine();
  await page.waitForTimeout(200);
  const x0 = Number(await range());
  await dragMouse([0.3, 0.2], [0.4, 0.2]);
  await page.waitForTimeout(200);
  const x1 = Number(await range());
  assert.ok(Math.abs(x1 - x0) > 20, 'kein Verschieben ohne Werkzeug');
  await arm('Pinsel (Freihand)');
  await dragMouse([0.2, 0.2], [0.3, 0.2]);
  await page.waitForTimeout(200);
  const line = page.locator('[data-drawing-tool="trend_line"] line').first();
  assert.ok(Math.abs(Number(await line.getAttribute('x1')) - x1) < 1.5, 'Chart lief beim Zeichnen mit');
});
await check('Neuladen, Zeitrahmen, Mausrad: gleicher Preis und Zeitpunkt', async () => {
  const d = await drawLine();
  await page.mouse.move(...(await at(0.4, 0.3)));
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(300);
  assert.deepEqual((await all())[0], d);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('[data-drawing-tool="trend_line"]').waitFor({ timeout: 60000 });
  assert.deepEqual((await all())[0], d);
  await shot('nach-neuladen');
});
await check('Klickpunkt, Zeitrahmen- und Symbolwechsel', async () => {
  const d = await drawLine();
  const [x, y] = await at(0.55, 0.65);
  const h = await page.locator('[data-drawing-handle="0"]').boundingBox();
  assert.ok(Math.hypot(h.x + h.width / 2 - x, h.y + h.height / 2 - y) < 2, 'Punkt sitzt nicht am Klick');
  const line = page.locator('[data-drawing-id][data-drawing-tool="trend_line"]');
  await page.getByRole('button', { name: '1h', exact: true }).first().click();
  await page.waitForTimeout(4000);
  assert.equal(await line.count(), 1);
  assert.deepEqual((await all())[0].anchors, d.anchors);
  await shot('zeitrahmen-1h');
  await page.getByRole('button', { name: '15m', exact: true }).first().click();
  await page.waitForTimeout(2500);
  const pick = async (symbol) => {
    await page.locator('header button, button').filter({ hasText: '/USDT' }).first().click();
    await page.keyboard.type(symbol);
    await page.waitForTimeout(1500);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(4000);
  };
  const first = Object.entries(await stored()).find(([, list]) => list.length)[0];
  await pick('ETHUSDT');
  await shot('anderes-symbol');
  assert.equal(await line.count(), 0, 'alte Zeichnung auf neuem Symbol');
  await pick(first.replace('/', ''));
  assert.equal(await line.count(), 1, 'Zeichnung nach Rückkehr weg');
});
await check('keine Fehler im Browser', async () => assert.deepEqual(errors, []));
await clear();
await browser.close();
console.log(failed ? `${failed} fehlgeschlagen` : 'drawing-tools-browser-check: OK');
process.exit(failed ? 1 : 0);
