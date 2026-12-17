"""
Trains Box Fit's damage-risk model: a small neural network that predicts the distribution of
the peak shock each packed item takes in handling, so the browser can price damage risk for
every packaging option in milliseconds instead of running the physics.

    python training/train.py            # reads training/data/, writes docs/model/ and training/report/

What it predicts: for each item, a normal distribution over log peak G (mean mu, spread sigma).
The probability of damage is P(G > rating) = 1 - Phi((log rating - mu) / sigma). Training
minimizes the Gaussian negative log-likelihood, so the spread is learned along with the mean:
a heavy item near the top of a loose carton is not just worse on average, it's less predictable.

Judged three ways, on orders the model never saw:
  1. Accuracy: error in log G, against the physics formula, linear regression and gradient boosting.
  2. Calibration: when it says 20% risk, do about 20% of items break?
  3. Decisions: dollars per order when each policy picks the packaging, using costs.csv.
"""
import json, math, os, time
import numpy as np
import pandas as pd
import torch
from torch import nn
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import LinearRegression
from sklearn.metrics import roc_auc_score
from scipy.stats import norm

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "training", "data")
REPORT = os.path.join(ROOT, "training", "report")
MODEL = os.path.join(ROOT, "docs", "model")
SEED = 7
torch.manual_seed(SEED)
np.random.seed(SEED)
torch.set_num_threads(max(1, os.cpu_count() or 1))

# ---------- Data ----------

def data(name):
    """Reads training/data/<name>, or its gzipped copy (the repository keeps only that)."""
    path = os.path.join(DATA, name)
    return pd.read_csv(path if os.path.exists(path) else path + ".gz")

df = data("drops.csv")
FEATURES = [c for c in df.columns if c not in ("order", "option", "item", "log_peak_g", "damaged")]
# Split by order, so no packing of a test order is ever seen in training.
orders = df["order"].unique()
rng = np.random.default_rng(SEED)
rng.shuffle(orders)
n = len(orders)
split = {o: "train" for o in orders[: int(0.7 * n)]}
split.update({o: "val" for o in orders[int(0.7 * n): int(0.85 * n)]})
split.update({o: "test" for o in orders[int(0.85 * n):]})
df["split"] = df["order"].map(split)
tr, va, te = (df[df.split == s] for s in ("train", "val", "test"))

X = {k: d[FEATURES].to_numpy(np.float32) for k, d in (("train", tr), ("val", va), ("test", te))}
y = {k: d["log_peak_g"].to_numpy(np.float32) for k, d in (("train", tr), ("val", va), ("test", te))}
mean = X["train"].mean(0)
std = X["train"].std(0)
std[std < 1e-6] = 1.0  # constant columns pass through
Z = {k: (v - mean) / std for k, v in X.items()}
print(f"{len(df)} item rows from {n} orders: {len(tr)} train, {len(va)} val, {len(te)} test; {len(FEATURES)} features")

# ---------- Model ----------

class RiskNet(nn.Module):
    """MLP with two heads: mean and spread of log peak G."""
    def __init__(self, d, h=64):
        super().__init__()
        self.body = nn.Sequential(nn.Linear(d, h), nn.SiLU(), nn.Linear(h, h), nn.SiLU())
        self.head = nn.Linear(h, 2)
    def forward(self, x):
        out = self.head(self.body(x))
        mu = out[:, 0]
        sigma = nn.functional.softplus(out[:, 1]) + 0.03  # never claim more certainty than the simulation's own noise
        return mu, sigma

def nll(mu, sigma, target):
    return (0.5 * ((target - mu) / sigma) ** 2 + torch.log(sigma)).mean() + 0.5 * math.log(2 * math.pi)

net = RiskNet(len(FEATURES))
opt = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=1e-4)
sched = torch.optim.lr_scheduler.ReduceLROnPlateau(opt, factor=0.5, patience=8)
T = {k: (torch.tensor(Z[k]), torch.tensor(y[k])) for k in Z}
best, best_state, wait, history = float("inf"), None, 0, []
t0 = time.time()
for epoch in range(400):
    net.train()
    perm = torch.randperm(len(T["train"][0]))
    for i in range(0, len(perm), 256):
        idx = perm[i: i + 256]
        mu, sigma = net(T["train"][0][idx])
        loss = nll(mu, sigma, T["train"][1][idx])
        opt.zero_grad()
        loss.backward()
        opt.step()
    net.eval()
    with torch.no_grad():
        tl = nll(*net(T["train"][0]), T["train"][1]).item()
        vl = nll(*net(T["val"][0]), T["val"][1]).item()
    sched.step(vl)
    history.append((epoch, tl, vl))
    if vl < best - 1e-4:
        best, best_state, wait = vl, {k: v.clone() for k, v in net.state_dict().items()}, 0
    else:
        wait += 1
        if wait >= 30:
            break
net.load_state_dict(best_state)
print(f"Trained {epoch + 1} epochs in {time.time() - t0:.0f} s; best validation NLL {best:.3f}")

# ---------- Evaluation ----------

def predict_net(x):
    with torch.no_grad():
        mu, sigma = net(torch.tensor((x - mean) / std))
    return mu.numpy().astype(np.float64), sigma.numpy().astype(np.float64)

log_rating = {k: d["log_rating"].to_numpy() for k, d in (("train", tr), ("val", va), ("test", te))}
damaged = {k: d["damaged"].to_numpy() for k, d in (("train", tr), ("val", va), ("test", te))}

def with_spread(pred_train, pred_test):
    """A point predictor plus one constant spread, fitted on training residuals."""
    return pred_test, np.full_like(pred_test, np.std(y["train"] - pred_train))

i_exp = FEATURES.index("log_expected_g")
lin = LinearRegression().fit(X["train"], y["train"])
gbm = HistGradientBoostingRegressor(max_iter=400, learning_rate=0.06, random_state=SEED).fit(X["train"], y["train"])
models = {
    "Physics formula": with_spread(X["train"][:, i_exp], X["test"][:, i_exp]),
    "Linear regression": with_spread(lin.predict(X["train"]), lin.predict(X["test"])),
    "Gradient boosting": with_spread(gbm.predict(X["train"]), gbm.predict(X["test"])),
    "Neural network": predict_net(X["test"]),
}

def gauss_nll(mu, sigma, t):
    return float(np.mean(0.5 * ((t - mu) / sigma) ** 2 + np.log(sigma) + 0.5 * math.log(2 * math.pi)))

rows = []
for name, (mu, sigma) in models.items():
    p = 1 - norm.cdf((log_rating["test"] - mu) / sigma)
    rows.append({
        "model": name,
        "rmse_log_g": float(np.sqrt(np.mean((mu - y["test"]) ** 2))),
        "median_error_pct": float(np.median(np.abs(np.exp(mu - y["test"]) - 1)) * 100),
        "nll": gauss_nll(mu, sigma, y["test"]),
        "auc": float(roc_auc_score(damaged["test"], p)),
        "brier": float(np.mean((p - damaged["test"]) ** 2)),
    })
metrics = pd.DataFrame(rows)
print(metrics.to_string(index=False, float_format=lambda v: f"{v:.3f}"))

# Calibration of the network's damage probabilities, in ten bins.
mu, sigma = models["Neural network"]
p_net = 1 - norm.cdf((log_rating["test"] - mu) / sigma)
bins = np.linspace(0, 1, 11)
calib = []
for a, b in zip(bins[:-1], bins[1:]):
    m = (p_net >= a) & (p_net < b if b < 1 else p_net <= b)
    if m.sum() >= 10:
        calib.append({"from": float(a), "to": float(b), "predicted": float(p_net[m].mean()), "observed": float(damaged["test"][m].mean()), "n": int(m.sum())})
coverage = float(np.mean(np.abs(y["test"] - mu) <= 1.6449 * sigma))  # share inside the 90% interval

# ---------- Decisions, in dollars ----------

costs = data("costs.csv")
values = data("values.csv")
test_items = te.merge(values, on=["order", "option", "item"], how="left")
test_items["value"] = test_items["value"].fillna(20)

def policy_costs(p_col):
    """Each order's option is picked by expected total cost under p_col; returns realized cost per order."""
    g = test_items.assign(pd_=test_items[p_col], vd=test_items[p_col] * test_items["value"])
    agg = g.groupby(["order", "option"]).agg(exp_items=("vd", "sum"), p_none=("pd_", lambda s: float(np.prod(1 - s))),
                                              real_items=("value", lambda s: float((s * g.loc[s.index, "damaged"]).sum())),
                                              any_damage=("damaged", "max")).reset_index()
    agg = agg.merge(costs, on=["order", "option"])
    agg["expected"] = agg.fixed_cost + agg.exp_items + (1 - agg.p_none) * agg.reship_cost
    # What actually happened in the simulation: fixed cost, plus damaged items and a reshipment if anything broke.
    agg["realized"] = agg.fixed_cost + agg.real_items + agg.any_damage * agg.reship_cost
    return agg

results = {}
for name, (m_, s_) in models.items():
    test_items["p_" + name] = 1 - norm.cdf((test_items["log_rating"].to_numpy() - m_) / s_)
    agg = policy_costs("p_" + name)
    pick = agg.loc[agg.groupby("order")["expected"].idxmin()]
    results[f"{name} picks"] = (float(pick.realized.mean()), float((pick.empty_share <= 0.5).mean()), pick.option.value_counts(normalize=True).to_dict(), float(pick.any_damage.mean()))
base = policy_costs("p_Neural network")
for opt_ in ["bare", "fill", "wrap", "protected"]:
    pick = base[base.option == opt_]
    results[f"Always {opt_}"] = (float(pick.realized.mean()), float((pick.empty_share <= 0.5).mean()), {opt_: 1.0}, float(pick.any_damage.mean()))
# Hindsight: knowing the simulated outcome, the best option per order. A floor no policy can reach.
hind = base.loc[base.groupby("order")["realized"].idxmin()]
results["Hindsight (unreachable)"] = (float(hind.realized.mean()), float((hind.empty_share <= 0.5).mean()), hind.option.value_counts(normalize=True).to_dict(), float(hind.any_damage.mean()))
dec = pd.DataFrame([{"policy": k, "cost_per_order": v[0], "eu_compliant": v[1], "damage_rate": v[3], "mix": v[2]} for k, v in results.items()])
print(dec[["policy", "cost_per_order", "damage_rate", "eu_compliant"]].to_string(index=False, float_format=lambda v: f"{v:.3f}"))

# ---------- Export ----------

os.makedirs(MODEL, exist_ok=True)
os.makedirs(REPORT, exist_ok=True)
sd = net.state_dict()
layers = [
    {"W": sd["body.0.weight"].tolist(), "b": sd["body.0.bias"].tolist(), "act": "silu"},
    {"W": sd["body.2.weight"].tolist(), "b": sd["body.2.bias"].tolist(), "act": "silu"},
    {"W": sd["head.weight"].tolist(), "b": sd["head.bias"].tolist(), "act": "none"},
]
rnd = lambda a: [round(float(v), 6) for v in a]
model_json = {
    "name": "Box Fit damage-risk model",
    "version": "1.0.0",
    "output": "log peak G: mu, sigma = softplus(raw) + 0.03",
    "features": FEATURES,
    "mean": rnd(mean), "std": rnd(std),
    "layers": [{"W": [rnd(r) for r in L["W"]], "b": rnd(L["b"]), "act": L["act"]} for L in layers],
    "trained_on": {"orders": int(n), "items": int(len(df)), "drops": int(df.groupby(["order", "option"]).ngroups)},
    "test": metrics.set_index("model").loc["Neural network"].to_dict(),
}
with open(os.path.join(MODEL, "risk-model.json"), "w") as f:
    json.dump(model_json, f, separators=(",", ":"))

# Parity fixtures: the browser's inference must match PyTorch on these.
fx = X["test"][:25]
fm, fs = predict_net(fx)
with open(os.path.join(ROOT, "tests", "fixtures", "risk-model-parity.json") if os.path.isdir(os.path.join(ROOT, "tests", "fixtures")) else os.path.join(MODEL, "parity.json"), "w") as f:
    json.dump({"x": [rnd(r) for r in fx], "mu": rnd(fm), "sigma": rnd(fs)}, f)

report = {
    "data": model_json["trained_on"] | {"split": {"train": int(len(tr)), "val": int(len(va)), "test": int(len(te))}, "damage_rate": float(df.damaged.mean())},
    "metrics": rows, "calibration": calib, "interval_90_coverage": coverage,
    "decisions": [{k: (v if not isinstance(v, float) else round(v, 4)) for k, v in r.items()} for r in dec.to_dict("records")],
    "history": history,
}
with open(os.path.join(REPORT, "report.json"), "w") as f:
    json.dump(report, f, indent=1)
print(f"90% interval coverage on test: {coverage:.3f}")
print(f"Wrote {MODEL}/risk-model.json ({os.path.getsize(os.path.join(MODEL, 'risk-model.json')) // 1024} KB) and {REPORT}/report.json")
