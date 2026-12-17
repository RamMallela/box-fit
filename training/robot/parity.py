"""Writes tests/fixtures/robot-parity.json: conveyors, the heuristics' results, and candidate features at
sampled steps, so tests/robot.test.js can check docs/robot.js against this NumPy environment."""
import json, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from env import Cell, sequence, lowest, bestfit, run

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
rng = np.random.default_rng(424242)
cases = []
for k in range(6):
    items = sequence(rng)
    case = {"items": [i["id"] for i in items], "util": {}, "probes": []}
    for name, pick in (("lowest", lowest), ("bestfit", bestfit)):
        case["util"][name] = run(Cell(items), pick)
    # Probe candidate lists along a best-fit episode.
    cell = Cell(items)
    while not cell.done:
        pos, f = cell.candidates()
        if cell.t in (0, 7, 15, 25, 40):
            case["probes"].append({"t": cell.t, "n": len(pos), "pos": pos[:: max(1, len(pos) // 12)].astype(int).tolist(),
                                   "f": np.round(f[:: max(1, len(pos) // 12)], 9).tolist(), "fsum": float(f.sum())})
        if len(pos):
            cell.place(pos[bestfit(pos, f)])
        else:
            cell.divert()
    cases.append(case)
json.dump(cases, open(os.path.join(ROOT, "tests", "fixtures", "robot-parity.json"), "w"))
print("wrote", len(cases), "cases", [c["util"] for c in cases][:2])
