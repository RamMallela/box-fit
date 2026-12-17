"""
Trains the robot's packing policy with PPO (proximal policy optimization), in PyTorch.

    python training/robot/ppo.py [minutes=25]

The policy scores every legal placement from its 24 features with a small MLP, and a softmax over
the scores gives the probability of each placement: the candidate-scoring design of packing
configuration trees (Zhao, Yu and Xu, ICLR 2022), with an MLP in place of their graph network.
Illegal placements are never candidates, so the agent can't break the rules while it learns.

Reward: the volume of each item placed, as a share of the carton, so an episode's return is the
carton's final fill. A value network (training only) sees the coarse heightmap and the items,
and estimates how full the carton will end up, which lowers the variance of the policy gradient.

Writes docs/model/robot-policy.json (the policy, for the browser), training/robot/report.json,
and tests/fixtures/robot-policy-parity.json.
"""
import json, os, sys, time
import numpy as np
import torch
from torch import nn

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
from env import Cell, sequence, run, lowest, bestfit, NF, L, W, H, CONVEYOR, VOL  # noqa: E402

MINUTES = float(sys.argv[1]) if len(sys.argv) > 1 else 25
SEED = 3
torch.manual_seed(SEED)
torch.set_num_threads(2)
rng = np.random.default_rng(SEED)

N_ENVS = 32          # episodes per update
EPOCHS = 4
MINIBATCH = 256
CLIP = 0.2
LAMBDA = 0.95        # GAE; gamma is 1: the goal is the final fill, however long it takes
LR = 3e-4


class Policy(nn.Module):
    def __init__(self):
        super().__init__()
        self.net = nn.Sequential(nn.Linear(NF, 64), nn.Tanh(), nn.Linear(64, 64), nn.Tanh(), nn.Linear(64, 1))
    def forward(self, f):            # f: [..., NF] -> scores [...]
        return self.net(f).squeeze(-1)


def state_vector(cell):
    """What the value network sees: a 6 x 6 coarse heightmap plus the current and next item."""
    coarse = cell.height.reshape(6, L // 6, 6, W // 6).mean(axis=(1, 3)).ravel() / H
    it = cell.items[cell.t]
    nx = cell.items[cell.t + 1] if cell.t + 1 < len(cell.items) else {"a": 0, "b": 0, "h": 0, "fragile": False}
    return np.concatenate([coarse, [cell.utilization, cell.t / CONVEYOR, it["a"] / L, it["b"] / L, it["h"] / H, float(it["fragile"]),
                                    nx["a"] / L, nx["b"] / L, nx["h"] / H, float(nx["fragile"])]])


policy = Policy()
value = nn.Sequential(nn.Linear(46, 128), nn.Tanh(), nn.Linear(128, 64), nn.Tanh(), nn.Linear(64, 1))
opt_p = torch.optim.Adam(policy.parameters(), lr=LR)
opt_v = torch.optim.Adam(value.parameters(), lr=1e-3)


def greedy(pos, f):
    with torch.no_grad():
        return int(policy(torch.tensor(f, dtype=torch.float32)).argmax())


def evaluate(seqs, pick):
    from env import Cell as C
    return float(np.mean([run(C(s), pick) for s in seqs]))


val_rng = np.random.default_rng(99)
VAL = [sequence(val_rng) for _ in range(200)]
history = []
t0 = time.time()
update = 0
episodes = 0
best_val, best_state = -1, None
print(f"Heuristics on validation: lowest {evaluate(VAL, lowest):.4f}, best fit {evaluate(VAL, bestfit):.4f}", flush=True)

while time.time() - t0 < MINUTES * 60:
    # ---- Collect N_ENVS complete episodes with the current policy ----
    batch = []  # per decision: features, chosen index, old logp, state vector, reward, episode id
    ep_returns = []
    for e in range(N_ENVS):
        cell = Cell(sequence(rng))
        steps = []
        while not cell.done:
            pos, f = cell.candidates()
            if not len(pos):
                cell.divert()
                continue
            sv = state_vector(cell)
            with torch.no_grad():
                logits = policy(torch.tensor(f, dtype=torch.float32))
                dist = torch.distributions.Categorical(logits=logits)
                a = int(dist.sample())
                logp = float(dist.log_prob(torch.tensor(a)))
            r = cell.place(pos[a])
            steps.append([f.astype(np.float32), a, logp, sv.astype(np.float32), r])
        episodes += 1
        ep_returns.append(cell.utilization)
        # GAE with gamma = 1 over the episode's decisions; the value after the last decision is 0.
        if steps:
            with torch.no_grad():
                v = value(torch.tensor(np.stack([s[3] for s in steps]))).squeeze(-1).numpy()
            adv, last = np.zeros(len(steps)), 0.0
            for i in reversed(range(len(steps))):
                nv = v[i + 1] if i + 1 < len(steps) else 0.0
                delta = steps[i][4] * 10 + nv - v[i]   # rewards scaled x10 for the value net
                last = delta + LAMBDA * last
                adv[i] = last
            for i, s in enumerate(steps):
                batch.append((s[0], s[1], s[2], s[3], adv[i], adv[i] + v[i]))

    # ---- PPO update ----
    # The learning rate decays linearly to a tenth over the time budget, to settle the policy.
    frac = min(1.0, (time.time() - t0) / (MINUTES * 60))
    for g in opt_p.param_groups:
        g["lr"] = LR * max(0.1, 1 - frac)
    n = len(batch)
    advs = np.array([b[4] for b in batch])
    advs = (advs - advs.mean()) / (advs.std() + 1e-8)
    for _ in range(EPOCHS):
        perm = rng.permutation(n)
        for s in range(0, n, MINIBATCH):
            idx = perm[s:s + MINIBATCH]
            m = max(len(batch[i][0]) for i in idx)
            F = np.zeros((len(idx), m, NF), dtype=np.float32)
            mask = np.zeros((len(idx), m), dtype=bool)
            for k, i in enumerate(idx):
                F[k, :len(batch[i][0])] = batch[i][0]
                mask[k, :len(batch[i][0])] = True
            logits = policy(torch.tensor(F)).masked_fill(~torch.tensor(mask), -1e9)
            logp_all = torch.log_softmax(logits, dim=1)
            acts = torch.tensor([batch[i][1] for i in idx])
            logp = logp_all.gather(1, acts[:, None]).squeeze(1)
            old = torch.tensor([batch[i][2] for i in idx])
            A = torch.tensor(advs[idx], dtype=torch.float32)
            ratio = torch.exp(logp - old)
            pl = -torch.min(ratio * A, torch.clamp(ratio, 1 - CLIP, 1 + CLIP) * A).mean()
            probs = logp_all.exp() * torch.tensor(mask)
            entropy = -(probs * logp_all.masked_fill(~torch.tensor(mask), 0)).sum(1).mean()
            coef = 0.01 * max(0.0, 1 - (time.time() - t0) / (MINUTES * 60))
            opt_p.zero_grad()
            (pl - coef * entropy).backward()
            nn.utils.clip_grad_norm_(policy.parameters(), 0.5)
            opt_p.step()
            Sv = torch.tensor(np.stack([batch[i][3] for i in idx]))
            ret = torch.tensor([batch[i][5] for i in idx], dtype=torch.float32)
            vl = ((value(Sv).squeeze(-1) - ret) ** 2).mean()
            opt_v.zero_grad()
            vl.backward()
            opt_v.step()
    update += 1
    if update % 10 == 0:
        val = evaluate(VAL, greedy)
        history.append({"update": update, "episodes": episodes, "minutes": round((time.time() - t0) / 60, 2), "train_fill": float(np.mean(ep_returns)), "val_fill": val})
        if val > best_val:
            best_val, best_state = val, {k: v.clone() for k, v in policy.state_dict().items()}
        print(f"update {update} episodes {episodes} {history[-1]['minutes']} min: train {np.mean(ep_returns):.4f} val (greedy) {val:.4f}", flush=True)

policy.load_state_dict(best_state)

# ---- Test on 500 unseen conveyors ----
test_rng = np.random.default_rng(2027)
TEST = [sequence(test_rng) for _ in range(500)]
rand_rng = np.random.default_rng(5)
results = {}
for name, pick in (("Random legal placement", lambda p, f: int(rand_rng.integers(len(p)))), ("Lowest first", lowest), ("Best fit", bestfit), ("Learned policy (PPO)", greedy)):
    fills = [run(Cell(s), pick) for s in TEST]
    results[name] = {"mean": float(np.mean(fills)), "p10": float(np.percentile(fills, 10)), "p90": float(np.percentile(fills, 90)), "fills": [round(x, 5) for x in fills]}
    print(f"{name:26s} {np.mean(fills):.4f}", flush=True)
nn_f, bf_f = np.array(results["Learned policy (PPO)"]["fills"]), np.array(results["Best fit"]["fills"])
wins = float(np.mean(nn_f > bf_f + 1e-9)); ties = float(np.mean(np.abs(nn_f - bf_f) <= 1e-9))
print(f"Learned beats best fit on {wins:.1%} of conveyors, ties {ties:.1%}")

# ---- Export ----
sd = policy.state_dict()
r6 = lambda a: [round(float(v), 7) for v in a]
model = {
    "name": "Box Fit robot packing policy", "version": "1.0.0", "features": json.load(open(os.path.join(HERE, "items.json")))["features"],
    "layers": [{"W": [r6(r) for r in sd["net.0.weight"].tolist()], "b": r6(sd["net.0.bias"]), "act": "tanh"},
               {"W": [r6(r) for r in sd["net.2.weight"].tolist()], "b": r6(sd["net.2.bias"]), "act": "tanh"},
               {"W": [r6(r) for r in sd["net.4.weight"].tolist()], "b": r6(sd["net.4.bias"]), "act": "none"}],
    "trained": {"episodes": episodes, "updates": update, "minutes": round((time.time() - t0) / 60, 1), "algorithm": "PPO"},
    "eval": {k: round(v["mean"], 4) for k, v in results.items()},
}
os.makedirs(os.path.join(ROOT, "docs", "model"), exist_ok=True)
json.dump(model, open(os.path.join(ROOT, "docs", "model", "robot-policy.json"), "w"), separators=(",", ":"))

# Parity: replay a few conveyors with the exported (rounded) weights in float64 NumPy, as the browser will.
Ws = [(np.array(l["W"]), np.array(l["b"]), l["act"]) for l in model["layers"]]
def np_pick(pos, f):
    h = f
    for Wm, b, act in Ws:
        h = h @ Wm.T + b
        if act == "tanh":
            h = np.tanh(h)
    return int(np.argmax(h[:, 0]))
par_rng = np.random.default_rng(31337)
cases = []
for _ in range(5):
    seq = sequence(par_rng)
    c = Cell(seq)
    fill = run(c, np_pick)
    cases.append({"items": [i["id"] for i in seq], "fill": fill, "placed": [list(map(int, p)) for p in c.placed]})
json.dump(cases, open(os.path.join(ROOT, "tests", "fixtures", "robot-policy-parity.json"), "w"))

json.dump({"history": history, "results": {k: {kk: vv for kk, vv in v.items()} for k, v in results.items()},
           "learned_beats_bestfit": wins, "ties": ties, "trained": model["trained"],
           "setup": {"bin": [L, W, H], "conveyor": CONVEYOR, "envs_per_update": N_ENVS, "epochs": EPOCHS, "clip": CLIP, "lambda": LAMBDA, "lr": LR}},
          open(os.path.join(HERE, "report.json"), "w"), indent=1)
# A slim copy for the page: results without per-conveyor lists, and the learning curve.
slim = json.load(open(os.path.join(HERE, "report.json")))
for v in slim["results"].values():
    v.pop("fills", None)
json.dump(slim, open(os.path.join(ROOT, "docs", "model", "robot-report.json"), "w"), separators=(",", ":"))
print("Wrote docs/model/robot-policy.json, docs/model/robot-report.json and training/robot/report.json")
