import assert from 'node:assert/strict';
import test from 'node:test';
import { basins, drainage, dunes, erode, highlands, river } from '../src/world/highlands.js';
import { lakeMesh } from '../src/water/lakes.js';
import { Terrain } from '../src/world/terrain.js';

function field(size, seed = 417) {
  const res = size * 4, paintRes = size * 2;
  return Object.assign(Object.create(Terrain.prototype), {
    size, res, paintRes, seed, heights: new Float32Array(res * res), paint: new Uint8Array(paintRes * paintRes * 4),
  });
}

test('water exits through the lowest saddle and contributes once to boundary runoff', () => {
  const n = 9, h = new Float32Array(n*n).fill(8);
  for (let i = 2; i < 7; i++) for (let j = 2; j < 7; j++) h[i*n+j] = 1;
  h[4] = 0;
  h[4+n] = 5;
  const { level, parent, rain } = drainage(h, n);
  assert.equal(level[4*n+4], 5);
  let total = 0;
  for (let p = 0; p < h.length; p++) {
    if (parent[p] < 0) total += rain[p];
    else assert.ok(level[parent[p]] <= level[p] && rain[parent[p]] > rain[p]);
  }
  assert.equal(total, n*n);
});

test('dunes need broad paint, respond to wind, and do not accumulate on repaint', () => {
  const t = field(32);
  t.heights.fill(5);
  t.paint.fill(255, 0, 4 * t.paintRes * 2);
  dunes(t, 0);
  assert.ok(t.heights.every(h => h === 5));
  t.paint.fill(255);
  dunes(t, 0);
  const first = t.heights.slice();
  assert.ok(first.some(h => h > 7));
  dunes(t, 0, t.paint.slice());
  assert.deepEqual(t.heights, first);
  t.heights.fill(5);
  dunes(t, 90);
  assert.notDeepEqual(t.heights, first);
});

test('seeded highlands keep a lake, dry dune beds, two streams and bounded erosion', () => {
  const t = field(256);
  function generate() {
    const paths = highlands(t, t.seed);
    dunes(t, 34);
    t.limitRelief();
    return paths;
  }
  const paths = generate(), before = t.heights.slice();
  assert.equal(paths.length, 2);
  assert.deepEqual(generate(), paths);
  assert.deepEqual(t.heights, before);
  assert.ok(before.some(v => v > 30));
  erode(t, 0);
  assert.ok(t.heights.some((v, i) => v < before[i]));
  assert.ok(t.heights.every((v, i) => Number.isFinite(v) && v <= before[i] && (before[i] > 0 || v === before[i])));
  const map = basins(t);
  assert.ok(map.wet[131*256+116]);
  assert.ok(lakeMesh(map, 1).length > lakeMesh(map, .5).length);
  t.paint.fill(255);
  assert.equal(lakeMesh(basins(t), 1).length, 0);
});

test('a spring cuts a bounded downstream channel and a submerged source does nothing', () => {
  const t = field(256);
  for (let i = 0; i < t.heights.length; i++) t.heights[i] = 10 - Math.floor(i/t.res)*.018;
  const before = t.heights.slice();
  assert.equal(river(t, 0, 64, 4, 0), null);
  assert.deepEqual(t.heights, before);
  const path = river(t, 0, -24, 4, 0);
  assert.ok(path.points.length > 10 && path.points.length <= 256);
  assert.ok(path.points.at(-1)[1] > path.points[0][1]);
  assert.ok(t.heightAt(0, -24) < 10 - 104*4*.018);
  assert.ok(t.heights.every(v => Number.isFinite(v)));
});
