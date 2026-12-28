// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGeom, project, headingAt, haversine } from '../js/geo.js';
import { buildImageList, laneTrack } from '../js/imagery.js';

// A 600 m road heading east, then 300 m heading north, near Newport.
const O = { lat: 51.58, lng: -3.0 };
const mPerLng = 111320 * Math.cos((O.lat * Math.PI) / 180);
const at = (east, north) => ({ lat: O.lat + north / 110574, lng: O.lng + east / mPerLng });
const path = [at(0, 0), at(600, 0), at(600, 300)];
const g = buildGeom(path);

test('geometry: length, heading and side', () => {
  assert.ok(Math.abs(g.total - 900) < 3, `total ${g.total}`);
  assert.ok(Math.abs(headingAt(g, 100) - 90) < 1);
  assert.ok(Math.abs(headingAt(g, 700) - 0) < 1);
  // Heading east, a point 5 m north is on the LEFT (negative side).
  const left = project(g, at(100, 5));
  assert.ok(Math.abs(left.d - 100) < 1 && left.side < -4.5);
  const right = project(g, at(100, -5));
  assert.ok(right.side > 4.5);
});

test('imagery: keeps our carriageway, skips the other one, marks gaps, follows links', async () => {
  const panos = new Map();
  const add = (id, p, links = []) => panos.set(id, { pano: id, ...p, date: '2023-06', links });
  // Our side: 2 m left of the line, every 10 m along the east leg...
  for (let e = 0; e <= 600; e += 10) add(`E${e}`, at(e, 2));
  // ...the other carriageway 12 m to the right (should never be used)...
  for (let e = 0; e <= 600; e += 10) add(`X${e}`, at(e, -12));
  // ...north leg has images 0-100 m and 220-300 m, nothing between (a real gap).
  for (let n = 10; n <= 100; n += 10) add(`N${n}`, at(598, n));
  for (let n = 220; n <= 300; n += 10) add(`N${n}`, at(598, n));
  // Hidden images on the east leg that nearest-search misses but links reach.
  panos.delete('E300'); panos.delete('E310'); panos.delete('E320'); panos.delete('E330');
  add('L1', at(305, 2), [{ pano: 'L2', heading: 90 }]);
  add('L2', at(318, 2), [{ pano: 'X330', heading: 270 }]);
  panos.get('E290').links = [{ pano: 'L1', heading: 91 }, { pano: 'X290', heading: 180 }];

  const hidden = new Set(['L1', 'L2']);
  const lookupNear = async (p, radius) => {
    let best = null;
    for (const v of panos.values()) {
      if (hidden.has(v.pano)) continue;
      const dist = haversine(p, v);
      if (dist <= radius && (!best || dist < best.dist)) best = { dist, v };
    }
    return best ? { ...best.v } : null;
  };
  const lookupById = async (id) => (panos.has(id) ? { ...panos.get(id) } : null);

  const { images, gaps } = await buildImageList(g, { lookupNear, lookupById });
  const ids = images.map((i) => i.pano);
  assert.ok(!ids.some((id) => id.startsWith('X')), 'never uses the other carriageway');
  assert.ok(ids.includes('L1') && ids.includes('L2'), 'filled the hole by following links');
  for (let i = 1; i < images.length; i++) assert.ok(images[i].d > images[i - 1].d, 'in route order');
  assert.equal(gaps.length, 1, JSON.stringify(gaps));
  assert.ok(Math.abs(gaps[0].from - 700) < 3 && Math.abs(gaps[0].to - 820) < 3);
  const north = images.find((i) => i.pano === 'N50');
  assert.ok(Math.abs(north.heading) < 1 || Math.abs(north.heading - 360) < 1);
});

test('lane track: smooth, interpolated, ignores one odd photo', () => {
  const imgs = [0, 10, 20, 30, 40, 50].map((d, i) => ({ d, side: i === 2 ? 6 : -2 }));
  const sideAt = laneTrack(imgs);
  assert.equal(sideAt(20), -2); // the odd one out is smoothed away
  assert.equal(sideAt(-5), -2);
  assert.equal(sideAt(999), -2);
  const two = laneTrack([{ d: 0, side: -2 }, { d: 10, side: 0 }]);
  assert.ok(two(5) > -2.01 && two(5) < 0.01);
  assert.equal(laneTrack([])(5), 0);
});

test('imagery: prefers photos from our side of the road, using older ones if needed', async () => {
  // A 200 m road heading east. Newest photos (2025) were taken driving the
  // other way, 2 m right of the line. An older set (2023) is 2 m left.
  const road = buildGeom([at(0, 0), at(200, 0)]);
  const panos = new Map();
  for (let e = 0; e <= 200; e += 10) {
    panos.set(`O${e}`, { pano: `O${e}`, ...at(e, 2), date: '2023-08', links: [] });
    panos.set(`W${e}`, {
      pano: `W${e}`, ...at(e, -2), date: '2025-06', links: [],
      times: [{ pano: `A${e}`, date: '2009-01' }, { pano: `O${e}`, date: '2023-08' }],
    });
  }
  // Only the newest photo comes back from a search near a spot, as with Google.
  const lookupNear = async (p, radius) => {
    let best = null;
    for (const v of panos.values()) {
      if (!v.pano.startsWith('W')) continue;
      const dist = haversine(p, v);
      if (dist <= radius && (!best || dist < best.dist)) best = { dist, v };
    }
    return best ? { ...best.v } : null;
  };
  const lookupById = async (id) => (panos.has(id) ? { ...panos.get(id) } : null);
  const { images } = await buildImageList(road, { lookupNear, lookupById });
  assert.ok(images.length >= 18, `${images.length} images`);
  assert.ok(images.every((i) => i.pano.startsWith('O')), images.map((i) => i.pano).join(' '));

  // Only a very old photo from our side: still better than the other side.
  for (const v of panos.values()) if (v.times) v.times = v.times.filter((t) => t.pano.startsWith('A'));
  for (let e = 0; e <= 200; e += 10) panos.set(`A${e}`, { pano: `A${e}`, ...at(e, 2), date: '2009-01', links: [] });
  const old = await buildImageList(road, { lookupNear, lookupById });
  assert.ok(old.images.every((i) => i.pano.startsWith('A')), old.images.map((i) => i.pano).join(' '));

  // No older photo from our side: keeps the other-side ones rather than leave a gap.
  for (const v of panos.values()) if (v.times) v.times = [];
  const again = await buildImageList(road, { lookupNear, lookupById });
  assert.ok(again.images.length >= 18 && again.images.every((i) => i.pano.startsWith('W')));
});

test('imagery: drops photos on a side street, reuses photos on a loop back', async () => {
  // Out east 300 m, a U-turn, back west along the same road.
  const loop = buildGeom([at(0, 0), at(300, 0), at(300, 1), at(0, 1)]);
  const panos = new Map();
  for (let e = 0; e <= 300; e += 10) {
    panos.set(`E${e}`, { pano: `E${e}`, ...at(e, 2.5), date: '2025-06', links: [{ pano: 'x', heading: 90 }, { pano: 'y', heading: 270 }] });
  }
  // A side street photo right by the road, its own road running north-south.
  panos.set('S', { pano: 'S', ...at(150, 6), date: '2025-06', links: [{ pano: 'z', heading: 0 }, { pano: 'w', heading: 180 }] });
  const lookupNear = async (p, radius) => {
    let best = null;
    for (const v of panos.values()) {
      const dist = haversine(p, v);
      if (dist <= radius && (!best || dist < best.dist)) best = { dist, v };
    }
    return best ? { ...best.v } : null;
  };
  const lookupById = async (id) => (panos.has(id) ? { ...panos.get(id) } : null);
  const { images, gaps } = await buildImageList(loop, { lookupNear, lookupById });
  assert.ok(!images.some((i) => i.pano === 'S'), 'side street photo dropped');
  assert.ok(images.some((i) => i.d > 400), 'photos used again on the way back');
  assert.equal(gaps.length, 0, JSON.stringify(gaps));
});

test('imagery: goes by the way the Google car was driving, not just the side', async () => {
  // Google's line is off-centre here: the newest photos (driving the other
  // way) sit right on the line, the older ones (driving our way) 3 m left.
  const road = buildGeom([at(0, 0), at(200, 0)]);
  const panos = new Map();
  const links = [{ pano: 'a', heading: 90 }, { pano: 'b', heading: 270 }];
  for (let e = 0; e <= 200; e += 10) {
    panos.set(`O${e}`, { pano: `O${e}`, ...at(e, 3), date: e === 100 ? '2012-07' : '2021-12', car: 90, links });
    panos.set(`W${e}`, {
      pano: `W${e}`, ...at(e, 0.3), date: '2023-09', car: 270, links,
      times: [{ pano: `O${e}`, date: e === 100 ? '2012-07' : '2021-12' }],
    });
  }
  const lookupNear = async (p, radius) => {
    let best = null;
    for (const v of panos.values()) {
      if (!v.pano.startsWith('W')) continue;
      const dist = haversine(p, v);
      if (dist <= radius && (!best || dist < best.dist)) best = { dist, v };
    }
    return best ? { ...best.v } : null;
  };
  const lookupById = async (id) => (panos.has(id) ? { ...panos.get(id) } : null);
  const { images } = await buildImageList(road, { lookupNear, lookupById });
  assert.ok(images.every((i) => i.pano.startsWith('O') && i.way === 1), images.map((i) => i.pano).join(' '));
  assert.ok(!images.some((i) => i.pano === 'O100'), 'the lone 2012 photo between 2021 ones is left out');
});

test('imagery: before a left turn, uses photos from the left lane', async () => {
  // Two lanes our way. The newest drive was in the right lane (1.5 m right of
  // the line), an older one in the left lane (2 m left). Left turn at 300 m.
  const road = buildGeom([at(0, 0), at(400, 0)]);
  const links = [{ pano: 'a', heading: 90 }, { pano: 'b', heading: 270 }];
  const panos = [];
  for (let e = 0; e <= 400; e += 10) {
    panos.push({ pano: `R${e}`, ...at(e, -1.5), date: '2025-06', car: 90, links, times: [{ pano: `L${e}`, date: '2024-10' }] });
    panos.push({ pano: `L${e}`, ...at(e, 2), date: '2024-10', car: 90, links });
  }
  // As with Google, a search near a spot only finds the newest photo there;
  // the older drive (in the left lane) is only listed in its times.
  const lookupNear = async (p, radius) => {
    let best = null;
    for (const v of panos) {
      if (!v.pano.startsWith('R')) continue;
      const dist = haversine(p, v);
      if (dist <= radius && (!best || dist < best.dist)) best = { dist, v };
    }
    return best ? { ...best.v } : null;
  };
  const lookupById = async (id) => ({ ...panos.find((v) => v.pano === id) });
  const turns = [{ d: 300, keepSide: 'left' }];
  const { images } = await buildImageList(road, { lookupNear, lookupById, turns });
  const zone = images.filter((i) => i.d > 110 && i.d < 295);
  const before = images.filter((i) => i.d < 90);
  assert.ok(zone.length >= 15 && zone.every((i) => i.pano.startsWith('L')), zone.map((i) => i.pano).join(' '));
  assert.ok(before.every((i) => i.pano.startsWith('R')), 'far from the turn: newest photos kept');
});

test('lane strays: a photo a lane the wrong way in a turn zone is left out', async () => {
  const { dropLaneStrays } = await import('../js/imagery.js');
  const mk = (d, side) => ({ d, side });
  const list = [mk(0, -2), mk(10, -2.2), mk(20, 2.5), mk(30, -2), mk(40, -2.1), mk(50, 2.4), mk(60, 2.6), mk(70, -2)];
  const out = dropLaneStrays(list, [{ from: 0, to: 100, dir: -1 }]);
  assert.deepEqual(out.map((x) => x.d), [0, 10, 30, 40, 70]);
  // Wanting the right lane, the left-lane pair between right-lane ones goes.
  assert.deepEqual(dropLaneStrays(list, [{ from: 0, to: 100, dir: 1 }]).map((x) => x.d), [0, 10, 20, 50, 60, 70]);
  // Outside a zone, nothing goes.
  assert.equal(dropLaneStrays(list, []).length, list.length);
});
