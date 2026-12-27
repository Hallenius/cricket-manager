import { DEG } from './math.ts';
import { v3, type Vec3 } from './vec3.ts';

/** Natural light in a day-night match. Unset is an ordinary day. */
export type Light = 'day' | 'twilight' | 'night';

export interface Weather {
  temperatureC: number;
  /** Relative humidity 0..1. */
  humidity: number;
  pressureHpa: number;
  /** 0 = clear sky, 1 = full overcast. */
  cloudCover: number;
  windSpeedMs: number;
  /**
   * Direction the wind blows TOWARD, degrees. 0 = straight down the pitch
   * (a tailwind for the bowler), 90 = toward the bowler's left (a right-hander's off side).
   */
  windToDeg: number;
  /** Set over by over in a day-night match. */
  light?: Light;
}

export const DEFAULT_WEATHER: Weather = {
  temperatureC: 20,
  humidity: 0.6,
  pressureHpa: 1013.25,
  cloudCover: 0.3,
  windSpeedMs: 0,
  windToDeg: 0,
};

export interface Air {
  /** Density kg/m³. */
  rho: number;
  /** Dynamic viscosity Pa·s. */
  mu: number;
  /** Kinematic viscosity m²/s. */
  nu: number;
  wind: Vec3;
}

/** Standard air (15 °C, 1013.25 hPa, dry): kinematic viscosity used for "equivalent speeds". */
export const NU_STANDARD = 1.461e-5;

/** Moist-air density and viscosity from the weather. */
export function airFromWeather(w: Weather): Air {
  const T = w.temperatureC + 273.15;
  // Saturation vapour pressure (Buck 1981), hPa.
  const es = 6.1121 * Math.exp((18.678 - w.temperatureC / 234.5) * (w.temperatureC / (257.14 + w.temperatureC)));
  const pv = w.humidity * es * 100; // Pa
  const p = w.pressureHpa * 100;
  const pd = p - pv;
  const rho = pd / (287.058 * T) + pv / (461.495 * T);
  // Sutherland's law for air.
  const mu = 1.716e-5 * Math.pow(T / 273.15, 1.5) * ((273.15 + 110.4) / (T + 110.4));
  const dir = w.windToDeg * DEG;
  const wind = v3(Math.cos(dir) * w.windSpeedMs, Math.sin(dir) * w.windSpeedMs, 0);
  return { rho, mu, nu: mu / rho, wind };
}
