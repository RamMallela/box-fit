# Box Fit

[![Tests](https://github.com/RamMallela/box-fit/actions/workflows/test.yml/badge.svg)](https://github.com/RamMallela/box-fit/actions/workflows/test.yml)

<a href="https://rammallela.github.io/box-fit/"><img src="assets/hero.jpg" alt="The Pack an order page: a yoga gift order in a 16 by 16 by 16 carton, the framed print wrapped, a cushioned lining on all six sides and air pillows on top, with the order on the left and the result on the right: billed as 30 lb, 85% empty space, and Auto packing, where the damage-risk model picks full protection" width="100%"></a>

Packaging decisions sit where three real pressures meet: carriers bill by size, not just weight; regulators are capping empty space (the EU's packaging regulation limits e-commerce parcels to [50% empty space from 2030](https://eur-lex.europa.eu/EN/legal-content/summary/packaging-and-packaging-waste-from-2026.html)); and anything packed too loosely breaks in transit. Box Fit works on all three, in the browser:

Four pages, one per tab on the site:

- **[Pack an order](https://rammallela.github.io/box-fit/):** the smallest carton for one order, in 3D, and the search that finds it. On the same page:
  - **Protective packaging:** wrap, lining and fill for each item by how fragile it is, following carrier guidance, packed at their real thickness.
  - **Packaging decision:** a neural network, trained in PyTorch on 20,000 simulated shipments, predicts each item's damage risk in every packing option, so the page picks the cheapest in shipping, materials and expected damage together. It runs in the browser.
  - **Drop test:** drop and shake the packed carton in a physics simulation and see what breaks.
- **[Carton lab](https://rammallela.github.io/box-fit/lab.html):** which carton sizes a warehouse should stock, by packing 10,000 orders (generated, or your own history as CSV) against 30 sizes and choosing the cheapest set, optionally only sizes that meet the EU limit.
- **[Robot packing](https://rammallela.github.io/box-fit/robot.html):** items arrive on a conveyor one at a time, and a robot must place each before it sees the rest. Its policy was trained with deep reinforcement learning (PPO) and beats the standard heuristics. Watch it, or try to beat it yourself.
- **[Trailer loading](https://rammallela.github.io/box-fit/trailer.html):** a trailer for a multi-stop route, with stops in delivery order, safe stacking, balanced sides, and axle weights legal on every leg. Pick the trailer, tractor, fuel and rules (US, California, Canada or your own limits), and build your own load on the page or bring it as CSV.

No install, no sign-up, no server: everything runs in your browser.

## Pack an order

**[The smallest carton that still arrives in one piece.](https://rammallela.github.io/box-fit/)** Pick an order, and the page packs it in 3D, cushions it as much as the damage-risk model says it's worth, and drop-tests it.

<img src="assets/demo-pack.gif" alt="Watching the search on the yoga gift order, packed bare: six smaller cartons are ruled out, a sorting rule packs 81% of it into a 14 by 10 by 6, then everything fits in a 12 by 10 by 8" width="720">

Carriers bill the larger of an order's actual weight and its carton's **dimensional weight** (length × width × height ÷ 139), so a carton that's too big pays to ship air. The yoga gift order above is 4.6 lb of goods:

| Strategy | Carton | Billed as |
|---|---|---|
| Search | 12 × 10 × 8 | 7 lb |
| Pick order (as items come off the cart) | 12 × 12 × 12 | 13 lb |
| Largest first | 18 × 14 × 10 | 19 lb |

Largest first places the fragile framed print where nothing can stack on it and runs out of room. Search finds an order that leaves the print for last. (These are bare packings: switch Packing to Bare on the page to see them. Protection, below, changes the carton.)

**What it handles:** rotations, this-side-up items (spin, never tip), fragile items (nothing on top), crush protection (nothing rests on an item under half its weight), 75% base support, a 50 lb carton limit, and orders that need splitting across cartons. Each result shows the center of gravity and whether the carton is **provably** the smallest possible.

### Protective packaging

Real packing stations don't just stuff the gaps with air pillows. They protect each item according to how fragile it is, keep the goods off the carton walls on every side, and then fill what's left so nothing shifts. Carriers write their guidance in those terms: UPS asks for [at least 2 in of cushioning between the contents and the outer box](https://www.ups.com/packaging), and FedEx asks for [fragile products to be wrapped individually, then empty spaces filled](https://www.fedex.com/en-ag/small-and-medium-business/peer-insights/packaging-tips/packing-breakables.html).

Box Fit plans protection the same way, per item. Mark each item Sturdy, Delicate or Fragile (click its tag), and it gets:

| Fragility | Survives up to | Own wrap | Lining on all six sides | Void fill |
|---|---|---|---|---|
| Sturdy: books, apparel, sealed goods | 150 G | none | none | crumpled kraft paper |
| Delicate: electronics, boxed ceramics | 70 G | 1/2 in bubble | 1 in | air pillows |
| Fragile: glass, framed art | 40 G | 1 in bubble | 2 in | air pillows |

Those are the minimums; the thickness actually comes from the physics. An item's cushion (its own wrap plus the lining) has to keep the expected shock of a 30 in drop under its rating, with a 25% margin for anything breakable, using the cushioned-impact model below. The lining is shared, so it's set by the most fragile item in the order, and sturdy items ride on it too.

Protection takes room, so items are packed at their wrapped sizes, inside the lining. That's where the trade-off gets real:

| Wine and glasses | Carton | Billed as | Empty space | Drop test |
|---|---|---|---|---|
| Bare | 12 × 12 × 12 | 13 lb | 44% | all 6 glass items damaged |
| Protected | 24 × 18 × 18 | 56 lb | 88% | everything survives |

Protection quadruples the billed weight, and because wrap, lining and fill all count as empty space under the EU rule, it pushes the parcel far past the 50% limit. That gap is exactly why molded inserts, right-sized protective cartons and better fragility data are worth money, and it's what the packaging decision, next, works on.

### Packaging decision

Protection isn't free, and neither is damage. Every order can go out four ways: **bare**, with **void fill** only, with breakables **wrapped** and then filled, or with **full protection**. The page packs the order all four ways and prices each one:

- **Shipping:** postage on billable weight, plus the carton's board.
- **Packing:** fill, bubble wrap and lining materials, plus packer time.
- **Expected damage:** each item's probability of damage times its retail value, plus the chance anything breaks times a replacement shipment and an $8 claim.

The damage probabilities come from a **neural network trained on simulated shipments**. Drop-testing four packings in the physics engine takes seconds; the network prices all four in milliseconds, which is what a packing station needs. For each item it predicts a distribution of peak shock, not one number, because handling varies: the same carton can land flat or on a corner. In **Auto**, the page picks the option with the lowest expected total; you can also force any option, or require the EU's 50% limit.

<img src="assets/decision.png" alt="The packaging decision for a coffee order: bare, fill only and wrap and fill in a 12 by 12 by 12 carton with 100%, 100% and 77% damage risk; full protection in a 16 by 16 by 16 at 0% risk and $43.45 expected per order, recommended; Check with physics shows 8 of 8, 8 of 8, 8 of 8 and 0 of 8 simulated shipments damaged" width="760">

**Check with physics** runs eight randomized shipments of every option through the real simulation, so you can see whether the model's risk holds up for the order in front of you.

What the model picks depends on the order: full protection for glassware and kitchenware, wrap and fill for books with a reading light or a desk setup, and bare for running gear, where nothing can break.

**How good is it?** On 7,017 test items from orders it never saw:

| | Physics formula | Linear regression | Gradient boosting | **Neural network** |
|---|---|---|---|---|
| Median error in peak shock | 27.4% | 11.7% | 8.4% | 8.5% |
| Damage AUC | 0.928 | 0.972 | 0.984 | **0.987** |
| Brier score (lower is better) | 0.107 | 0.054 | 0.042 | **0.041** |
| Cost per order when it decides | $33.46 | $33.41 | $31.77 | **$31.46** |

Deciding with the network costs 6.7% less per order than always using full protection ($33.70), and its damage probabilities are calibrated: items it gives a 30% chance break about 30% of the time. The training data, the cushion-curve physics behind it, the baselines and the limits are in **[training/](training/README.md)**, with a [notebook](training/train.ipynb) you can read on GitHub.

### Drop test

<img src="assets/demo-drop.gif" alt="A protected carton of wine glasses, each wrapped in bubble wrap inside a cushioned lining with air pillows, dropped flat, on an edge and on a corner, then vibrated: everything survives" width="640">

A smaller carton is cheaper, but does the order arrive in one piece? The drop test runs the packed carton through a sequence like parcel-shipping tests use: a flat drop from 30 in, an edge drop from 24 in, a corner drop from 18 in, then 2 s on a vibrating truck bed. A physics engine ([cannon-es](https://github.com/pmndrs/cannon-es)) simulates the carton and every item as rigid bodies.

Each item is damaged if its peak shock beats its **fragility rating**, the measure packaging engineers use: 40 G for fragile items, 70 G for delicate ones, 150 G for rugged everyday goods. Peak shock follows a **cushion curve**: a cushion acts as a spring whose stiffness depends on its thickness and on the area of the face that takes the impact, so the same cushion is too stiff for a light item with a big face and bottoms out under a heavy item on a small one. The item's change in speed in each impact comes from the simulation.

The page runs the packing in use and a bare packing, each in its own carton, and you can watch either:

| Wine and glasses | Bare, 12 × 12 × 12 | Full protection, 24 × 18 × 18 |
|---|---|---|
| Wine glasses (fragile, 40 G) | 88–96 G, all 4 damaged | 26–30 G, all survive |
| Wine bottles (fragile, 40 G) | 88–92 G, both damaged | 15–17 G, both survive |
| Corkscrew (sturdy, 150 G) | 91 G, survives | 23 G, survives |

The heavy bottles take the least shock once protected: they settle into their cushioning, where the light glasses find the same cushion stiffer. A protected packing is simulated inside its lining, and filled space keeps items from moving. Every sample order survives the full sequence when protected; a test checks it.

## Carton lab

**[Which carton sizes should a warehouse stock?](https://rammallela.github.io/box-fit/lab.html)**

<img src="assets/demo-lab.gif" alt="Moving the number of stocked sizes from 8 down to 3 and up to 12: cost per order falls from $18.78 to $14.05" width="760">

Stocking more carton sizes costs shelf space and slows packers down; stocking too few means shipping air. Packing 10,000 generated orders against 30 stock sizes, with postage, cardboard and void fill priced in:

| Sizes stocked | Cost per order | vs. 14 standard sizes |
|---|---|---|
| Best 4 | $16.88 | +15.1% |
| Best 6 | $15.49 | +5.6% |
| **Best 8** | **$14.67** | **same cost with 6 fewer sizes** |
| Best 10 | $14.27 | −2.7% |
| Best 12 | $14.05 | −4.2% |
| All 30 (floor) | $13.63 | −7.1% |

Eight well-chosen sizes do the job of the usual fourteen, and twelve save 4.2%: $0.62 an order, or about $62,000 per 100,000 orders at these prices. The cheapest set doesn't have the fullest cartons: carriers round billed weight up to whole pounds, so filling a carton isn't the same as minimizing what it costs to ship.

You can change the number of orders, generate a new order history, or change the prices and watch the answer move.

**Your own orders:** upload an order history as CSV (order_id, item, length_in, width_in, height_in, weight_lb, quantity, and optionally upright and fragile) and the lab runs on it instead of generated orders. It's read in your browser, never uploaded; bad rows are reported by line, and orders that no carton can hold are counted and left out.

**Must meet the EU limit** makes the optimizer prefer, for every order, a carton within the 50% empty-space limit wherever any stock size allows one. It also shows how far that can go: at 8 sizes, compliance rises from 37% to 44% of orders for $0.80 more per order, and no assortment of these 30 sizes can get past about 53%, because small single-item orders have no compliant carton at all. That's the real-world case for mailers and made-to-measure boxes.

## Robot packing

**[A packing robot that learned its own rules.](https://rammallela.github.io/box-fit/robot.html)**

<img src="assets/demo-robot.gif" alt="A gantry robot picks items off a conveyor and packs them into a carton, beside a second carton packed by the best-fit heuristic; the learned policy finishes at 62% full against 60%" width="720">

A packing robot beside a conveyor sees the current item and the next one, and must place each item before it sees the rest: no reordering, no repacking. This is **online 3D bin packing**, the problem behind robotic pick-and-pack and mixed-case palletizing (see [Zhao et al., AAAI 2021](https://doi.org/10.1609/aaai.v35i1.16155)). The carton is a heightmap on a 1-inch grid, like a depth camera's view; every placement must sit on 75% support, keep this-side-up items upright, and put nothing on a fragile item. An item with no legal spot is diverted.

The robot's policy scores every **legal** placement with a small neural network, following the candidate-scoring approach of [packing configuration trees](https://mlanthology.org/iclr/2022/zhao2022iclr-learning/) (Zhao, Yu and Xu, ICLR 2022), so it can never break a rule, even while learning. It was trained with **proximal policy optimization (PPO)** in PyTorch on 19,000 simulated conveyors, in 36 minutes on two CPU cores, and runs in the browser in plain JavaScript.

| On 500 unseen 60-item conveyors | Average fill |
|---|---|
| Random legal placement | 36.4% |
| Lowest first (deepest bottom-left) | 52.7% |
| Best fit (lowest resulting top) | 56.1% |
| **Learned policy (PPO)** | **58.8%** |

That's 4.8% more goods per carton than the best heuristic, and better on 66% of individual conveyors. Measured against best fit's choices, it builds level surfaces: its items end flush with a neighbour almost twice as often, even when that means landing a little higher. The details, training curve and limits are in **[training/robot/](training/robot/README.md)**.

**Beat the algorithm:** in "Your turn" you pack the same conveyor as the robot, aiming on a top-down heightmap, while it packs its own carton beside yours. Add `?seed=36` to the page's address to replay a particular conveyor.

## Trailer loading

**[A trailer that stays legal at every stop.](https://rammallela.github.io/box-fit/trailer.html)**

<img src="assets/demo-trailer.gif" alt="A tractor and 53 ft trailer: pallets for four stops load nose first, then come off stop by stop while the axle scale updates; legal on every leg" width="720">

A planner loading a trailer for several stores works to rules that interact:

- **Stops:** the last stop goes in first, at the nose, so each stop's pallets come off at the doors without moving anyone else's.
- **Floor and stacking:** 48 × 40 in pallets go two across, 15 rows. A pallet carries another only if it's stackable, the pair clears the 108 in roof, and the top one is lighter.
- **Axles:** federal limits on the Interstate System are [34,000 lb per tandem and 80,000 lb gross](https://www.ecfr.gov/current/title-23/chapter-I/subchapter-G/part-658/section-658.17); a tractor's steer axle is usually rated 12,000 lb. Sliding the trailer tandems back shifts weight onto the tractor's drives, and how far back they can go is capped, at 40 ft from kingpin to rear axle in California.
- **Bridge Formula:** on US roads, any group of axles is also limited by [W = 500 (LN/(N − 1) + 12N + 36)](https://ops.fhwa.dot.gov/freight/publications/brdg_frm_wghts/), where L is the distance between its outer axles in feet. On a long rig it never binds; on a day cab pulling a 48 ft trailer with the tandems forward, it lowers the gross below 80,000 lb and the drive and trailer tandems together below 68,000 lb.
- **Every leg:** weight comes off at each stop, so axle loads change during the route. Unloading at the doors moves the remaining weight's balance forward, and the drives can get *heavier* after a delivery.

Box Fit plans the load with the standard lever model of axle weights. For every slider hole and every position of the load, it checks every axle on every leg, then keeps the plan that's legal throughout, tight against the nose if possible, with the most headroom on the busiest axle. Pallets go left or right to keep the running totals level.

| Sample | Pallets | Loaded as listed | Optimized |
|---|---|---|---|
| Grocery, 4 stops | 28, 40,550 lb | trailer tandem 178 lb over | legal; tandems at 40 ft 6 in (39 ft under the California rule) |
| Beverages, heavy | 22, 44,320 lb | drives 1,912 lb over | legal; tandems forward to 36 ft, 18 in gap at the nose |
| Building supplies | 14, 37,500 lb | drives 3,887 lb over | legal; dense pallets moved 102 in back over the tandems |
| Retail, 6 stops | 36, 24,530 lb | legal | legal; 6 pairs stacked to fit 15 rows |

Every optimized plan is balanced side to side within 20 lb. "Loaded as listed" means the manifest's order with the tandems in the middle of the slider, as a driver might find them. The table is for the default rig: a 53 ft dry van behind a sleeper tractor with full tanks, under US rules.

**Make it yours.** Under *Truck and rules*:

| Choice | Options | What it changes |
|---|---|---|
| Trailer | 53 ft dry van, 48 ft dry van, 53 ft reefer | inside length (15 or 14 rows), roof height for stacking (108 or 104 in), tare and where it sits, slider range |
| Tractor | sleeper cab, day cab | empty axle weights, wheelbase (and so the Bridge Formula), fuel capacity |
| Fuel | 0 to 100% | 7.1 lb a gallon, split between steer and drives |
| Rules | US (most states), California, Canada interprovincial, your own | axle and gross limits, the kingpin-to-rear-axle cap, the Bridge Formula |

Canada's limits come from the [federal-provincial Memorandum of Understanding](https://ontruck.org/wp-content/uploads/MOU_public.pdf): 5,500 kg on the steer axle, 17,000 kg per tandem and 39,500 kg gross for a five-axle tractor semitrailer. *Build your own* edits the load stop by stop: add pallets of a kind of freight, change any weight, height or stackability, add or remove stops, and the plan updates as you type. A load you build downloads as CSV, and a CSV you upload (stop, pallet_id, weight_lb, height_in, stackable, description) opens in the same editor; bad rows are reported by line.

## How it works

**Packing.** Each item goes into the lowest, rear-most, left-most open corner where it fits and obeys the rules (a simplified version of [extreme points](https://doi.org/10.1287/ijoc.1070.0250), Crainic, Perboli and Tadei, 2008). Strategies differ in the order items are placed:

1. **Rule out what can't work.** Cartons with too little volume, too short for any item, or an order over 50 lb are skipped. The smallest survivor is the **floor**: when Search's carton is the floor, no smaller carton can work.
2. **Try five sorting rules**: biggest volume, heaviest, widest base, longest side, as listed.
3. **Search.** If none fits, run simulated annealing over the item order: swap or move items, keep changes that pack more volume, and sometimes accept a worse order to escape dead ends. Every improvement is recorded so you can watch it.
4. **Split** an order no single carton holds: fill the largest carton, shrink it to the smallest that still fits, repeat.

**Choosing sizes.** Picking k sizes so each order ships in its cheapest stocked carton is the **p-median problem**, the same structure as facility location. The lab builds a fit and cost matrix for every order and size in a web worker (a size that dominates one that fits is known to fit without repacking), then solves it with greedy construction plus swap improvement ([Teitz and Bart, 1968](https://doi.org/10.1287/opre.16.5.955)).

## Results

`npm run benchmark` reproduces every number here.

| | |
|---|---|
| Search vs. largest first, 1,000 generated orders | smaller carton in 6.6% of orders, 5% less carton volume on average |
| Search vs. pick order | 15% less carton volume on average |
| Search's carton provably the smallest possible | 81.4% of orders |
| Greedy plus swap vs. brute force (every set of 2 and 3 sizes) | identical in every test case |
| 10,000 orders × 30 sizes, packed and optimized for k = 1 to 12 | about 2.3 s |

## Tests

`npm test` runs 100 tests with Node's built-in runner, and GitHub Actions runs them on every push. Among them:

- every packing of 400 generated orders, with all three strategies, obeys every rule: no overlaps, nothing outside the carton, no item resized or tipped, 75% support, nothing on fragile items, no crushing, 50 lb limit
- Search never needs a bigger carton than either simple strategy
- everything below the floor fails a necessary check, so "provably smallest" is true
- split orders keep every item and respect the weight limit
- the assortment optimizer matches brute force; more sizes never cost more; nothing beats the floor
- order generation is repeatable from its seed
- the search replay keeps every item's name and flags, so "Watch the search" can label what it shows
- trailer loading: axle loads add up to the gross; sliding the tandems moves weight the right way; every pallet is loaded exactly once, stops are in delivery order, stacks obey the rules; every optimized sample is legal on every leg and never worse than as listed, on every trailer, tractor and rule set; the California rule and your own limits cap the slider; the Bridge Formula matches the FHWA's worked examples and binds on a day cab with a 48 ft trailer; burning fuel lightens only the tractor; the reefer's lower roof limits stacking; overfull and too-tall loads are reported, not forced
- CSV: quoted fields, embedded commas and line breaks, byte-order marks; manifests and order histories round-trip, and bad rows are reported by line
- robot packing: the JavaScript and Python environments agree on every candidate and feature; the learned policy replays exactly as in Python and beats best fit on conveyors from JavaScript's own generator; every candidate obeys the support, fragile and size rules; diverted items keep the conveyor moving
- decision model: browser inference matches PyTorch to 1e-4; the shipped model's features match the browser's; feature rows are complete and finite for every option; decisions pick the lowest expected cost; must-comply mode stays within the EU limit whenever an option can; cushion curves are stiff for light items and bottom out for heavy ones; randomized handling is repeatable from its seed
- protection: each class's plan keeps the design drop under its rating; more fragile never means less cushion; protected items stay inside the lining without overlapping; only products count as filled space; protected glassware that breaks bare survives the drop test, and so does every sample order
- drop test: bare glass breaks and cushioned glass survives; sturdy items survive what breaks glass; void fill lowers every item's peak; a completely full carton gets no benefit from fill; no item ever leaves the carton; results are deterministic

## Run it locally

You need [Node.js](https://nodejs.org) 22 or newer for the tests. The site is plain HTML and JavaScript, with three.js for 3D and cannon-es for physics.

```bash
npm install              # installs the physics engine for the tests
npm test                 # 100 tests
npm run benchmark        # reproduce the numbers above
cd docs && python -m http.server 8000   # then open http://localhost:8000
```

## Limitations

- **Made-up data.** Products, orders and prices are invented for illustration. Postage is a simple per-pound rate, not any carrier's rate card or zones.
- **Rectangular items only**, aligned with the carton walls; soft goods don't compress.
- **A heuristic, not a proof**, except where it says so: packing is NP-hard. When Search's carton is above the floor, a smaller one might still work.
- **Trailer weights are a model.** Tare weights, wheelbases and fuel tanks are typical values for each kind of equipment, not any particular truck's. The Bridge Formula is checked for the whole rig and for the drive and trailer tandems together; state-specific exceptions and permits aren't modeled. Real loads go over a certified scale.
- **The robot packs on a 1-inch grid**, with one item of lookahead and no buffer, and its stability rule is a support threshold rather than physics. See [training/robot/](training/robot/README.md).
- **The damage-risk model learns from the simulation**, so it inherits the simulation's assumptions. See [training/](training/README.md) for its limits.
- **The drop test is a model, not a lab test.** Items are rigid boxes; wrap, lining and fill are modeled as each item's cushion stiffness and as drag, not as individual bubbles and pillows; cushion stiffness and fragility ratings are typical values, not measured ones. Real packaging engineers use measured cushion curves and test to standards such as ISTA.
- **The lab tests fits with the five sorting rules, not the full search**, to stay fast, so a few orders land in a slightly larger carton than the pack page would choose.

## Roadmap

- [x] **Drop test:** physics simulation of drops and truck vibration, with fragility ratings and void fill
- [x] **Protective packaging:** wrap, lining and fill planned per item from its fragility, packed at real thickness
- [x] **Packaging decision model:** a neural network, trained in PyTorch on simulated drop tests, that prices each packing's damage risk and picks the cheapest overall; EU compliance in the lab
- [x] **Robot packing:** items arrive on a conveyor one at a time; a deep reinforcement learning agent places them, against the heuristics and against you
- [x] **Trailer loading:** pallets in a truck, loaded by delivery stop under axle weight limits, legal on every leg
- [x] Upload your own order history (CSV) to the lab, and your own manifest to trailer loading

## Layout

```
docs/packer.js       packing engine: rules, strategies, search, split (no dependencies)
docs/lab.js          order generator, cost model, p-median optimizer
docs/lab-worker.js   runs the lab off the main thread
docs/protection.js   protection planner: fragility classes, packaging options, cushions, protected packing
docs/features.js     the model's 34 features for each packed item (shared with training)
docs/model.js        runs the trained network in the browser
docs/model/          the exported network (JSON)
docs/decide.js       cost model and the packaging decision
docs/robot.js        robot packing cell: heightmap, legal placements, heuristics, learned policy
docs/robot-app.js    Robot packing page: watch mode and Beat the algorithm
docs/trailer.js      trailer loading: equipment and rules, axle model, Bridge Formula, stacking, stop order, slider and load position search
docs/trailer-app.js  Trailer loading page
docs/csv.js          CSV reader and writer (uploads and templates)
docs/droptest.js     drop test physics and damage model (cannon-es)
docs/drop-worker.js  runs the drop test off the main thread
docs/viewer.js       3D carton viewer and drop playback (three.js)
docs/app.js          Pack an order page
docs/lab-app.js      Carton lab page and its charts
tests/               node:test suites
scripts/benchmark.js reproduces the README's numbers
scripts/simulate.js  generates the model's training data (worker threads, physics)
scripts/costs.js     prices every training packing, to judge the model's decisions
training/            damage-risk model: training script, notebook, report and model card
training/robot/      robot policy: environment, PPO trainer, report and model card
```

Built by [Ram Mallela](https://github.com/RamMallela). MIT licensed.
