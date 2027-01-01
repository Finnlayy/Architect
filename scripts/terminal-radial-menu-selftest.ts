import assert from 'node:assert/strict';
import {
  DEFAULT_RADIAL_MENU_CONFIG,
  RADIAL_ACTION_CATALOG,
  RADIAL_ACTION_MAP,
  RADIAL_PRESETS,
  classifyTerminalOrderKind,
  getRadialSlotClockLabel,
  isValidRadialActionId,
  normalizeRadialMenuConfig,
  shouldTriggerTerminalPendingOrder,
} from '../src/features/lwc-chart/radialMenuConfig';
import {
  WORKSPACE_NAV,
  isLivestreamMode,
  isPropFirmMode,
} from '../src/shared/workspaceMode';

// 1. Catalog & Map integrity
assert.ok(RADIAL_ACTION_CATALOG.length >= 30, 'Expected >= 30 real radial actions');
for (const action of RADIAL_ACTION_CATALOG) {
  assert.equal(RADIAL_ACTION_MAP[action.id], action);
  assert.ok(isValidRadialActionId(action.id));
  assert.ok(action.shortLabel.length > 0 && action.shortLabel.length <= 16);
  assert.ok(action.label.length > 0);
}

// 2. Presets validity
for (const preset of RADIAL_PRESETS) {
  assert.equal(preset.slots.length, preset.slotCount);
  for (const id of preset.slots) {
    assert.ok(isValidRadialActionId(id), `Invalid preset action id: ${id}`);
  }
}

// 3. Normalization & edge cases
const normalizedCorrupt = normalizeRadialMenuConfig({
  slotCount: 10,
  slots: ['order_limit_long', 'invalid_id_xyz', 'order_set_sl'],
  customOrderSizeUsd: -999,
  sizePreset: 'unknown',
});
assert.equal(normalizedCorrupt.slotCount, 10);
assert.equal(normalizedCorrupt.slots.length, 10);
assert.equal(normalizedCorrupt.slots[0], 'order_limit_long');
assert.equal(normalizedCorrupt.slots[1], 'order_set_sl');
assert.equal(normalizedCorrupt.customOrderSizeUsd, DEFAULT_RADIAL_MENU_CONFIG.customOrderSizeUsd);
assert.equal(normalizedCorrupt.sizePreset, 'compact');

const normalizedSix = normalizeRadialMenuConfig({
  slotCount: 6,
  slots: DEFAULT_RADIAL_MENU_CONFIG.slots,
  customOrderSizeUsd: 125.5,
  sizePreset: 'standard',
});
assert.equal(normalizedSix.slots.length, 6);
assert.equal(normalizedSix.customOrderSizeUsd, 125.5);
assert.equal(normalizedSix.sizePreset, 'standard');

// 4. Clock labels
assert.equal(getRadialSlotClockLabel(0, 8), '12 Uhr');
assert.equal(getRadialSlotClockLabel(2, 8), '3 Uhr');
assert.equal(getRadialSlotClockLabel(4, 8), '6 Uhr');
assert.equal(getRadialSlotClockLabel(6, 8), '9 Uhr');

// 5. Limit / Stop order classification & triggers
assert.equal(classifyTerminalOrderKind('buy', 90000, 95000), 'LIMIT');
assert.equal(classifyTerminalOrderKind('buy', 98000, 95000), 'STOP');
assert.equal(classifyTerminalOrderKind('sell', 98000, 95000), 'LIMIT');
assert.equal(classifyTerminalOrderKind('sell', 90000, 95000), 'STOP');

assert.equal(shouldTriggerTerminalPendingOrder({ side: 'buy', kind: 'LIMIT', price: 90000 }, 90500), false);
assert.equal(shouldTriggerTerminalPendingOrder({ side: 'buy', kind: 'LIMIT', price: 90000 }, 89999), true);
assert.equal(shouldTriggerTerminalPendingOrder({ side: 'buy', kind: 'STOP', price: 98000 }, 98100), true);
assert.equal(shouldTriggerTerminalPendingOrder({ side: 'sell', kind: 'LIMIT', price: 98000 }, 98000), true);
assert.equal(shouldTriggerTerminalPendingOrder({ side: 'sell', kind: 'STOP', price: 90000 }, 89900), true);

// 6. Workspace mode contract
assert.ok(WORKSPACE_NAV.some((item) => item.mode === 'RADIAL_CONFIG'));
assert.equal(isLivestreamMode('RADIAL_CONFIG'), false);
assert.equal(isPropFirmMode('RADIAL_CONFIG'), false);

console.log('terminal-radial-menu-selftest: ALL CHECKS PASSED');
