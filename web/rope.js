// The physics of the keychain: a strap, a ring, two links and a small cassette that hang on each other and move freely.
// Points with fixed distances between them (Verlet). One unit is a hundredth of the keychain's width.

const EYE = [91, 14]; // The strap goes through the side of the player here.
const BOW = [EYE, [78, 2], [54, 2], [47, 22]]; // The curve the strap is sewn in, and which it wants to keep
const PARTS = 6; // Pieces of the strap
const BELOW = [[46, 45], [46, 59], [46, 72], [46, 119]]; // The ends of ring, first link, second link and cassette
const TOP = PARTS + 3; // The upper edge of the cassette
const FOOT = PARTS + 4; // Its lower edge
const STEP = 0.004; // Seconds
const GRAVITY = 5200;
const GIVE = 0.2; // The strap gets this much longer at most
const TENSION = 5; // The hand holds the charm this much further out than the line reaches, or its links would hang loose.
const FASTEST = 1500;

const curve = (t) => [0, 1].map((i) => (1 - t) ** 3 * BOW[0][i] + 3 * (1 - t) ** 2 * t * BOW[1][i] + 3 * (1 - t) * t * t * BOW[2][i] + t ** 3 * BOW[3][i]);
const far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const REST = [...Array.from({ length: PARTS + 1 }, (_, i) => curve(i / PARTS)), ...BELOW];
const GAPS = REST.slice(1).map((point, i) => far(REST[i], point));
const STRAP = GAPS.slice(0, PARTS).reduce((sum, gap) => sum + gap, 0);
const CHAIN = GAPS.slice(PARTS, TOP).reduce((sum, gap) => sum + gap, 0);
const LIGHT = REST.map((_, i) => (i === 0 ? 0 : i >= TOP ? 0.12 : i > PARTS ? 0.6 : 1)); // How easily a point gives way

export function createRope() {
  const now = REST.map((point) => [...point]);
  const was = REST.map((point) => [...point]);
  let hand; // Where on the cassette it is held, and where the hand is
  let taken = 0; // Where the hand took it
  let longer = 0; // How far the strap is stretched, as a part of its length
  let bow = 1; // How much the strap still wants its bow: nothing once it is pulled tight
  let left = 0; // Time that is not simulated yet

  /** Moves a place on the cassette, `u` down from its upper edge and `v` beside its middle, by `x` and `y`. */
  function shift(points, u, x, y) {
    const share = (1 - u) ** 2 + u ** 2;
    points[TOP][0] += (x * (1 - u)) / share;
    points[TOP][1] += (y * (1 - u)) / share;
    points[FOOT][0] += (x * u) / share;
    points[FOOT][1] += (y * u) / share;
  }
  const place = (points, u, v) => {
    const [a, b] = [points[TOP], points[FOOT]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const long = Math.hypot(dx, dy) || 1;
    return [a[0] + dx * u - (dy / long) * v, a[1] + dy * u + (dx / long) * v];
  };
  /** Where on the cassette a place on the screen is. */
  function find(x, y) {
    const [a, b] = [now[TOP], now[FOOT]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const long = Math.hypot(dx, dy) || 1;
    const u = ((x - a[0]) * dx + (y - a[1]) * dy) / long ** 2;
    return [Math.min(1, Math.max(0, u)), Math.min(37, Math.max(-37, (-(x - a[0]) * dy + (y - a[1]) * dx) / long))];
  }

  function step(drag) {
    if (!hand) {
      // Let go, the strap draws together and bends back within a quarter of a second.
      longer *= 0.94;
      bow += (1 - bow) * 0.03;
    }
    for (let i = 1; i < now.length; i++) {
      const [point, old] = [now[i], was[i]];
      const keep = Math.exp(-(i > PARTS ? drag : drag * 5) * STEP);
      for (const axis of [0, 1]) {
        const moved = (point[axis] - old[axis]) * keep + (axis && i > PARTS ? GRAVITY * STEP ** 2 : 0);
        old[axis] = point[axis];
        point[axis] += Math.min(FASTEST * STEP, Math.max(-FASTEST * STEP, moved));
      }
    }
    for (let round = 0; round < 14; round++) {
      // The strap wants its bow back, but a pull is stronger.
      for (let i = 1; i <= PARTS; i++) {
        const [dx, dy] = [REST[i][0] - now[i][0], REST[i][1] - now[i][1]];
        const part = bow * Math.min(0.05, 0.16 / (Math.hypot(dx, dy) || 1));
        now[i][0] += dx * part;
        now[i][1] += dy * part;
      }
      if (hand) {
        const at = place(now, hand.u, hand.v);
        shift(now, hand.u, hand.x - at[0], hand.y - at[1]);
      }
      for (let i = 0; i < GAPS.length; i++) {
        const [a, b] = [now[i], now[i + 1]];
        const long = far(a, b) || 1;
        // Cloth folds, so a piece of the strap may get shorter but not longer than it is.
        const gap = i < PARTS ? GAPS[i] * (1 + longer) : GAPS[i];
        const off = ((long - gap) / long / (LIGHT[i] + LIGHT[i + 1])) * (i < PARTS && long < gap ? 0.3 : 1);
        const [dx, dy] = [(b[0] - a[0]) * off, (b[1] - a[1]) * off];
        a[0] += dx * LIGHT[i];
        a[1] += dy * LIGHT[i];
        b[0] -= dx * LIGHT[i + 1];
        b[1] -= dy * LIGHT[i + 1];
      }
    }
    // Only the strap is springy. Whatever is left of a pull goes into it, and the metal keeps its length.
    for (let i = TOP - 1; i >= PARTS; i--) {
      const [a, b] = [now[i], now[i + 1]];
      const long = far(a, b) || 1;
      for (const axis of [0, 1]) a[axis] = b[axis] + ((a[axis] - b[axis]) * GAPS[i]) / long;
    }
  }

  return {
    points: now,
    strap: PARTS,
    find,
    /** Moves everything on by `seconds`. `drag` is what the air takes. */
    run(seconds, drag = 2) {
      for (left = Math.min(left + seconds, 0.06); left >= STEP; left -= STEP) step(drag);
    },
    /** Something touches the cassette at `u` with this speed, in units a second, and takes it along: with `part` 1 fully. */
    push(u, x, y, part = 1) {
      const [here, before] = [place(now, u, 0), place(was, u, 0)];
      shift(was, u, (here[0] - before[0] - x * STEP) * part, (here[1] - before[1] - y * STEP) * part);
    },
    /**
     * The hand is at `x`, `y` and holds the cassette at `u`, `v`. First the strap gets straight, then it stretches. Returns
     * how far the eye has to come along after that.
     */
    hold(u, v, x, y) {
      const down = y - EYE[1];
      // The cassette turns on its side in the hand, which then has room to hold it lower. So the line comes up to the side.
      if (!hand) taken = x;
      const aside = Math.min(1, Math.max(0, (taken - x) / 70));
      const raised = down - Math.sign(down) * Math.min(Math.abs(down), 24) * aside * aside * (3 - 2 * aside);
      const line = STRAP + CHAIN + Math.hypot(GAPS[TOP] * u, v);
      const apart = Math.hypot(EYE[0] - x, raised);
      bow = Math.min(1, Math.max(0, (line - apart) / 40));
      const over = Math.max(0, apart - line);
      const most = STRAP * GIVE;
      const stretched = most * (1 - Math.exp(-over / most / 2));
      longer = stretched / STRAP;
      const reach = Math.sqrt(Math.max(0, (line + stretched + TENSION) ** 2 - raised ** 2));
      const follow = over ? Math.max(0, EYE[0] - x - reach) : 0;
      hand = { u, v, x: x + follow, y: EYE[1] + raised };
      return follow;
    },
    free() {
      hand = undefined;
      // The strap throws it back, but not over the top.
      const most = 160 / Math.max(160, this.speed);
      for (let i = 1; i < now.length; i++) for (const axis of [0, 1]) was[i][axis] = now[i][axis] - (now[i][axis] - was[i][axis]) * most;
    },
    get stretch() {
      return longer / GIVE;
    },
    /** The turn of the cassette in degrees, 0 when it hangs down */
    get angle() {
      return (Math.atan2(now[TOP][0] - now[FOOT][0], now[FOOT][1] - now[TOP][1]) * 180) / Math.PI;
    },
    /** The fastest point, in units a second */
    get speed() {
      return Math.max(...now.map((point, i) => far(was[i], point))) / STEP;
    },
    settle() {
      hand = undefined;
      longer = left = 0;
      bow = 1;
      for (let i = 0; i < now.length; i++) for (const axis of [0, 1]) now[i][axis] = was[i][axis] = REST[i][axis];
      for (let i = 0; i < 500; i++) step(12);
      for (let i = 0; i < now.length; i++) was[i] = [...now[i]];
    },
  };
}
