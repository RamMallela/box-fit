# Robot packing policy

A packing robot beside a conveyor has to place each item as it arrives, seeing only the current item and the next one, with no chance to reorder or repack. This is **online 3D bin packing**, the problem behind robotic pick-and-pack and mixed-case palletizing cells. Box Fit's robot learns a placement policy for it with deep reinforcement learning, and it runs live in the browser on the [Robot packing page](https://rammallela.github.io/box-fit/robot.html).

## The cell

- **Carton:** 24 × 18 × 18 in, tracked as a heightmap on a 1-inch grid (what a depth camera above the carton would see).
- **Conveyor:** 60 items per episode, drawn uniformly from the lab's 43-product catalog, about 1.4 cartons' worth in volume, so no policy can place them all. Items rest on their largest face (this-side-up items stay upright) and may turn 90° in plane. Sides are rounded up to whole inches.
- **Rules:** an item must fit inside the carton, rest on at least 75% support, and nothing may be set on a fragile item. An item with no legal spot is diverted to the next station.
- **Score:** how full the carton ends up.

The environment exists twice, in [docs/robot.js](../../docs/robot.js) for the browser and in [env.py](env.py) (NumPy, vectorized) for training. A test replays the same conveyors through both and checks they agree on every candidate and every feature, to 1e-8.

## The policy

Following the candidate-scoring idea of packing configuration trees ([Zhao, Yu and Xu, ICLR 2022](https://mlanthology.org/iclr/2022/zhao2022iclr-learning/)), the action space is the list of **legal** placements, so the robot can never break a rule, even while exploring. Each candidate is described by 24 features: landing height, support, the gap left underneath, contact with walls and neighbours, whether its top ends flush with its neighbours, how uneven the surface becomes, whether the next item could sit right on top, how high the stack gets, and the item and next item's sizes.

A multilayer perceptron (24 → 64 → 64 → 1, tanh) scores every candidate; a softmax over the scores is the policy. A separate value network, used only in training, estimates the final fill from a coarse 6 × 6 heightmap and the two visible items.

**Training:** proximal policy optimization (PPO), 32 complete episodes per update, 4 epochs, clip 0.2, generalized advantage estimation (γ = 1, λ = 0.95), entropy bonus decaying to zero, learning rate 3e-4 decaying to a tenth. The reward for each placement is its volume as a share of the carton, so an episode's return is the final fill. 35.9 minutes on two CPU cores, 19,040 conveyors. The checkpoint with the best fill on 200 validation conveyors is kept.

<img src="learning.png" alt="Validation fill rises from 52% to about 60% over 19,000 training conveyors, passing best fit (56.1%) after about 1,500" width="560">

## Results

Test set: 500 conveyors never seen in training or validation. Dashed lines above are the heuristics on the test set.

| Policy | Average fill | Worst 10% | Best 10% |
|---|---|---|---|
| Random legal placement | 36.4% | 28.3% | 44.2% |
| Lowest first (deepest bottom-left) | 52.7% | 41.7% | 63.4% |
| Best fit (lowest resulting top, then most contact) | 56.1% | 44.9% | 67.3% |
| **Learned policy (PPO)** | **58.8%** | **46.1%** | **70.7%** |

<img src="results.png" alt="Bar chart of average fill: random 36.4%, lowest first 52.7%, best fit 56.1%, learned policy 58.8%" width="600">

The learned policy fills the carton 2.7 points fuller than best fit on average (4.8% more goods per carton) and does better on 66% of individual conveyors. In the browser it's also checked against conveyors from JavaScript's own random generator, which it never trained on.

**What it does differently.** Measured over 100 conveyors, against best fit's choices:

| Average over the chosen placements | Best fit | Learned policy |
|---|---|---|
| Share of the item's edge where its top ends flush with a neighbour | 5.6% | **10.1%** |
| Touching walls (0 to 1: one or both axes) | 0.57 | **0.60** |
| Landing height (share of the carton) | 26.5% | 30.4% |
| Gap left underneath (share of the item's volume) | 11.5% | 13.4% |

Best fit greedily keeps the stack as low as possible. The learned policy accepts placements that are a little higher, and even leave a little more gap underneath, when they build level surfaces against the walls that later items can use. It did not learn to favour spots where the next item could sit right on top, although that feature was available.

The first training run, without the flush, roughness and next-item features, with a constant learning rate and 100 validation conveyors, beat best fit by only 0.9 points. The second run changed all three, so the 2.7 points can't be credited to the features alone.

## Reproduce

```bash
pip install -r training/requirements.txt
python training/robot/ppo.py 35     # minutes; writes docs/model/robot-policy.json and the reports
python training/robot/plot.py       # charts
python training/robot/parity.py     # fixtures for the JavaScript/Python agreement test
```

`items.json` is exported from `docs/robot.js`, so the catalog, carton and feature list always match the browser.

## Limits

- **A grid, not continuous positions.** Items are rounded up to whole inches and placed on a 1-inch grid, which wastes some space; the research versions handle continuous positions.
- **One carton, one item of lookahead, no buffer.** Real cells often have a small buffer to reorder a few items, or several pallets open at once.
- **Stability is a support rule, not physics.** The 75% rule and the fragile rule stand in for a physics check; the pack page's drop test is not run on the robot's cartons.
- **Uniform item mix.** A real conveyor's mix would come from the order stream; retraining on it is one command.
