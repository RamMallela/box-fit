// Runs the trained damage-risk model in the browser: a small multilayer perceptron, exported
// from PyTorch as JSON (training/train.py), evaluated here in plain JavaScript. No ML library
// is needed for a network this size; one prediction is a few thousand multiply-adds.

const silu = (x) => x / (1 + Math.exp(-x));
const softplus = (x) => (x > 20 ? x : Math.log1p(Math.exp(x)));

/** Builds predict(rows) -> [{ mu, sigma }] (log peak G) from the exported model JSON. */
export function createRiskModel(m) {
  const layers = m.layers.map((L) => ({ W: L.W.map((r) => Float64Array.from(r)), b: Float64Array.from(L.b), act: L.act }));
  const mean = Float64Array.from(m.mean), std = Float64Array.from(m.std);
  function one(x) {
    let h = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) h[i] = (x[i] - mean[i]) / std[i];
    for (const L of layers) {
      const out = new Float64Array(L.b.length);
      for (let j = 0; j < out.length; j++) {
        const w = L.W[j];
        let s = L.b[j];
        for (let i = 0; i < h.length; i++) s += w[i] * h[i];
        out[j] = L.act === "silu" ? silu(s) : s;
      }
      h = out;
    }
    return { mu: h[0], sigma: softplus(h[1]) + 0.03 };
  }
  const predict = (rows) => rows.map(one);
  predict.info = { name: m.name, version: m.version, features: m.features, trainedOn: m.trained_on, test: m.test };
  return predict;
}

/** Loads the model shipped with the site. */
export async function loadRiskModel(url = new URL("./model/risk-model.json?v=3.4.0", import.meta.url)) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn't load the risk model (${res.status})`);
  return createRiskModel(await res.json());
}
