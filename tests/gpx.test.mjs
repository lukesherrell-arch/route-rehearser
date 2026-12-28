import test from 'node:test';
import assert from 'node:assert/strict';
import * as X from '../js/gpx.js';
import { buildGeom } from '../js/geo.js';

// An L-shaped track: 1 km east, then 1 km north, a point every 10 m.
function lTrack() {
  const pts = [];
  const o = { lat: 51.58, lng: -2.98 };
  const kx = 111320 * Math.cos((o.lat * Math.PI) / 180);
  for (let m = 0; m <= 1000; m += 10) pts.push({ lat: o.lat, lng: o.lng + m / kx });
  for (let m = 10; m <= 1000; m += 10) pts.push({ lat: o.lat + m / 110574, lng: o.lng + 1000 / kx });
  return pts;
}

test('reads GPX tracks, with names and either attribute order', () => {
  const gpx = `<?xml version="1.0"?><gpx version="1.1"><metadata><name>Pack</name></metadata>
    <trk><name>Route 3 &amp; more</name><trkseg>
      <trkpt lat="51.58" lon="-2.98"><ele>5</ele></trkpt>
      <trkpt lon="-2.97" lat="51.581"/>
    </trkseg><trkseg><trkpt lat='51.582' lon='-2.96'></trkpt></trkseg></trk>
    <trk><name>Second</name><trkseg><trkpt lat="51.1" lon="-3"/><trkpt lat="51.2" lon="-3"/></trkseg></trk></gpx>`;
  const r = X.parseRouteFile(gpx);
  assert.equal(r.length, 2);
  assert.equal(r[0].name, 'Route 3 & more');
  assert.deepEqual(r[0].points, [{ lat: 51.58, lng: -2.98 }, { lat: 51.581, lng: -2.97 }, { lat: 51.582, lng: -2.96 }]);
  assert.equal(r[1].name, 'Second');
});

test('falls back to GPX route points, then waypoints', () => {
  const rte = `<gpx><rte><name>R</name><rtept lat="51" lon="-3"><name>a</name></rtept><rtept lat="51.1" lon="-3"/></rte></gpx>`;
  assert.equal(X.parseRouteFile(rte)[0].name, 'R');
  assert.equal(X.parseRouteFile(rte)[0].points.length, 2);
  const wpt = `<gpx><wpt lat="51" lon="-3"/><wpt lat="51.1" lon="-3"/><wpt lat="51.2" lon="-3"/></gpx>`;
  assert.equal(X.parseRouteFile(wpt)[0].points.length, 3);
});

test('reads KML lines (lng,lat order)', () => {
  const kml = `<kml><Document><Placemark><name><![CDATA[Test loop]]></name><LineString><coordinates>
    -2.98,51.58,0 -2.97,51.581,0
    -2.96,51.582</coordinates></LineString></Placemark></Document></kml>`;
  const r = X.parseRouteFile(kml);
  assert.equal(r[0].name, 'Test loop');
  assert.deepEqual(r[0].points[1], { lat: 51.581, lng: -2.97 });
  assert.equal(X.parseRouteFile('<html>nope</html>').length, 0);
});

test('first via points sit mid-stretch, in order, with the heading of travel', () => {
  const g = buildGeom(lTrack());
  const vias = X.firstVias(g);
  assert.ok(vias.length >= 2 && vias.length <= 18);
  for (let i = 1; i < vias.length; i++) assert.ok(vias[i].d > vias[i - 1].d);
  // Away from the corner at 1000 m.
  for (const v of vias) assert.ok(Math.abs(v.d - 1000) > 100, `via at ${v.d}`);
  const east = vias.find((v) => v.d < 1000);
  const north = vias.find((v) => v.d > 1000);
  assert.ok(Math.abs(east.heading - 90) < 3);
  assert.ok(north.heading < 3 || north.heading > 357);
});

test('a long wiggly track still gets no more than 18 first vias', () => {
  const pts = [];
  for (let i = 0; i < 3000; i++) pts.push({ lat: 51.5 + i * 0.00009, lng: -3 + (Math.floor(i / 50) % 2 ? 0.003 : 0) + (i % 50) * 0.00002 });
  const vias = X.firstVias(buildGeom(pts));
  assert.ok(vias.length <= 18 && vias.length > 5);
});

test('compare finds where Google left the track, and fixes go there', () => {
  const track = buildGeom(lTrack());
  // Google cut the corner: straight diagonal line.
  const cut = buildGeom([lTrack()[0], lTrack()[lTrack().length - 1]]);
  const res = X.compare(track, cut);
  assert.ok(res.offM > 500);
  assert.ok(res.worst.length >= 1);
  const near = res.worst[0].d;
  assert.ok(Math.abs(near - 1000) < 200, `worst at ${near}`);
  const vias = X.addFixes(track, [], res.worst);
  assert.ok(vias.some((v) => Math.abs(v.d - 1000) < 200));
  // Same line: nothing off.
  assert.equal(X.compare(track, track).offM, 0);
  assert.equal(X.matchShare(track, 0), 1);
});

test('addFixes keeps to the limit and skips spots next to an existing via', () => {
  const g = buildGeom(lTrack());
  const vias = [{ d: 500, lat: 0, lng: 0 }];
  const out = X.addFixes(g, vias, [{ d: 520, len: 100 }, { d: 1500, len: 80 }], 25);
  assert.equal(out.length, 2);
  assert.equal(X.addFixes(g, vias, [{ d: 1500, len: 80 }], 1).length, 1);
});

test('prepare tidies jitter and keeps a small copy of the track', () => {
  const pts = lTrack();
  const jittery = pts.flatMap((p) => [p, { lat: p.lat + 0.000001, lng: p.lng }]);
  const p = X.prepare(jittery);
  assert.ok(p.track.length < 20); // an L needs only a few points
  assert.deepEqual(p.start, pts[0]);
  assert.equal(X.prepare([pts[0], pts[1]]), null); // too short
});
