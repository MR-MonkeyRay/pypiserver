/* Wheels that fall, roll and pile up. Everything is a disc, a wall or a bar with
   round ends, so contacts are simple; impulses solve them a few times a step. */
const gravity = 2400, bounce = 0.22, grip = 0.5, rounds = 8;
export const step = 1 / 120;

export const createYard = () => {
  const wheels = [];
  let room = { width: 0, floor: 0, bar: null }, held = null, still = 0, last = new Map();
  const mass = (wheel) => (!wheel || wheel === held?.wheel ? 0 : 1 / (wheel.r * wheel.r)); // Inverse.

  /** A touches B, or a wall without B. (nx, ny) points from B to A. */
  const touch = (list, a, b, nx, ny, depth, wall) => {
    const key = b ? Math.min(a.id, b.id) * 1e4 + Math.max(a.id, b.id) : -(a.id * 4 + wall + 1);
    const speed = (a.vx - (b ? b.vx : 0)) * nx + (a.vy - (b ? b.vy : 0)) * ny, old = last.get(key);
    list.push({
      key, a, b, nx, ny, ma: mass(a), mb: mass(b),
      // A pile stands on what held it a moment ago: starting from there keeps
      // it from trembling.
      push: old ? old.push * 0.98 : 0, rub: old ? old.rub * 0.98 : 0,
      aim: Math.max(speed < -90 ? -speed * bounce : 0, Math.min(200, Math.max(0, depth - 0.5) * 8)),
    });
  };
  const give = ({ a, b, nx, ny, ma, mb }, push, rub) => {
    const x = push * nx - rub * ny, y = push * ny + rub * nx;
    a.vx += x * ma; a.vy += y * ma; a.spin -= (2 * rub * ma) / a.r;
    if (b) { b.vx -= x * mb; b.vy -= y * mb; b.spin -= (2 * rub * mb) / b.r; }
  };
  const solve = (contact) => {
    const { a, b, nx, ny, ma, mb, aim } = contact, sum = ma + mb;
    if (!sum) return;
    let vx = a.vx - (b ? b.vx : 0), vy = a.vy - (b ? b.vy : 0);
    const push = Math.max(0, contact.push + (aim - vx * nx - vy * ny) / sum);
    give(contact, push - contact.push, 0);
    contact.push = push;
    vx = a.vx - (b ? b.vx : 0); vy = a.vy - (b ? b.vy : 0);
    // A disc is half as hard to turn as to move: hence three parts.
    const slip = vy * nx - vx * ny - a.spin * a.r - (b ? b.spin * b.r : 0);
    const rub = Math.max(-grip * push, Math.min(grip * push, contact.rub - slip / (3 * sum)));
    give(contact, 0, rub - contact.rub);
    contact.rub = rub;
  };

  const contacts = () => {
    const list = [], { width, floor, bar } = room;
    wheels.sort((one, two) => one.x - one.r - two.x + two.r);
    for (const [at, a] of wheels.entries()) {
      if (a.loose) continue;
      if (a.x < a.r) touch(list, a, null, 1, 0, a.r - a.x, 0);
      if (a.x > width - a.r) touch(list, a, null, -1, 0, a.x + a.r - width, 1);
      if (a.y > floor - a.r) touch(list, a, null, 0, -1, a.y + a.r - floor, 2);
      if (bar) {
        const half = bar.height / 2, dx = a.x - Math.max(bar.left + half, Math.min(a.x, bar.right - half)), dy = a.y - bar.top - half;
        const far = Math.hypot(dx, dy) || 1, deep = a.r + half - far;
        if (deep > 0) touch(list, a, null, dx / far, dy / far, deep, 3);
      }
      for (let next = at + 1; next < wheels.length; next += 1) {
        const b = wheels[next], dx = a.x - b.x, dy = a.y - b.y, reach = a.r + b.r;
        if (b.x - b.r > a.x + a.r) break;
        const far = Math.hypot(dx, dy) || 1;
        if (!b.loose && far < reach) touch(list, a, b, dx / far, dy / far, reach - far);
      }
    }
    return list;
  };

  return {
    wheels,
    get asleep() { return still > 0.4; },
    wake() { still = 0; },
    resize(next) { room = next; still = 0; },
    tick() {
      for (const wheel of wheels) {
        if (wheel.goal) {
          wheel.r += (wheel.goal - wheel.r) * 0.06;
          if (Math.abs(wheel.goal - wheel.r) < 0.2) { wheel.r = wheel.goal; wheel.goal = 0; }
        }
        if (wheel === held?.wheel) {
          wheel.vx = (held.x - wheel.x) * 18; wheel.vy = (held.y - wheel.y) * 18;
          continue;
        }
        wheel.vy += gravity * step;
      }
      const list = contacts();
      for (const contact of list) give(contact, contact.push, contact.rub);
      for (let round = 0; round < rounds; round += 1) list.forEach(solve);
      last = new Map(list.map((contact) => [contact.key, contact]));
      let fastest = held ? 99 : 0;
      for (const wheel of wheels) {
        const speed = Math.hypot(wheel.vx, wheel.vy) + Math.abs(wheel.spin) * wheel.r * 0.3;
        if (speed < 40 && wheel !== held?.wheel) {
          const calm = 0.9 + speed / 400;
          wheel.vx *= calm; wheel.vy *= calm; wheel.spin *= calm;
        }
        wheel.x += wheel.vx * step; wheel.y += wheel.vy * step; wheel.turn += wheel.spin * step;
        fastest = Math.max(fastest, wheel.goal ? 99 : speed);
      }
      still = fastest < 12 ? still + step : 0;
    },
    at: (x, y) => wheels.find((wheel) => !wheel.loose && Math.hypot(wheel.x - x, wheel.y - y) <= wheel.r),
    grab(wheel, x, y) { held = { wheel, x, y }; still = 0; },
    drag(x, y) { if (held) Object.assign(held, { x, y }); },
    drop() { held = null; still = 0; },
  };
};
