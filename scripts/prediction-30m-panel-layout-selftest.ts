import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  PREDICTION_30M_PANEL_MAX_HEIGHT_PX,
  prediction30mPanelFitsChart,
} from '../src/features/prediction-30m/prediction30mPanelLayout';

assert.equal(PREDICTION_30M_PANEL_MAX_HEIGHT_PX, 196);
assert.equal(prediction30mPanelFitsChart(196, 420), true);
assert.equal(prediction30mPanelFitsChart(440, 420), false);
assert.equal(prediction30mPanelFitsChart(220, 420), false);

const panelSrc = readFileSync(
  resolve(process.cwd(), 'src/features/prediction-30m/Prediction30mFloatingPanel.tsx'),
  'utf8'
);
assert.match(panelSrc, /PREDICTION_30M_PANEL_MAX_HEIGHT_PX/);
assert.match(panelSrc, /overflow-y-auto/);
assert.match(panelSrc, /maxHeight:\s*PREDICTION_30M_PANEL_MAX_HEIGHT_PX/);

console.log('prediction-30m-panel-layout-selftest ok');
