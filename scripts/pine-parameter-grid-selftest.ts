import assert from 'node:assert/strict';
import { buildVariants, optimizableInputs, rangeValues } from '../src/engine/pineParameterGrid';

assert.deepEqual(rangeValues({ id: 'a', min: 0.1, max: 0.5, step: 0.1 }), [0.1, 0.2, 0.3, 0.4, 0.5]);
assert.deepEqual(rangeValues({ id: 'a', min: 10, max: 14, step: 3 }), [10, 13]);
assert.throws(() => rangeValues({ id: 'a', min: 1, max: 2, step: 0 }));
assert.deepEqual(rangeValues({ id: 'a', min: 0, max: 5e-7, step: 1e-7 }), [0, 1e-7, 2e-7, 3e-7, 4e-7, 5e-7]);

// A billion steps cost no memory
const huge = buildVariants({ a: 0 }, [{ id: 'a', min: 0, max: 1, step: 1e-9 }], 5);
assert.deepEqual(huge.map((v) => v.a), [0, 0.333333333, 0.666666667, 1]);

const base = { len: 14, mult: 1.5, on: true };
const ranges = [{ id: 'len', min: 10, max: 12, step: 1 }, { id: 'mult', min: 1, max: 2, step: 0.5 }];
const all = buildVariants(base, ranges, 100);
assert.equal(all.length, 10); // current + 3 x 3
assert.deepEqual(all[0], base);
assert.ok(all.every((v) => v.on === true));

const wide = [{ id: 'len', min: 1, max: 1000, step: 1 }, { id: 'mult', min: 1, max: 10, step: 0.5 }];
const few = buildVariants(base, wide, 40);
assert.ok(few.length <= 40 && few.length > 30);
assert.deepEqual(few, buildVariants(base, wide, 40));

const num = { id: 'n', title: 'n', type: 'int', defval: 3 };
assert.deepEqual(
  optimizableInputs([num, { ...num, id: 'b', defval: true }, { ...num, id: 'o', options: [1, 3] }]).map((m) => m.id),
  ['n']
);
console.log('pine-parameter-grid: OK');
