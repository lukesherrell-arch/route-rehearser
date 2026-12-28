// Route files (GPX or KML) from route packs and GPS apps.
// Reads the track, then picks via points so Google's route follows it.
// No Google code here, so it can be tested on its own.

import { buildGeom, project, pointAt, headingAt } from './geo.js';

// Google allows up to 25 via points on one route.
export const MAX_VIAS = 25;
// Via points the first try starts with; the rest are kept for fixing
// the places where Google's route and the track differ.
const FIRST_VIAS = 18;
// Further apart than this (metres) counts as a different road.
export const OFF_ROAD = 40;

const num = (s) => (s == null || s === '' ? NaN : Number(s));
const attr = (tag, name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1];
const ok = (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

function decode(t) {
  return t
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&amp;/g, '&')
    .trim();
}

// The first <name> in a block that isn't inside one of its points.
function nameOf(block, pointTag) {
  const head = pointTag ? block.split(new RegExp(`<${pointTag}\\b`, 'i'))[0] : block;
  const m = head.match(/<name>([\s\S]*?)<\/name>/i);
  return m ? decode(m[1]) : '';
}

function gpxPoints(block, tag) {
  const out = [];
  for (const m of block.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'gi'))) {
    const p = { lat: num(attr(m[0], 'lat')), lng: num(attr(m[0], 'lon')) };
    if (ok(p)) out.push(p);
  }
  return out;
}

function blocks(text, tag) {
  return [...text.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gi'))].map((m) => m[1]);
}

// KML coordinates are "lng,lat[,alt]" separated by spaces or new lines.
function kmlCoords(block) {
  const out = [];
  for (const m of block.matchAll(/<coordinates>([\s\S]*?)<\/coordinates>/gi)) {
    for (const c of m[1].trim().split(/\s+/)) {
      const [lng, lat] = c.split(',').map(num);
      if (ok({ lat, lng })) out.push({ lat, lng });
    }
  }
  // Google's "gx:Track": <gx:coord>lng lat alt</gx:coord>
  for (const m of block.matchAll(/<gx:coord>([\s\S]*?)<\/gx:coord>/gi)) {
    const [lng, lat] = m[1].trim().split(/\s+/).map(num);
    if (ok({ lat, lng })) out.push({ lat, lng });
  }
  return out;
}

// Reads a GPX or KML file's text. Returns [{ name, points: [{lat, lng}] }],
// one per track or route in the file (with at least 2 points each).
export function parseRouteFile(text) {
  text = String(text || '');
  const found = [];
  if (/<gpx\b/i.test(text)) {
    for (const b of blocks(text, 'trk')) found.push({ name: nameOf(b, 'trkpt'), points: gpxPoints(b, 'trkpt') });
    if (!found.some((r) => r.points.length > 1))
      for (const b of blocks(text, 'rte')) found.push({ name: nameOf(b, 'rtept'), points: gpxPoints(b, 'rtept') });
    if (!found.some((r) => r.points.length > 1)) {
      const head = text.split(/<wpt\b/i)[0];
      found.push({ name: nameOf(head.replace(/^[\s\S]*?<gpx\b/i, ''), null), points: gpxPoints(text, 'wpt') });
    }
  } else if (/<kml\b/i.test(text)) {
    const marks = blocks(text, 'Placemark');
    for (const b of marks) if (/<(LineString|gx:Track)\b/i.test(b)) found.push({ name: nameOf(b, null), points: kmlCoords(b) });
    if (!found.some((r) => r.points.length > 1)) {
      // Only separate pins: join them up in order.
      const pts = marks.flatMap((b) => kmlCoords(b).slice(0, 1));
      found.push({ name: nameOf(text.replace(/<Placemark\b[\s\S]*$/i, ''), null), points: pts });
    }
  }
  return found.filter((r) => r.points.length > 1);
}

// Drops points less than minM apart (GPS jitter while waiting at lights).
export function tidy(points, minM = 5) {
  const out = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || metres(last, p) >= minM) out.push({ lat: p.lat, lng: p.lng });
  }
  return out;
}

function metres(a, b) {
  const y = (b.lat - a.lat) * 110574;
  const x = (b.lng - a.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(x, y);
}

// Douglas–Peucker on the track's flat grid. Returns indexes of kept points.
export function simplify(g, tol) {
  const pts = g.pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    const A = pts[a];
    const B = pts[b];
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const P = pts[i];
      let t = len2 ? ((P.x - A.x) * dx + (P.y - A.y) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(P.x - (A.x + dx * t), P.y - (A.y + dy * t));
      if (d > worst) (worst = d), (at = i);
    }
    if (worst > tol) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return [...keep.keys()].filter((i) => keep[i]);
}

// A track point at distance d along, with the way it's heading, so Google
// passes it in the right direction (matters on dual carriageways).
function viaAt(g, d) {
  const p = pointAt(g, d);
  return { lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6), heading: Math.round(headingAt(g, d, 15)), d };
}

// First guess at via points: the track is simplified into straight-ish
// stretches, and a via goes in the middle of each longer one. The middle of
// a stretch is well away from junctions and roundabouts, where a via point
// could land on the wrong road.
export function firstVias(g, max = FIRST_VIAS) {
  const minStretch = 80;
  const edge = 60; // not right next to the start or finish
  let ds = [];
  // Loosen the fit until there are few enough stretches, but not so far
  // that whole side roads disappear.
  for (let tol = 12; tol <= 50; tol *= 1.25) {
    const idx = simplify(g, tol);
    ds = [];
    for (let k = 1; k < idx.length; k++) {
      const a = g.pts[idx[k - 1]].d;
      const b = g.pts[idx[k]].d;
      const mid = (a + b) / 2;
      if (b - a >= minStretch && mid > edge && mid < g.total - edge) ds.push(mid);
    }
    if (ds.length <= max) break;
  }
  // Still too many: keep an even spread of them.
  if (ds.length > max) ds = Array.from({ length: max }, (_, i) => ds[Math.round((i * (ds.length - 1)) / (max - 1))]);
  return ds.map((d) => viaAt(g, d));
}

// Where do the track and Google's route part company?
// Returns { offM, worst: [{ d, len }] }: how many metres of the track are
// more than OFF_ROAD from Google's line (and the other way round), and the
// spots along the track that most need a via point.
export function compare(track, route, step = 20) {
  const runs = [];
  let offM = 0;
  const scan = (a, b, mapBack) => {
    let run = null;
    for (let d = 0; d <= a.total; d += step) {
      const hit = project(b, pointAt(a, d));
      const off = hit ? hit.dist : Infinity;
      if (off > OFF_ROAD) {
        offM += step;
        if (!run) run = { len: 0, max: -1, at: d };
        run.len += step;
        if (off > run.max) (run.max = off), (run.at = d);
      } else if (run) runs.push(mapBack(run)), (run = null);
    }
    if (run) runs.push(mapBack(run));
  };
  // Bits of the track Google didn't use.
  scan(track, route, (r) => ({ d: r.at, len: r.len }));
  // Bits of Google's route that aren't on the track (detours, U-turns):
  // pin the track at the nearest place to the detour.
  scan(route, track, (r) => ({ d: project(track, pointAt(route, r.at)).d, len: r.len }));
  return { offM, worst: runs.filter((r) => r.len > step).sort((a, b) => b.len - a.len) };
}

// Adds via points where they're most needed, keeping them in track order.
export function addFixes(g, vias, worst, max = MAX_VIAS) {
  const out = [...vias];
  for (const w of worst) {
    if (out.length >= max) break;
    if (out.some((v) => Math.abs(v.d - w.d) < 50)) continue;
    if (w.d < 30 || w.d > g.total - 30) continue;
    out.push(viaAt(g, w.d));
  }
  return out.sort((a, b) => a.d - b.d);
}

// The track kept with the route, to draw under it on the map.
export function keepTrack(g, maxPts = 600) {
  let tol = 3;
  let idx = simplify(g, tol);
  while (idx.length > maxPts) idx = simplify(g, (tol *= 1.5));
  return idx.map((i) => ({ lat: +g.pts[i].lat.toFixed(6), lng: +g.pts[i].lng.toFixed(6) }));
}

// Everything app.js needs to start matching one track.
export function prepare(points) {
  const clean = tidy(points);
  if (clean.length < 2) return null;
  const g = buildGeom(clean);
  if (g.total < 200) return null;
  return { g, start: clean[0], end: clean[clean.length - 1], vias: firstVias(g), track: keepTrack(g) };
}

// Share of the track that Google's route follows (0..1).
export const matchShare = (g, offM) => Math.max(0, 1 - offM / (2 * g.total));
