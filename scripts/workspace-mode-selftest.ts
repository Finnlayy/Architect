import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WORKSPACE_NAV,
  isLivestreamMode,
  isPropFirmMode,
  streamContainsPropFirm,
} from '../src/shared/workspaceMode';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function readSource(relativePath: string): string {
  return readFileSync(join(repoRoot, relativePath), 'utf8');
}

// --- Task 1: workspace-mode contract ---------------------------------------
assert.deepEqual(
  WORKSPACE_NAV.map((item) => item.mode),
  ['TERMINAL', 'BACKTEST', 'OPTIMIZER', 'PROP_FIRM', 'PIONEX_WALLET', 'RADIAL_CONFIG', 'LIVESTREAM']
);
assert.equal(WORKSPACE_NAV.find((item) => item.mode === 'PROP_FIRM')?.label, 'PROP-FIRM');
assert.equal(WORKSPACE_NAV.find((item) => item.mode === 'PIONEX_WALLET')?.label, 'WALLET');
assert.equal(WORKSPACE_NAV.find((item) => item.mode === 'LIVESTREAM')?.label, 'STREAM');
assert.equal(isPropFirmMode('PROP_FIRM'), true);
assert.equal(isPropFirmMode('PIONEX_WALLET'), false);
assert.equal(isPropFirmMode('LIVESTREAM'), false);
assert.equal(isLivestreamMode('LIVESTREAM'), true);
assert.equal(isLivestreamMode('PIONEX_WALLET'), false);
assert.equal(isLivestreamMode('PROP_FIRM'), false);
assert.equal(streamContainsPropFirm(), false);

// --- Task 2: Prop Firm fullscreen shell ------------------------------------
const propFirmShell = readSource('src/components/PropFirmStudioWindow.tsx');
assert.ok(
  propFirmShell.includes('PROP FIRM ARENA'),
  'PropFirmStudioWindow must label the Prop Firm Arena surface'
);
assert.ok(
  propFirmShell.includes('PropFirmArenaPage'),
  'PropFirmStudioWindow must mount PropFirmArenaPage'
);
assert.ok(
  propFirmShell.includes('PROP-FIRM'),
  'PropFirmStudioWindow header must expose the PROP-FIRM tab'
);

// --- Task 3: mount Prop Firm as its own App workspace ----------------------
const appSource = readSource('src/App.tsx');
assert.ok(appSource.includes("'PROP_FIRM'"), 'App must handle the PROP_FIRM workspace mode');
assert.ok(
  appSource.includes('PropFirmStudioWindow'),
  'App must lazy-load and mount PropFirmStudioWindow'
);
assert.ok(appSource.includes('PROP-FIRM'), 'App header must expose a PROP-FIRM button');

const backtestSource = readSource('src/components/BacktestStudioWindow.tsx');
assert.ok(
  backtestSource.includes('onOpenPropFirm'),
  'Backtest Studio must accept and render onOpenPropFirm'
);

const optimizerSource = readSource('src/components/OptimizerBenchmarkWindow.tsx');
assert.ok(
  optimizerSource.includes('onOpenPropFirm'),
  'Optimizer Lab must accept and render onOpenPropFirm'
);

// --- Task 4: Livestream is studio-only -------------------------------------
const streamSource = readSource('src/components/BroadcastStreamFullscreen.tsx');
assert.equal(
  streamSource.includes('PROP_FIRM'),
  false,
  'BroadcastStreamFullscreen must not mount the PROP_FIRM page'
);
assert.equal(
  streamSource.includes('PropFirmArenaPage'),
  false,
  'BroadcastStreamFullscreen must not import PropFirmArenaPage'
);
assert.equal(
  streamSource.includes('2. PROP FIRM ARENA'),
  false,
  'BroadcastStreamFullscreen must not render the old 2-page switcher button'
);
assert.ok(
  streamSource.includes('TV STUDIO STREAM') || streamSource.includes('BÖRSENSTUDIO'),
  'BroadcastStreamFullscreen must keep the studio header label'
);

console.log('workspace-mode-selftest ok');
