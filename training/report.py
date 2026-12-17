"""
Draws the model card's charts from training/report/report.json.

    python training/report.py
"""
import json, os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPORT = os.path.join(ROOT, "training", "report")
r = json.load(open(os.path.join(REPORT, "report.json")))

INK, MUTED, GRID = "#1f2328", "#59636e", "#d1d9e0"
BLUE, ORANGE, GREEN = "#2a6fdb", "#e08a1e", "#2f9e6a"
plt.rcParams.update({
    "font.family": "DejaVu Sans", "font.size": 10.5, "axes.edgecolor": GRID, "axes.labelcolor": INK,
    "xtick.color": MUTED, "ytick.color": MUTED, "axes.spines.top": False, "axes.spines.right": False,
    "axes.titlesize": 12, "axes.titleweight": "bold", "axes.titlelocation": "left", "figure.dpi": 150,
})

# 1. Calibration: predicted damage probability vs. what happened.
cal = r["calibration"]
fig, ax = plt.subplots(figsize=(5.2, 4.2))
ax.plot([0, 1], [0, 1], ls=(0, (4, 3)), color=MUTED, lw=1.2, label="Perfect calibration")
ax.plot([c["predicted"] for c in cal], [c["observed"] for c in cal], color=BLUE, lw=2, marker="o", ms=6,
        markeredgecolor="white", markeredgewidth=1.5, label="Neural network")
for c in cal:
    ax.annotate(f'{c["n"]:,}', (c["predicted"], c["observed"]), textcoords="offset points", xytext=(6, -12), fontsize=8, color=MUTED)
ax.set(xlim=(0, 1), ylim=(0, 1), xlabel="Predicted chance of damage", ylabel="Share actually damaged in simulation")
ax.set_title("When it says 30%, about 30% break")
ax.grid(color=GRID, lw=0.6)
ax.legend(frameon=False, loc="upper left")
fig.tight_layout()
fig.savefig(os.path.join(REPORT, "calibration.png"))

# 2. Decisions: cost per order under each policy.
dec = [d for d in r["decisions"] if not d["policy"].startswith("Linear") and not d["policy"].startswith("Gradient")]
order = ["Always bare", "Always fill", "Always wrap", "Always protected", "Physics formula picks", "Neural network picks", "Hindsight (unreachable)"]
dec = sorted(dec, key=lambda d: order.index(d["policy"]) if d["policy"] in order else 99)
labels = [d["policy"].replace("Always protected", "Always full protection").replace(" picks", " decides").replace("Neural network", "Neural network") for d in dec]
vals = [d["cost_per_order"] for d in dec]
colors = [BLUE if "Neural" in l else (GREEN if "Hindsight" in l else "#9aa5b1") for l in labels]
fig, ax = plt.subplots(figsize=(7.6, 3.8))
y = range(len(dec))[::-1]
ax.barh(list(y), vals, color=colors, height=0.62)
for yi, v, d in zip(y, vals, dec):
    ax.text(v + max(vals) * 0.01, yi, f'${v:.2f}  ·  {d["damage_rate"] * 100:.0f}% damaged', va="center", fontsize=9, color=INK)
ax.set_yticks(list(y), labels)
ax.set_xlim(0, max(vals) * 1.45)
ax.set_xlabel("Cost per order in $: shipping, packing, and the damage that happened")
ax.set_title("Cost per order, by who decides the packaging")
ax.grid(axis="x", color=GRID, lw=0.6)
ax.set_axisbelow(True)
fig.tight_layout()
fig.savefig(os.path.join(REPORT, "decisions.png"))

# 3. Learning curve.
h = r["history"]
fig, ax = plt.subplots(figsize=(5.2, 3.2))
ax.plot([e[0] for e in h], [e[1] for e in h], color=MUTED, lw=1.5, label="Training")
ax.plot([e[0] for e in h], [e[2] for e in h], color=BLUE, lw=2, label="Validation")
ax.set(xlabel="Epoch", ylabel="Negative log-likelihood")
ax.set_title("Training")
ax.grid(color=GRID, lw=0.6)
ax.legend(frameon=False)
fig.tight_layout()
fig.savefig(os.path.join(REPORT, "training.png"))
print("Wrote calibration.png, decisions.png, training.png")
