# Damage-risk model

A small neural network that predicts how much shock each item in a packed carton will take in handling, as a probability distribution. The pack page uses it to price the damage risk of every packaging option in milliseconds and pick the cheapest overall. The training story, with outputs, is in [train.ipynb](train.ipynb).

## Why a model

A packing station chooses for every order: bare, void fill only, breakables wrapped and filled, or full protection (wrap sized by physics, a 1 to 2 in lining on all six sides, then fill). More protection costs materials, packer time and a bigger carton, which pays more postage and runs into the EU's 50% empty-space limit. Less protection risks refunds, reshipping and complaints.

Box Fit's physics simulation can drop-test any packing, but pricing four options that way takes seconds per order. The model is a **surrogate** for the simulation: trained once on simulated shipments, then fast enough to run on every order.

## Data

`scripts/simulate.js` generates it: 5,000 orders from the lab's catalog, weighted toward breakables (35% get an extra breakable item, and a quarter of lines have their fragility class reassigned, so every class appears in every kind of packing). Each order is packed four ways and put through one **randomized** handling sequence: drops from 24 to 36 in (flat), 18 to 30 in (edge) and 12 to 24 in (corner), each after a random turn so any face, edge or corner can take the hit, then 2 s of truck vibration.

That gives 46,110 item rows from 19,955 simulated shipments. Each row has 34 features (the item, its fragility class, its wrap and total cushion, its gap to the carton wall, the static load on its faces, the carton, where the item sits, the weight above it, and the textbook cushioned-impact estimate of its shock) and one target: the log of its peak shock in G.

The shocks come from a cushion-curve model in the simulator. A cushion is a spring whose stiffness depends on its thickness and on the area of the face bearing the impact, so the same cushion is too stiff for a light item with a large face, and bottoms out under a heavy item on a small face. Which face bears the impact depends on how the carton lands.

## Model

A multilayer perceptron, 34 inputs to two hidden layers of 64 (SiLU) to two outputs: the mean μ and spread σ of log peak G. It's trained with the Gaussian negative log-likelihood, so it learns where it is uncertain as well as what to expect. An item's chance of damage is P(G > rating) = 1 − Φ((ln rating − μ) / σ). The export is 61 KB of JSON, run in the browser by [docs/model.js](../docs/model.js) in plain JavaScript; a test checks it matches PyTorch to 1e-4.

## Results

Test set: 7,017 items from 750 orders never seen in training (the split is by order).

| Model | Error in log G (RMSE) | Median error | Log-likelihood (lower is better) | AUC, damage | Brier score |
|---|---|---|---|---|---|
| Physics formula | 0.364 | 27.4% | 0.471 | 0.928 | 0.107 |
| Linear regression | 0.206 | 11.7% | −0.163 | 0.972 | 0.054 |
| Gradient boosting | **0.159** | **8.4%** | −0.414 | 0.984 | 0.042 |
| **Neural network** | 0.164 | 8.5% | **−0.599** | **0.987** | **0.041** |

Gradient boosting is about as accurate on the typical shock. The network wins on everything that depends on the spread: its damage probabilities are the best calibrated, and its 90% intervals contain 89.3% of test outcomes.

<img src="report/calibration.png" alt="Calibration: predicted chance of damage against the share actually damaged, in ten bins, close to the diagonal" width="420">

**Decisions.** For each test order, each policy picks a packing; its cost is shipping and packing plus the damage that actually happened in that packing's simulated shipment (item values, a replacement shipment and an $8 claim). Prices are illustrative.

<img src="report/decisions.png" alt="Cost per order by policy: always bare $103.18, always fill $71.07, always wrap $60.07, always full protection $33.70, physics formula decides $33.46, neural network decides $31.46, hindsight $26.00" width="640">

Deciding with the network costs **$31.46 per order**, 6.7% less than always using full protection ($33.70) and 6.0% less than deciding with the physics formula ($33.46). It uses full protection on 47% of orders, and bare or fill only on 47%. Hindsight, picking the best option knowing the outcome, would cost $26.00: the network captures 29% of the possible savings over always protecting, so there's room left for better models and features.

## Reproduce

```bash
pip install -r training/requirements.txt
node scripts/simulate.js          # about 25 minutes on two cores; writes training/data/drops.csv.gz
node scripts/costs.js             # prices every packing; writes costs.csv.gz and values.csv.gz
python training/train.py          # about 15 s; writes docs/model/risk-model.json and training/report/
python training/report.py         # draws the charts
python training/make_notebook.py  # rebuilds and runs train.ipynb
```

## Limits

- **The ground truth is a simulation**, with illustrative cushion stiffness, fragility ratings and prices. A real system would calibrate the simulator against standard drop tests (such as ISTA procedures) and retrain on real damage claims.
- **One randomized shipment per packing.** The model learns spread across many similar packings, not repeated runs of the same one.
- **Item damage is treated as independent** when combining items into an order's risk.
- **Training orders are weighted toward breakables**, so the damage rates above are higher than a typical order mix would show.
