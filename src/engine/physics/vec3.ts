/**
 * Tiny immutable 3D vector helpers.
 *
 * World frame used across the whole engine (right-handed):
 *   x: along the pitch, from the bowler's stumps (x = 0) toward the batter's stumps
 *   y: across the pitch, positive to the BOWLER'S LEFT
 *      (= OFF side of a right-handed batter, leg side of a left-hander;
 *      a right-hander stands left shoulder to the bowler, facing the bowler's left)
 *   z: up, ground at z = 0
 */
export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
export const ZERO: Vec3 = v3(0, 0, 0);
export const X: Vec3 = v3(1, 0, 0);
export const Y: Vec3 = v3(0, 1, 0);
export const Z: Vec3 = v3(0, 0, 1);

export const add = (a: Vec3, b: Vec3): Vec3 => v3(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a: Vec3, b: Vec3): Vec3 => v3(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a: Vec3, s: number): Vec3 => v3(a.x * s, a.y * s, a.z * s);
export const addScaled = (a: Vec3, b: Vec3, s: number): Vec3 =>
  v3(a.x + b.x * s, a.y + b.y * s, a.z + b.z * s);
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 =>
  v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const len = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const norm = (a: Vec3): Vec3 => {
  const l = len(a);
  return l > 1e-12 ? scale(a, 1 / l) : ZERO;
};
/** Component of `a` perpendicular to unit vector `u`. */
export const perp = (a: Vec3, u: Vec3): Vec3 => addScaled(a, u, -dot(a, u));
export const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 =>
  v3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);

/** Rotate vector `a` about unit axis `k` by `angle` radians (Rodrigues). */
export const rotate = (a: Vec3, k: Vec3, angle: number): Vec3 => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return add(add(scale(a, c), scale(cross(k, a), s)), scale(k, dot(k, a) * (1 - c)));
};
