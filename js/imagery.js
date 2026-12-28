// Works out which Street View image to show at each point along the route.
// Talks to Google only through the two lookup functions passed in, so the
// logic can be tested without Google.
//
// lookupNear(latLng, radius) and lookupById(panoId) both resolve to
//   { pano, lat, lng, date, links: [{ pano, heading }], times: [{ pano, date }] }  or null.
// times lists older photos Google has at the same spot.
// These lookups are Street View *metadata*, which Google doesn't charge for.

import { project, pointAt, headingAt, sampleDistances, angleDiff, offset } from './geo.js';

export const SETTINGS = {
  step: 10, // metres between route samples
  radius: 25, // search radius for each sample
  maxRight: 7, // further right than this = probably the other carriageway (UK, drive on left)
  maxLeft: 14, // further left than this = probably a side road or car park
  // Where Google drove a road both ways, there are two sets of photos, one in
  // each lane. Looking from a spot this far left of the route line finds the
  // photos taken in our lane (UK, drive on left).
  lookLeft: 3,
  wrongSide: 1.5, // further right than this = photo taken from the other side of the road
  preferWindow: 8, // drop an other-side photo if one from our side is this close along the route
  tryOlder: 12, // how many older photos to check at each spot, newest first
  roadAngle: 50, // a photo whose road runs further off the route's direction than this is on another road
  window: 60, // only match an image to the route within this distance of where we looked
  gapMin: 50, // a stretch longer than this with no image is marked as a gap
  fillFrom: 25, // try to fill holes bigger than this by following Google's links
  concurrency: 6,
};

// Checks an image against the route. Returns it with its distance along the
// route (d) and camera heading, or null if it isn't on our side of our road.
export function judge(g, img, dMin, dMax, s = SETTINGS) {
  if (!img) return null;
  const pr = project(g, img, dMin, dMax);
  if (!pr) return null;
  if (pr.side > s.maxRight || pr.side < -s.maxLeft) return null;
  if (!alongRoad(g, img, pr.d, s)) return null;
  return { ...img, d: pr.d, side: pr.side };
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

export async function buildImageList(g, { lookupNear, lookupById, onProgress }, s = SETTINGS) {
  const samples = sampleDistances(g, s.step);
  // Judged images by pano id. A route that comes back along the same road
  // (a loop, or an in-and-out spur) can use a photo again further along.
  const found = new Map(); // pano id -> [judged image, ...]
  const used = (pano, d) => (found.get(pano) || []).some((x) => Math.abs(x.d - d) < 40);
  const keep = (img) => found.set(img.pano, [...(found.get(img.pano) || []), img]);
  const all = () => [...found.values()].flat();

  // Pass 1: nearest image to every sample point.
  await pool(
    samples,
    s.concurrency,
    async (d) => {
      const spot = offset(pointAt(g, d), headingAt(g, d, 1) - 90, s.lookLeft);
      const img = await lookupNear(spot, s.radius).catch(() => null);
      const ok = judge(g, img, d - s.window, d + s.window, s);
      if (ok && !used(ok.pano, ok.d)) keep(ok);
    },
    (done, total) => onProgress?.(done, total)
  );

  let list = tidy(all(), s);

  // Pass 2: where there's a hole, follow Google's own links from the image
  // before it, choosing the link that points most along the route.
  const filled = [];
  for (let i = 0; i <= list.length; i++) {
    const prev = list[i - 1];
    const nextD = i < list.length ? list[i].d : g.total;
    if (prev && nextD - prev.d > s.fillFrom) {
      let cur = prev;
      for (let k = 0; k < 15; k++) {
        const want = headingAt(g, cur.d);
        const link = (cur.links || [])
          .filter((l) => l.pano && angleDiff(l.heading, want) < 60 && !used(l.pano, cur.d))
          .sort((a, b) => angleDiff(a.heading, want) - angleDiff(b.heading, want))[0];
        if (!link) break;
        const img = await lookupById(link.pano).catch(() => null);
        const ok = judge(g, img, cur.d - 5, cur.d + 60, s);
        if (!ok || ok.d <= cur.d + 2 || ok.d >= nextD - 3) break;
        keep(ok);
        filled.push(ok);
        cur = ok;
      }
    }
  }
  if (filled.length) list = tidy([...list, ...filled], s);

  // Pass 3: Google often has older photos at the same spot, taken driving the
  // other way. Where the newest photo is from the other side of the road, use
  // the newest older one from our side, however old (the image line warns
  // when a picture is old).
  const swap = new Map();
  await pool(
    list.filter((img) => img.side > s.wrongSide && img.times?.length),
    s.concurrency,
    async (img) => {
      const older = img.times
        .filter((t) => !used(t.pano, img.d))
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
        .slice(0, s.tryOlder);
      for (const t of older) {
        const alt = await lookupById(t.pano).catch(() => null);
        const ok = judge(g, alt, img.d - 15, img.d + 15, s);
        if (ok && ok.side <= s.wrongSide) {
          swap.set(img, ok);
          return;
        }
      }
    }
  );
  if (swap.size) list = tidy(list.map((img) => swap.get(img) || img), s);

  for (const img of list) img.heading = headingAt(g, img.d);
  return { images: list, gaps: findGaps(list, g.total, s.gapMin) };
}

// Sorts by distance along the route and drops near-duplicates. Where there
// are photos from both sides of the road, keeps the ones from our side.
function tidy(list, s = SETTINGS) {
  const ours = list.filter((img) => img.side <= s.wrongSide).map((img) => img.d);
  list = list.filter((img) => img.side <= s.wrongSide || !ours.some((d) => Math.abs(d - img.d) < s.preferWindow));
  list.sort((a, b) => a.d - b.d);
  const out = [];
  for (const img of list) {
    const last = out[out.length - 1];
    if (last && img.d - last.d < 3) {
      // Keep whichever sits closer to the route line.
      if (Math.abs(img.side) < Math.abs(last.side)) out[out.length - 1] = img;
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
