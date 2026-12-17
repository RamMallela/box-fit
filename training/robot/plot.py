"""Draws training/robot/learning.png and results.png from training/robot/report.json."""
import json, os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

HERE = os.path.dirname(os.path.abspath(__file__))
r = json.load(open(os.path.join(HERE, "report.json")))
INK, MUTED, GRID, ACCENT = "#1f2328", "#59636e", "#d1d9e0", "#d98a1e"
plt.rcParams.update({"font.size": 10.5, "axes.edgecolor": GRID, "xtick.color": MUTED, "ytick.color": MUTED, "axes.spines.top": False,
                     "axes.spines.right": False, "axes.titlesize": 12, "axes.titleweight": "bold", "axes.titlelocation": "left", "figure.dpi": 150})
res = r["results"]
h = r["history"]
fig, ax = plt.subplots(figsize=(6.4, 3.6))
ax.plot([p["episodes"] for p in h], [p["val_fill"] * 100 for p in h], color=ACCENT, lw=2, label="Learned policy (validation)")
for name, ls in (("Best fit", (0, (5, 3))), ("Lowest first", (0, (2, 2)))):
    ax.axhline(res[name]["mean"] * 100, color=MUTED, ls=ls, lw=1.2)
    ax.text(h[-1]["episodes"], res[name]["mean"] * 100 + 0.3, name, ha="right", va="bottom", color=MUTED, fontsize=9)
ax.set(xlabel="Training conveyors", ylabel="Carton filled (%)")
ax.set_title("Learning to pack with PPO")
ax.grid(color=GRID, lw=0.6)
fig.tight_layout()
fig.savefig(os.path.join(HERE, "learning.png"))

names = list(res)
fig, ax = plt.subplots(figsize=(7.2, 2.9))
vals = [res[n]["mean"] * 100 for n in names]
colors = [ACCENT if "Learned" in n else "#9aa5b1" for n in names]
y = list(range(len(names)))[::-1]
ax.barh(y, vals, color=colors, height=0.6)
for yi, n, v in zip(y, names, vals):
    ax.errorbar([v], [yi], xerr=[[v - res[n]["p10"] * 100], [res[n]["p90"] * 100 - v]], fmt="none", ecolor=INK, elinewidth=1, capsize=3)
    ax.text(res[n]["p90"] * 100 + 1, yi, f"{v:.1f}%", va="center", fontsize=9.5, color=INK)
ax.set_yticks(y, names)
ax.set_xlim(0, 90)
ax.set_xlabel("Carton filled (%) on 500 unseen conveyors; whiskers: 10th to 90th percentile")
ax.set_title("Fill by policy")
ax.grid(axis="x", color=GRID, lw=0.6)
ax.set_axisbelow(True)
fig.tight_layout()
fig.savefig(os.path.join(HERE, "results.png"))
print("Wrote learning.png and results.png")
