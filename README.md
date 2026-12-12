# Token Launch Radar

Entry for make.fun's **Build the best token launch radar** (`token-radar-01`).

The program reads the sealed DefiLlama snapshot, ranks the protocols that
record no token yet by an implied launch value, and writes a board, a static
offline dashboard, and the judge's dossier. Protocols whose token already
trades are never ranked — they are the pricing evidence.

## Run

Node 22.18+ (standard library only, no install, no network):

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

In the grader, `main.ts` reads `/input/snapshot.json` and writes `/output`
with no arguments. Two runs on the same snapshot produce identical bytes.

Outputs: `board.json` (ranked rows with farm steps), `data.js` (dashboard
data), `dashboard/` (index.html, app.css, app.js), `screenshots/` (board,
detail, filtered), `dossier.json` (via `vendor/makefun-board.ts`).

## Model — radar-2, peer-calibrated

```
implied value = TVL
  x peer multiple    median mcap/TVL of live protocols in the same category,
                     ratios winsorised to [0.01, 1.5], shrunk toward the
                     global median by n/(n+6), clamped to [0.04, 0.55]
  x size decay       1.15 at $5M TVL falling log-linearly to 0.55 at $5B
  x growth           1 + 0.4 x clamp(change_7d, -60, +120) / 100
  x maturity         0.65 + 0.50 x min(age_days, 1460) / 1460  (unknown: 365d)
  x chain breadth    1 + 0.04 x min(chains - 1, 5)
```

On the sealed snapshot (2026-11-14, 758 protocols) this ranks **192**
pre-token protocols: all **40** watchlist slugs, **18** above-floor finds the
watchlist leaves out (e.g. Sentora Curator, Polymarket International), and
**134** early rows below the $50M floor. 150 wrapped/staked/bridged claims on
tokens that already trade are set aside, and 119 live-token protocols supply
the peer multiples. Every row publishes its full multiplier breakdown, and
each carries a 7-step farm plan with capital, gas and time per step, derived
from its category, chains, TVL and age.

No protocol name is special-cased; the same function scores every row.
Implied values are model estimates, not prices and not a prediction that a
token will launch. Nothing here is financial advice.

## Layout

- `main.ts` — entry point; writes all outputs, checks the board shape
- `lib/model.ts` — snapshot parsing, peer pricing, scoring, farm plans
- `dashboard/` — static page (board, filters, sorting, detail drawer)
- `screenshots/` — 1-board, 2-detail, 3-filtered (1440x1000)
- `vendor/makefun-board.ts` — make.fun's dossier library, as shipped in the kit
- `LICENSE` — MIT
