/* What the wheel of a project looks like. The name alone decides the colours, so
   that a project looks the same everywhere. */
export const navy = "#0b1040";
const inks = ["#ffd60a", "#ffa6d1", "#ff5a36", "#8fc7ff", "#ffffff"];

export const look = (name) => {
  let hash = 2166136261;
  for (let at = 0; at < name.length; at += 1) hash = Math.imul(hash ^ name.charCodeAt(at), 16777619) >>> 0;
  const tread = hash % 5, wedge = (tread + 1 + ((hash >>> 8) % 4)) % 5;
  return { tread: inks[tread], wedge: inks[wedge], turn: (hash >>> 12) % 360, wide: 30 + ((hash >>> 20) % 5) * 9 };
};
const radians = Math.PI / 180;
/** The outline of the coloured wedge, as SVG and Path2D take it. */
export const wedge = (r, turn, wide) => {
  const point = (angle) => `${(r * Math.cos(angle * radians)).toFixed(2)} ${(r * Math.sin(angle * radians)).toFixed(2)}`;
  return `M0 0L${point(turn)}A${r} ${r} 0 0 1 ${point(turn + wide)}Z`;
};
/** Where the rings go: one for each version, as many as can be told apart. */
export const rings = (r, versions, inner) => {
  const count = Math.min(versions, 9, Math.floor((r * (1 - inner)) / 3));
  return Array.from({ length: count }, (_, at) => r * (inner + ((0.96 - inner) * at) / count));
};
