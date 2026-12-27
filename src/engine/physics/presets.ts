import { BOWLER_POPPING_X } from './constants.ts';
import type { DeliveryInput } from './delivery.ts';
import { v3 } from './vec3.ts';

/**
 * Typical deliveries for a right-arm bowler to a right-handed batter
 * (+y = bowler's left = the right-hander's OFF side). Speeds, spin rates and
 * seam angles from the research report's release table.
 */
const rightArmOver = (height: number) => v3(BOWLER_POPPING_X + 0.25, 0.3, height);
const seam = (angleDeg: number, shinySide: 'left' | 'right', stability = 0.9) => ({
  angleDeg, tiltDeg: 0, stability, shinySide,
});

export const DELIVERY_PRESETS: Record<string, DeliveryInput> = {
  'Outswinger (new ball)': {
    speedKph: 132, release: rightArmOver(2.15), target: { lengthM: 6.5, lineM: 0.15 },
    spin: { backRps: 12, turnRps: 0, sideRps: 0 }, seam: seam(18, 'right', 0.85),
  },
  'Inswinger (new ball)': {
    speedKph: 132, release: rightArmOver(2.15), target: { lengthM: 6.5, lineM: 0.25 },
    spin: { backRps: 12, turnRps: 0, sideRps: 0 }, seam: seam(-18, 'left', 0.85),
  },
  'Express bouncer': {
    speedKph: 150, release: rightArmOver(2.25), target: { lengthM: 12.5, lineM: 0 },
    spin: { backRps: 10, turnRps: 0, sideRps: 0 }, seam: seam(0, 'left', 0.7),
  },
  'Yorker': {
    speedKph: 142, release: rightArmOver(2.2), target: { lengthM: 1.0, lineM: 0 },
    spin: { backRps: 10, turnRps: 0, sideRps: 0 }, seam: seam(5, 'left', 0.8),
  },
  'Upright seam, good length': {
    speedKph: 138, release: rightArmOver(2.2), target: { lengthM: 7, lineM: 0.12 },
    spin: { backRps: 14, turnRps: 0, sideRps: 0 }, seam: seam(0, 'left', 0.95),
  },
  'Wobble seam': {
    speedKph: 135, release: rightArmOver(2.2), target: { lengthM: 7, lineM: 0.1 },
    spin: { backRps: 6, turnRps: 0, sideRps: 0 }, seam: seam(0, 'left', 0.2),
  },
  'Reverse swing (old ball)': {
    speedKph: 143, release: rightArmOver(2.2), target: { lengthM: 4, lineM: 0.3 },
    spin: { backRps: 12, turnRps: 0, sideRps: 0 }, seam: seam(0, 'right', 0.9),
  },
  'Off-break': {
    speedKph: 86, release: v3(BOWLER_POPPING_X + 0.2, 0.35, 1.95), target: { lengthM: 4.8, lineM: 0.35 },
    spin: { backRps: -8, turnRps: -19, sideRps: 5 },
    seam: { angleDeg: 0, tiltDeg: 0, stability: 0.7, shinySide: 'left' },
  },
  'Leg-break': {
    speedKph: 82, release: v3(BOWLER_POPPING_X + 0.2, 0.3, 1.85), target: { lengthM: 4.8, lineM: -0.2 },
    spin: { backRps: -9, turnRps: 23, sideRps: -6 },
    seam: { angleDeg: 0, tiltDeg: 0, stability: 0.7, shinySide: 'left' },
  },
  'Topspinner': {
    speedKph: 84, release: v3(BOWLER_POPPING_X + 0.2, 0.3, 1.9), target: { lengthM: 5, lineM: 0 },
    spin: { backRps: -22, turnRps: 0, sideRps: 0 },
    seam: { angleDeg: 0, tiltDeg: 0, stability: 0.8, shinySide: 'left' },
  },
};
