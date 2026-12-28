// Manoeuvres, the sat-nav banner and checkpoints with UK driving tips.
// Pure logic: no Google or page code, so it can be tested on its own.

import { project, headingAt } from './geo.js';

export const PIN_TYPES = {
  roundabout: { label: 'Roundabout', icon: '⟳' },
  left: { label: 'Turn left', icon: '↰' },
  right: { label: 'Turn right', icon: '↱' },
  keep: { label: 'Lane choice', icon: '⇵' },
  merge: { label: 'Slip road / merge', icon: '⤴' },
  arrive: { label: 'Destination', icon: '⚑' },
  box: { label: 'Box junction', icon: '▦' },
  lane: { label: 'Lane change', icon: '⇄' },
  hazard: { label: 'Hazard', icon: '⚠' },
  tricky: { label: 'Tricky junction', icon: '✱' },
  other: { label: 'Note', icon: '•' },
};

// Types Luke can choose for his own pins.
export const OWN_TYPES = ['box', 'lane', 'hazard', 'tricky', 'roundabout', 'other'];

const TIPS = {
  roundabout: 'Lane arrows and signs on the road take priority over this. Get in lane early and give way to traffic from your right.',
  left: 'Mirror, signal left, keep left and slow down. Check for cyclists on your left.',
  right: 'Mirror, signal right, position just left of the centre line. Wait for a safe gap; watch for people crossing.',
  keep: 'Read the lane signs early and move over in good time: mirror, signal, manoeuvre.',
  merge: 'Use the slip road to match speed. Mirrors and a shoulder check, then merge into a safe gap.',
  arrive: 'Look for a safe, legal place to stop. Mirrors, signal, then pull in.',
  box: "Don't enter the yellow box unless your exit is clear (you can wait in it to turn right if only oncoming traffic stops you).",
  lane: 'Check mirrors and blind spot before changing lane, and signal in good time.',
  hazard: 'Slow down early and be ready to stop.',
  tricky: 'Take it slowly: mirrors, signal, position, speed, look.',
  other: '',
};

// Banner arrow: slight turns and forks point the way they bend.
export function iconFor(m) {
  if (m.type === 'keep') return /\bleft\b/i.test(m.text) ? '↖' : /\bright\b/i.test(m.text) ? '↗' : '⇵';
  return PIN_TYPES[m.type]?.icon || '↑';
}

export function tipFor(type) {
  return TIPS[type] || '';
}

// Turns Google's manoeuvre name into one of our types.
export function typeOf(maneuver = '', text = '') {
  const m = maneuver.toUpperCase();
  if (m.startsWith('ROUNDABOUT') || /roundabout/i.test(text)) return 'roundabout';
  if (m.startsWith('RAMP') || m === 'MERGE' || /slip road|merge/i.test(text)) return 'merge';
  if (m.startsWith('FORK') || m.includes('SLIGHT') || /keep (left|right)/i.test(text)) return 'keep';
  if (m.includes('LEFT')) return 'left';
  if (m.includes('RIGHT')) return 'right';
  return null; // straight on, road name changes, depart: not worth a checkpoint
}

const clean = (t) => String(t || '').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').trim();

// Signed turn from heading a to heading b: negative = left, positive = right.
function turn(a, b) {
  return ((b - a + 540) % 360) - 180;
}

// Lane advice, from the Highway Code's roundabout rules (rule 186):
// - first exit / turning left: left lane, signal left as you approach;
// - going ahead: usually left lane, no signal on approach, signal left
//   after passing the exit before yours;
// - turning right: right lane, signal right, then left after passing the
//   exit before yours.
// Which of these applies is worked out from the exit number Google gives
// and how much the road turns between entering and leaving.
export function exitNumber(text = '') {
  const m = /\b(\d+)(st|nd|rd|th) exit/i.exec(text);
  return m ? +m[1] : null;
}

// How far the road has turned between approaching a roundabout (at d) and
// leaving it: about 0 = straight on, + = right, - = left. Roundabouts vary
// from 15 m to 150 m across, so this follows the route until the road
// straightens out again (the exit road), up to `limit` metres on.
export function roundaboutTurn(g, d, limit = 150) {
  const inbound = headingAt(g, Math.max(0, d - 25), 20);
  const max = Math.max(40, Math.min(limit, g.total - d - 1));
  let L = 40;
  for (; L + 30 <= max; L += 10) {
    if (Math.abs(turn(headingAt(g, d + L, 15), headingAt(g, d + L + 30, 15))) < 8) break;
  }
  return turn(inbound, headingAt(g, d + Math.min(L, max), 15));
}

// How far along the route the roundabout itself goes, from entering it to
// the exit road (where the road stops bending).
export function roundaboutLength(g, d, limit = 150) {
  const max = Math.max(40, Math.min(limit, g.total - d - 1));
  let L = 40;
  for (; L + 30 <= max; L += 10) {
    if (Math.abs(turn(headingAt(g, d + L, 15), headingAt(g, d + L + 30, 15))) < 8) break;
  }
  return Math.min(L, max);
}

// 'left', 'right' or null: the lane the Highway Code advice puts you in.
export function keepSide(type, text, exitTurn, exit) {
  if (type === 'roundabout') {
    if (exit === 1 || exitTurn < -45) return 'left';
    return exitTurn > 45 ? 'right' : 'left';
  }
  if (type === 'left') return 'left';
  if (type === 'right') return 'right';
  if (type === 'keep' || type === 'merge') return /\bleft\b/i.test(text) ? 'left' : /\bright\b/i.test(text) ? 'right' : null;
  return null;
}

function laneHint(type, exitTurn, exit) {
  if (type === 'roundabout') {
    if (exit === 1 || (exit == null && exitTurn < -45)) return 'Usually left lane · signal left as you approach';
    const after = exit ? `after passing exit ${exit - 1}` : 'after passing the exit before yours';
    if (exitTurn > 45) return `Usually right lane · signal right, then left ${after}`;
    return `Usually left lane · no signal on approach, signal left ${after}`;
  }
  if (type === 'left') return 'Keep left';
  if (type === 'right') return 'Just left of the centre line';
  if (type === 'keep') return 'Follow the lane signs';
  return '';
}

// Places each Google step on the route and works out its type and lane hint.
// Returns the manoeuvres in route order: [{ d, type, text, lane }].
export function manoeuvres(g, steps = []) {
  const out = [];
  let from = 0;
  const at = steps.map((s) => {
    if (!s.at) return null;
    const pr = project(g, s.at, Math.max(0, from - 5));
    if (pr) from = pr.d;
    return pr ? pr.d : null;
  });
  steps.forEach((s, i) => {
    if (i === 0 || at[i] == null) return; // first step is "head north" etc.
    // Google puts extra detail on later lines ("Continue to follow B4596").
    const [text, ...more] = clean(s.text).split(/\s*\n\s*/);
    const type = typeOf(s.maneuver, text);
    const d = at[i];
    // Only look as far as the next instruction, in case that's another turn.
    const exitTurn = type === 'roundabout' ? roundaboutTurn(g, d, (at[i + 1] ?? g.total) - d) : 0;
    const exit = exitNumber(text);
    const move = { d, type: type || 'straight', text, more: more.join(' · '), lane: type ? laneHint(type, exitTurn, exit) : '' };
    // Which side of the road to be on for this turn (used to pick Street View
    // photos in the right lane), and for roundabouts how far round it goes.
    move.keepSide = keepSide(type, text, exitTurn, exit);
    if (type === 'roundabout') move.round = roundaboutLength(g, d, (at[i + 1] ?? g.total) - d);
    out.push(move);
  });
  out.push({ d: g.total, type: 'arrive', text: 'Arrive at your destination', lane: '' });
  return out;
}

// What the sat-nav banner shows at distance d along the route.
export function bannerAt(list, d) {
  const next = list.find((m) => m.d > d - 8);
  if (!next) return null;
  return { ...next, inMetres: Math.max(0, next.d - d) };
}

let seq = 0;
export const newId = () => `c${Date.now().toString(36)}${(seq++).toString(36)}`;

// Starting checkpoints: one per real manoeuvre, each with a generic tip.
export function seedCheckpoints(list) {
  return list
    .filter((m) => m.type !== 'straight')
    .map((m) => ({
      id: newId(),
      d: m.d,
      type: m.type,
      title: m.text || PIN_TYPES[m.type].label,
      note: [m.more, m.lane, tipFor(m.type)].filter(Boolean).join('. '),
      auto: true,
      hidden: false,
    }));
}

// After the route changes: fresh auto checkpoints, Luke's own pins kept and
// moved onto the new line (dropped if the new route no longer goes near them).
export function mergeCheckpoints(g, old = [], seeded) {
  const own = old
    .filter((c) => !c.auto && c.lat != null)
    .map((c) => {
      const pr = project(g, c);
      return pr && pr.dist < 40 ? { ...c, d: pr.d } : null;
    })
    .filter(Boolean);
  return [...seeded, ...own].sort((a, b) => a.d - b.d);
}

// The checkpoint coming up within `ahead` metres, if any.
export function checkpointNear(cps = [], d, ahead = 60) {
  return cps.find((c) => !c.hidden && c.d >= d - 5 && c.d - d <= ahead) || null;
}
