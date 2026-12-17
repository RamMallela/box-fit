"""Builds and runs training/train.ipynb, so GitHub shows the training story with its outputs.

    python training/make_notebook.py
"""
import os
import nbformat as nbf
from nbclient import NotebookClient

HERE = os.path.dirname(os.path.abspath(__file__))
md, code = nbf.v4.new_markdown_cell, nbf.v4.new_code_cell

cells = [
    md("""# Box Fit: training the damage-risk model

A packing station has to choose how to pack every order: bare, with void fill, with each breakable wrapped, or with full protection. More protection costs more in materials, packer time and a bigger carton (which costs more postage and runs into the EU's 50% empty-space limit). Less protection risks damage, refunds and reshipping.

Box Fit's physics simulation can drop-test any packing, but that takes seconds per option. This notebook trains a small neural network to predict, for every item in a packing, the **distribution** of shock it will take in handling. The browser uses it to price the damage risk of all four options in milliseconds, then picks the cheapest in shipping, packing and expected damage together.

The data comes from `scripts/simulate.js`: 5,000 generated orders, each packed four ways and put through a randomized handling sequence (drops from different heights onto any face, edge or corner, then truck vibration) in the physics engine. Everything is simulated and illustrative."""),
    code("""import os, json
import numpy as np, pandas as pd
import matplotlib.pyplot as plt
from IPython.display import Image, display
os.chdir(os.path.dirname(os.getcwd()) if os.path.basename(os.getcwd()) == "training" else os.getcwd())
df = pd.read_csv("training/data/drops.csv.gz")
print(f"{len(df):,} item rows from {df.order.nunique():,} orders, {df.groupby(['order', 'option']).ngroups:,} simulated drops")
df.head()"""),
    md("""## What the simulation says

Damage rate by packing option and fragility class. (Training orders are deliberately weighted toward breakables: they're rare in a typical order mix, but they're where the decision matters.)"""),
    code("""cls = np.select([df.cls_fragile == 1, df.cls_delicate == 1], ["fragile", "delicate"], "sturdy")
table = df.assign(fragility=cls).pivot_table(index="fragility", columns="option", values="damaged", aggfunc="mean")
(table[["bare", "fill", "wrap", "protected"]].loc[["sturdy", "delicate", "fragile"]] * 100).round(1).astype(str) + "%" """),
    md("""The physics behind the risk is not a straight line. Cushions behave like springs: for the same cushion, a light item with a big face finds it stiff, and a heavy item on a small face compresses it until it bottoms out. Packaging engineers chart this as cushion curves. From the simulated data: more cushion means less shock, items that load their cushion lightly take the most shock, and the thinnest cushion turns back up at the heaviest loads, where it starts to bottom out. Handling adds a lot of spread around these medians, which is why the model predicts a distribution, not one number."""),
    code("""d = df[(df.option != "bare") & (df.cushion > 0.4)].copy()
d["load"] = np.exp(d.log_load_large_face)
d["band"] = pd.cut(d.cushion, [0.4, 1.2, 2.2, 3.5], labels=["about 1 in", "about 2 in", "about 3 in"])
fig, ax = plt.subplots(figsize=(6.4, 3.8))
for (band, g), color in zip(d.groupby("band", observed=True), ["#e08a1e", "#2a6fdb", "#2f9e6a"]):
    bins = np.logspace(np.log10(g.load.quantile(0.02)), np.log10(g.load.quantile(0.98)), 12)
    mid = np.sqrt(bins[:-1] * bins[1:])
    med = [np.exp(g.log_peak_g[(g.load >= a) & (g.load < b)].median()) for a, b in zip(bins[:-1], bins[1:])]
    ax.plot(mid, med, marker="o", ms=4, lw=2, color=color, label=f"Cushion {band}")
from matplotlib.ticker import FuncFormatter
ax.xaxis.set_major_formatter(FuncFormatter(lambda v, _: f"{v:g}")); ax.xaxis.set_minor_formatter(FuncFormatter(lambda v, _: ""))
ax.set(xscale="log", xlabel="Static load on the bearing face (lb per sq in)", ylabel="Median peak shock (G)", title="Cushion curves, from 46,000 simulated items")
ax.grid(color="#d1d9e0", lw=0.6); ax.spines[["top", "right"]].set_visible(False); ax.legend(frameon=False)
plt.show()"""),
    md("""## Training

`training/train.py` splits by order (70/15/15, so no packing of a test order is ever seen in training), standardizes 34 features, and trains a two-layer network (64 units, SiLU) with two outputs: the mean and spread of log peak shock. The loss is the Gaussian negative log-likelihood, so the spread is learned along with the mean.

It's compared with three baselines on the held-out test set: the textbook cushioned-impact formula, linear regression, and gradient-boosted trees."""),
    code("""%run training/train.py"""),
    md("""## Is it calibrated?

The decision engine multiplies each damage probability by what damage costs, so the probabilities have to mean what they say. Ten bins of test items, predicted against what happened in the simulation (numbers are items per bin):"""),
    code("""display(Image("training/report/calibration.png", width=480))"""),
    md("""## Does it make better decisions?

The real test. For every test order, each policy picks one of the four packings; its cost is the shipping and packing, plus the damage that actually happened in that packing's simulated shipment (item values, a replacement shipment and an $8 claim). "Hindsight" picks the best option knowing the outcome, a floor no policy can reach."""),
    code("""display(Image("training/report/decisions.png", width=640))
r = json.load(open("training/report/report.json"))
pd.DataFrame(r["decisions"])[["policy", "cost_per_order", "damage_rate", "eu_compliant"]].round(3)"""),
    md("""## Limits, stated plainly

- **The truth here is a simulation.** Cushion stiffness, fragility ratings and prices are illustrative values, not measurements. A real deployment would calibrate the simulator against drop tests to standards such as ISTA, and retrain on real damage claims.
- **One randomized shipment per packing.** Each training row is one draw of handling. The model learns the spread from many draws across similar packings, not repeated runs of the same one.
- **Damage to different items is treated as independent** when combining them into an order's risk.
- **Gradient boosting is about as accurate on the mean.** The network earns its place with calibrated spreads (best log-likelihood and Brier score) and a 60 KB export that runs in plain JavaScript."""),
]
nb = nbf.v4.new_notebook(cells=cells, metadata={"kernelspec": {"name": "python3", "display_name": "Python 3", "language": "python"}})
NotebookClient(nb, timeout=900, kernel_name="python3", resources={"metadata": {"path": os.path.dirname(HERE)}}).execute()
nbf.write(nb, os.path.join(HERE, "train.ipynb"))
print("Wrote training/train.ipynb")
