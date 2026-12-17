// Runs the drop test off the main thread. The physics engine loads from a CDN on first use.
import * as CANNON from "https://cdn.jsdelivr.net/npm/cannon-es@0.20.0/dist/cannon-es.js";
import { runDropTest } from "./droptest.js?v=3.0.0";

self.onmessage = ({ data }) => {
  const { id, carton, placed } = data;
  try {
    const bare = runDropTest(CANNON, carton, placed, { voidFill: false });
    const fill = runDropTest(CANNON, carton, placed, { voidFill: true });
    self.postMessage({ id, bare, fill });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
