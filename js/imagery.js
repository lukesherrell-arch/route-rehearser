// Works out which Street View image to show at each point along the route.
// Talks to Google only through the two lookup functions passed in, so the
// logic can be tested without Google.
//
// lookupNear(latLng, radius) and lookupById(panoId) both resolve to
//   { pano, lat, lng, date, car, links: [{ pano, heading }], times: [{ pano, date }] }  or null.
// car is the way the Google car was facing when it took the photo.
// times lists older photos Google has at the same spot.
// These lookups are Street View *metadata*, which Google doesn't charge for.

import { project, pointAt, headingAt, sampleDistances, angleDiff, offset } from './geo.js';

// Bump when the way photos are chosen changes, so saved choices are redone.
export const VERSION = 7;

// What's kept of each chosen photo when it's saved on the device.
export function slim(img) {
  const r = (x, n) => Math.round(x * n) / n;
  return { pano: img.pano, lat: r(img.lat, 1e6), lng: r(img.lng, 1e6), d: r(img.d, 10), side: r(img.side, 10), date: img.date, way: img.way, heading: Math.round(img.heading) };
}

export const SETTINGS = {
  step: 10, // metres between route samples
  radius: 25, // search radius for each sample
  maxRight: 7, // further right than this = probably the other carriageway (UK, drive on left)
  maxLeft: 14, // further left than this = probably a side road or car park
  // Where Google drove a road both ways, there are two sets of photos, one in
  // each lane. Looking from a spot this far left of the route line finds the
  // photos taken in our lane (UK, drive on left).
  lookLeft: 3,
  wrongSide: 1.5, // without the car's heading: further right than this = taken from the other side
  carAngle: 60, // the car's heading within this of ours = driving our way (opposite = the other way)
  oddGap: 50, // drop an odd photo only if the step it leaves is no longer than this
  // Lanes: before a turn, and round roundabouts, look for a photo taken in
  // the lane the Highway Code advice puts you in.
  laneLead: 200, // start looking this far before the turn
  laneStep: 3.3, // a lane is about this wide
  laneMin: 1.8, // a photo this much further over counts as another lane
  laneReach: 8, // never move more than this far sideways (two lanes)
  laneGap: 35, // leave out an other-lane photo among right-lane ones if the step stays this short
  preferWindow: 8, // drop an other-side photo if one from our side is this close along the route
  tryOlder: 12, // how many older photos to check at each spot, newest first
  roadAngle: 50, // a photo whose road runs further off the route's direction than this is on another road
  window: 60, // only match an image to the route within this distance of where we looked
  gapMin: 50, // a stretch longer than this with no image is marked as a gap
  fillFrom: 25, // try to fill holes bigger than this by following Google's links
  concurrency: 10,
};

// Checks an image against the route. Returns it with its distance along the
// route (d), how far to the side it is (side, + = right) and which way the
// Google car was driving (way), or null if it isn't on our road.
export function judge(g, img, dMin, dMax, s = SETTINGS) {
  if (!img) return null;
  const pr = project(g, img, dMin, dMax);
  if (!pr) return null;
  if (pr.side > s.maxRight || pr.side < -s.maxLeft) return null;
  if (!alongRoad(g, img, pr.d, s)) return null;
  return { ...img, d: pr.d, side: pr.side, way: wayOf(g, img, pr.d, s) };
}

// Which way the Google car was facing when it took the photo, compared with
// our direction of travel: 1 = our way (so it shows our side of the road),
// -1 = the other way, 0 = can't tell (mid-turn). Checked a little before and
// after, to allow for bends. Without the car's heading, falls back to how far
// right of the route line the photo is.
export function wayOf(g, img, d, s = SETTINGS) {
  if (!Number.isFinite(img.car)) return (project(g, img, d - 1, d + 1)?.side ?? 0) > s.wrongSide ? -1 : 1;
  const diffs = [d - 10, d, d + 10].map((x) => angleDiff(img.car, headingAt(g, Math.max(0, x))));
  if (Math.min(...diffs) <= s.carAngle) return 1;
  if (Math.min(...diffs) >= 180 - s.carAngle) return -1;
  return 0;
}

// Google links each photo to the next ones along its own road. If none of
// those links runs the way our route does (either direction, a little before
// or after, to allow for bends and turns), the photo is on a side street or
// a road alongside, even if it is close to our line.
function alongRoad(g, img, d, s) {
  const links = (img.links || []).filter((l) => Number.isFinite(l.heading));
  if (!links.length) return true; // nothing to go on
  return [d - 10, d, d + 10].some((x) => {
    const want = headingAt(g, Math.max(0, x));
    return links.some((l) => Math.min(angleDiff(l.heading, want), angleDiff(l.heading, want + 180)) <= s.roadAngle);
  });
}

async function pool(items, n, fn, onEach) {
  let next = 0;
  let done = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
      done++;
      onEach?.(done, items.length);
    }
  });
  await Promise.all(workers);
}

// turns: the route's manoeuvres ({ d, keepSide, round }), from checkpoints.js.
export async function buildImageList(g, { lookupNear, lookupById, onProgress, turns = [] }, s = SETTINGS) {
  const samples = sampleDistances(g, s.step);
  // The same photo is often asked for more than once; ask Google only once.
  const cache = new Map();
  const byId = (id) => {
    if (!cache.has(id)) cache.set(id, lookupById(id).catch(() => null));
    return cache.get(id);
  };
  // Judged images by pano id. A route that comes back along the same road
  // (a loop, or an in-and-out spur) can use a photo again further along.
  const found = new Map(); // pano id -> [judged image, ...]
  const used = (pano, d) => (found.get(pano) || []).some((x) => Math.abs(x.d - d) < 40);
  const keep = (img) => found.set(img.pano, [...(found.get(img.pano) || []), img]);

  // Pass 1: nearest image to every sample point, looking from where a driver
  // sits (just left of the route line).
  await pool(
    samples,
    s.concurrency,
    async (d) => {
      const spot = offset(pointAt(g, d), headingAt(g, d, 1) - 90, s.lookLeft);
      const img = await lookupNear(spot, s.radius).catch(() => null);
      const ok = judge(g, img, d - s.window, d + s.window, s);
      if (ok && !used(ok.pano, ok.d)) keep(ok);
    },
    (done, total) => onProgress?.(0.7 * done, total)
  );
  let list = tidy([...found.values()].flat(), s);

  // Pass 2: where there's a hole, follow Google's own links from the image
  // before it (the same drive by the Google car), along the route.
  const fillHoles = async () => {
    const filled = [];
    for (let i = 0; i <= list.length; i++) {
      const prev = list[i - 1];
      const nextD = i < list.length ? list[i].d : g.total;
      if (!prev || nextD - prev.d <= s.fillFrom) continue;
      let cur = prev;
      for (let k = 0; k < 15; k++) {
        const want = headingAt(g, cur.d);
        const link = (cur.links || [])
          .filter((l) => l.pano && angleDiff(l.heading, want) < 60 && !used(l.pano, cur.d))
          .sort((a, b) => angleDiff(a.heading, want) - angleDiff(b.heading, want))[0];
        if (!link) break;
        const ok = judge(g, await byId(link.pano), cur.d - 5, cur.d + 60, s);
        if (!ok || ok.d <= cur.d + 2 || ok.d >= nextD - 3) break;
        keep(ok);
        filled.push(ok);
        cur = ok;
      }
    }
    if (filled.length) list = tidy([...list, ...filled], s);
  };
  await fillHoles();

  // Pass 3: where the newest photo was taken by a car driving the other way
  // (so it shows the other side of the road), use an older photo from the
  // same spot taken driving our way. Newest first, but keep to the same
  // year as the photo before where possible, so stepping doesn't keep
  // flicking between years. However old (the image line warns when it is).
  const stretches = [];
  list.forEach((img, i) => {
    if (img.way !== -1 || !img.times?.length) return;
    const last = stretches[stretches.length - 1];
    if (last && last.end === i - 1) (last.items.push(img), (last.end = i));
    else stretches.push({ items: [img], end: i });
  });
  const swap = new Map();
  const ticks = stretches.length || 1;
  await pool(stretches, s.concurrency, async ({ items }) => {
    let prevDate = null;
    for (const img of items) {
      const older = img.times
        .filter((t) => !used(t.pano, img.d))
        .sort((a, b) => (b.date === prevDate) - (a.date === prevDate) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
        .slice(0, s.tryOlder);
      for (const t of older) {
        const ok = judge(g, await byId(t.pano), img.d - 15, img.d + 15, s);
        if (ok && ok.way === 1) {
          swap.set(img, ok);
          prevDate = ok.date;
          break;
        }
      }
    }
  }, (done) => onProgress?.(0.7 + (0.15 * done) / ticks, 1));
  if (swap.size) list = tidy(list.map((img) => swap.get(img) || img), s);

  // Pass 4: drop single odd photos (years apart from the ones either side,
  // or well off to one side of them), then fill any hole that leaves.
  const before = list.length;
  list = dropOddOnes(list, s);
  if (list.length < before) await fillHoles();

  // Pass 5: lanes. Google keeps photos from every drive past a spot, often in
  // different lanes. Before each turn (and round roundabouts), working back
  // from the turn, use a photo taken driving our way at least a lane further
  // towards the side the advice says, if there is one. Newest first, the same
  // drive as the photo after it where possible. Stops where the extra lane
  // runs out. Stray photos from the other lane in between are left out, so
  // stepping doesn't hop between lanes.
  const zones = laneZones(turns, s);
  const laneSwap = new Map();
  await pool(
    zones,
    s.concurrency,
    async (z) => {
      const items = list.filter((img) => img.d >= z.from && img.d <= z.to && img.way !== -1).reverse();
      let dates = []; // drives that were in the wanted lane at the photo after this one
      let misses = 0;
      for (const img of items) {
        const pick = async (times) => {
          let best = null;
          for (const t of times) {
            const ok = judge(g, await byId(t.pano), img.d - 10, img.d + 10, s);
            if (!ok || ok.way !== 1) continue;
            const over = (ok.side - img.side) * z.dir;
            if (over < s.laneMin || over > s.laneReach) continue;
            const lanes = Math.round(over / s.laneStep);
            const rank = [lanes, dates.indexOf(ok.date) === -1 ? -99 : -dates.indexOf(ok.date), ok.date];
            if (!best || cmp(rank, best.rank) > 0) best = { ok, rank, lanes };
          }
          return best;
        };
        const times = (img.times || []).filter((t) => !used(t.pano, img.d));
        let best = dates.length ? await pick(times.filter((t) => dates.includes(t.date))) : null;
        if (!best) best = await pick(times.sort((x, y) => (x.date < y.date ? 1 : -1)).slice(0, s.tryOlder));
        if (best) {
          laneSwap.set(img, best.ok);
          misses = 0;
          dates = [best.ok.date, ...dates.filter((d) => d !== best.ok.date)].slice(0, 3);
        } else {
          if (++misses >= 3) break; // no other lane here (or it has ended)
        }
      }
    },
    (done, total) => onProgress?.(0.85 + (0.15 * done) / total, 1)
  );
  if (laneSwap.size) list = tidy(list.map((img) => laneSwap.get(img) || img), s);
  list = dropLaneStrays(list, zones, s);
  onProgress?.(1, 1);

  for (const img of list) img.heading = headingAt(g, img.d);
  return { images: list, gaps: findGaps(list, g.total, s.gapMin) };
}

// Stretches of the route where one side is wanted: dir -1 = left, +1 = right.
// Approach: up to laneLead before the turn (not back past the turn before).
// Roundabout going right: inner lane for the first 60%, then out to exit.
export function laneZones(turns = [], s = SETTINGS) {
  const zones = [];
  let prevEnd = 0;
  for (const m of turns) {
    const len = m.round || 0;
    if (m.keepSide) {
      const dir = m.keepSide === 'left' ? -1 : 1;
      const from = Math.max(prevEnd + 20, m.d - s.laneLead);
      if (from < m.d) zones.push({ from, to: m.d, dir });
      if (len && dir === 1) {
        zones.push({ from: m.d, to: m.d + 0.6 * len, dir: 1 });
        zones.push({ from: m.d + 0.6 * len, to: m.d + len, dir: -1 });
      } else if (len) zones.push({ from: m.d, to: m.d + len, dir: -1 });
    }
    prevEnd = Math.max(prevEnd, m.d + len);
  }
  return zones;
}

// In a lane zone, one or two photos a lane the wrong way from the photos
// either side (e.g. the inner lane of a roundabout when taking the first
// exit) are left out, if the step that leaves is short enough.
export function dropLaneStrays(list, zones, s = SETTINGS) {
  const zoneAt = (d) => zones.find((z) => d >= z.from && d <= z.to);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const a = out[out.length - 1];
    const z = zoneAt(list[i].d);
    let skip = 0;
    if (a && z) {
      for (const n of [1, 2]) {
        const c = list[i + n];
        const run = list.slice(i, i + n);
        if (!c || c.d - a.d > s.laneGap * (n === 1 ? 1 : 1.4)) continue;
        if (run.every((b) => (b.side - a.side) * z.dir <= -s.laneMin && (b.side - c.side) * z.dir <= -s.laneMin)) {
          skip = n;
          break;
        }
      }
    }
    if (skip) i += skip - 1;
    else out.push(list[i]);
  }
  return out;
}

// Compares [number, number, 'YYYY-MM'] rankings: bigger is better.
function cmp(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  return 0;
}

const year = (img) => (img.date ? Number(img.date.slice(0, 4)) + (Number(img.date.slice(5, 7)) || 6) / 12 : null);

// A photo between two that agree with each other but not with it: from a
// different year, or several metres off to the side. Stepping through it
// looks like a jump, so leave it out if the step it leaves isn't too long.
export function dropOddOnes(list, s = SETTINGS) {
  let out = list;
  for (let round = 0; round < 3; round++) {
    const keep = [];
    let dropped = false;
    for (let i = 0; i < out.length; i++) {
      const a = keep[keep.length - 1];
      const b = out[i];
      const c = out[i + 1];
      if (a && c && c.d - a.d <= s.oddGap) {
        const [ya, yb, yc] = [year(a), year(b), year(c)];
        const ab = Math.abs(yb - ya);
        const cb = Math.abs(yb - yc);
        const oddYear = ya && yb && yc && ab > 2 && cb > 2 && Math.abs(ya - yc) < Math.min(ab, cb) / 2;
        const oddSide = Math.abs(a.side - c.side) < 3 && Math.abs(b.side - (a.side + c.side) / 2) > 5;
        const oddWay = b.way < 1 && a.way === 1 && c.way === 1 && (b.way === -1 || b.date !== a.date || b.date !== c.date);
        if (oddYear || oddSide || oddWay) {
          dropped = true;
          continue;
        }
      }
      keep.push(b);
    }
    out = keep;
    if (!dropped) break;
  }
  return out;
}

// Sorts by distance along the route and drops near-duplicates. Where there
// are photos taken driving our way and the other way, keeps ours.
function tidy(list, s = SETTINGS) {
  const ours = list.filter((img) => img.way !== -1).map((img) => img.d);
  list = list.filter((img) => img.way !== -1 || !ours.some((d) => Math.abs(d - img.d) < s.preferWindow));
  list.sort((a, b) => a.d - b.d);
  const out = [];
  for (const img of list) {
    const last = out[out.length - 1];
    if (last && img.d - last.d < 3) {
      // Keep the one driving our way, else whichever sits closer to the route line.
      const better = img.way !== last.way ? img.way > last.way : Math.abs(img.side) < Math.abs(last.side);
      if (better) out[out.length - 1] = img;
      continue;
    }
    out.push(img);
  }
  return out;
}

export function findGaps(list, total, gapMin) {
  const gaps = [];
  let prevD = 0;
  for (const img of list) {
    if (img.d - prevD > gapMin) gaps.push({ from: prevD, to: img.d });
    prevD = img.d;
  }
  if (total - prevD > gapMin) gaps.push({ from: prevD, to: total });
  return gaps;
}

// How far to the side of Google's route line the camera car actually drove,
// at any distance along the route: + is right, - is left. The route line
// follows the middle of a two-way road, but the car was in a real lane, so
// this is used to draw the route ribbon in the lane rather than on the
// centre line. Smoothed, so one odd photo doesn't make the ribbon wiggle.
export function laneTrack(images) {
  const smooth = images.map((_, i) => {
    const near = images.slice(Math.max(0, i - 2), i + 3).map((x) => x.side).sort((a, b) => a - b);
    return near[near.length >> 1]; // middle value of the 5 nearest photos
  });
  return (d) => {
    if (!images.length) return 0;
    let lo = 0;
    let hi = images.length - 1;
    if (d <= images[0].d) return smooth[0];
    if (d >= images[hi].d) return smooth[hi];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (images[mid].d <= d) lo = mid;
      else hi = mid;
    }
    const t = (d - images[lo].d) / (images[hi].d - images[lo].d || 1);
    return smooth[lo] + (smooth[hi] - smooth[lo]) * t;
  };
}
