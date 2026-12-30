// On the way: which step comes next, whether the user left the way, and whether they stand still.
// Everything here is plain arithmetic, so that it can be tested without a phone.

export function meters(a, b) {
  const rad = Math.PI / 180, x = (b.lon - a.lon) * rad * Math.cos(a.lat * rad), y = (b.lat - a.lat) * rad;
  return 6371000 * Math.hypot(x, y);
}

/** Where on a line of [lat, lon] points somebody is: how far off it, what is left of it, and the direction it goes on in. */
export function along(at, line) {
  const wide = Math.cos(at.lat * Math.PI / 180), flat = ([lat, lon]) => [(lon - at.lon) * wide * 111195, (lat - at.lat) * 111195];
  let off = Infinity, here = 1, foot = line[0];
  for (let i = 1; i < line.length; i++) {
    const [px, py] = flat(line[i - 1]), [x, y] = flat(line[i]), dx = x - px, dy = y - py;
    const k = Math.min(1, Math.max(0, -(px * dx + py * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(px + k * dx, py + k * dy);
    if (d < off) { off = d; here = i; foot = [line[i - 1][0] + k * (line[i][0] - line[i - 1][0]), line[i - 1][1] + k * (line[i][1] - line[i - 1][1])]; }
  }
  const rest = [foot, ...line.slice(here)], [ax, ay] = flat(foot);
  let left = 0, bearing = null;
  for (let i = 1; i < rest.length; i++) {
    left += meters({ lat: rest[i - 1][0], lon: rest[i - 1][1] }, { lat: rest[i][0], lon: rest[i][1] });
    if (bearing === null && (left > 25 || i === rest.length - 1)) { const [bx, by] = flat(rest[i]); bearing = Math.atan2(bx - ax, by - ay) * 180 / Math.PI; }
  }
  return { off, rest, left, bearing: bearing ?? 0 };
}

/** Follows a way. onStep(text) when a turn is near, onLost() after three places off the way, onArrive(text) at its end. */
export function createGuide(way, { onStep, onLost, onArrive }) {
  const near = way.how === "car" ? 150 : way.how === "transit" ? 90 : way.how === "bike" ? 45 : 25;
  let next = 1, lost = 0, isDone = way.steps.length < 2;
  return (at) => {
    if (isDone) return;
    lost = way.how !== "transit" && along(at, way.line).off > Math.max(50, (at.accuracy || 0) * 1.5) ? lost + 1 : 0;
    if (lost > 2) { isDone = true; return onLost(); }
    // The nearest turn that is still to come: one may have been passed between two places.
    let hit = -1;
    for (let i = next; i < Math.min(next + 3, way.steps.length); i++) if (meters(at, way.steps[i]) < near) hit = i;
    if (hit < 0) return;
    next = hit + 1;
    if (next < way.steps.length) return onStep(way.steps[hit].text);
    isDone = true;
    onArrive(way.steps[hit].text);
  };
}

/** Whether somebody who was moving stands still. onStop(minutes) once for every stop. */
export function createWatch({ onStop, after = 180, reach = 35 }) {
  let anchor = null, since = 0, gone = 0, isTold = false;
  return (at, now) => {
    if (!anchor) { anchor = at; since = now; return; }
    const step = meters(anchor, at);
    if (step > Math.max(reach, at.accuracy || 0)) { // really somewhere else, not only a jump of the satellite
      gone += step; anchor = at; since = now; isTold = false;
      return;
    }
    if (isTold || gone < 100 || now - since < after) return;
    isTold = true; gone = 0;
    onStop(Math.round((now - since) / 60));
  };
}
