// Plays the other matches of a round off the main thread.
import { findFixture, simulateFixture, type Season } from '../src/engine/index.ts';

const ctx = self as unknown as { onmessage: (e: MessageEvent<{ season: Season; ids: string[] }>) => void; postMessage: (m: unknown) => void };
ctx.onmessage = (e) => {
  const { season, ids } = e.data;
  for (const id of ids) {
    const f = findFixture(season, id);
    if (f) ctx.postMessage({ id, result: simulateFixture(season, f) });
  }
};
