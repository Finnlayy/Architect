import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (rel: string) => readFileSync(join(repoRoot, rel), 'utf8');

const chart = read('src/components/TerminalWorkspaceChart.tsx');
assert.equal(chart.includes('buildClosedLoopUiPreviewMarkers'), false);
assert.equal(chart.includes('closedLoopUiPreview'), false);
assert.equal(chart.includes('+3 Vorschau'), false);
assert.ok(chart.includes('mapTensorSamplesToChartMarkers'));
assert.ok(chart.includes('mapPendingConfirmationsToChartMarkers'));
assert.ok(chart.includes('setShowClosedLoopDots((v) => !v)'));
assert.ok(chart.includes('Live Closed-Loop 3-Bar Punkte ein- oder ausblenden'));

const tree = read('src/features/lwc-chart/ChartObjectTreePanel.tsx');
assert.equal(tree.includes('UI-Vorschau'), false);
assert.equal(tree.includes('onToggleClosedLoopUiPreview'), false);

const contracts = read('src/features/lwc-chart/proChartContracts.ts');
assert.equal(contracts.includes('buildClosedLoopUiPreviewMarkers'), false);
assert.equal(contracts.includes('probability: 0.78'), false);
assert.equal(contracts.includes('ui-preview-green'), false);

const voice = read('src/services/voiceCommentatorService.ts');
assert.ok(voice.includes('beginChartClosedLoopCheck'));
assert.ok(voice.includes('Chart closed-loop checks run even when the voice commentator is muted.'));
assert.ok(voice.includes('Pending closed-loop checks keep running even when voice is muted.'));
const streamOffBlock = voice.slice(
  voice.indexOf('public setStreamingModeActive'),
  voice.indexOf('public isVoiceModeEnabled')
);
assert.equal(streamOffBlock.includes('this.pendingConfirmations.clear()'), false);
assert.ok(chart.includes('effectiveClosedLoopMarkers.length'));
assert.ok(chart.includes('5_000'));

console.log('closed-loop-live-markers-selftest ok');
