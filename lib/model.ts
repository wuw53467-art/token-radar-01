// Token Launch Radar, model "radar-2" (peer-calibrated).
//
// One sealed snapshot in, one ranked board out. The board ranks protocols that
// record no token yet ("pre-token": no market cap, no CoinGecko id, no symbol
// in DefiLlama's record) by an implied launch value derived only from the
// snapshot's own figures. Protocols whose token already trades are never
// ranked; they are used as pricing evidence and shown separately as "live".
//
//   implied = TVL
//           x peer_multiple   median mcap/TVL of live protocols in the same
//                             category, shrunk toward the global median by
//                             sample size, winsorised, shrunk, clamped to [0.04, 0.55]
//           x size_decay      1.15 at $5M TVL falling log-linearly to 0.55
//                             at $5B: a giant's token is worth proportionally
//                             less of its TVL than a small protocol's
//           x growth_mult     1 + 0.4 x clamp(change_7d, -60, +120) / 100
//           x maturity_mult   0.65 + 0.50 x min(age_days, 1460) / 1460
//                             (age unknown: 365 days)
//           x breadth_mult    1 + 0.04 x min(chains - 1, 5)
//
// No protocol name is special-cased. The same function scores every row, and
// every multiplier is published per row so a reader can audit the ranking.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-2 peer-calibrated';

export const MODEL = {
  peer_shrink_k: 6, // peer median weight n/(n+k) against the global median
  peer_ratio_cap: 1.5, // peer mcap/TVL ratios are winsorised to [0.01, cap]
  peer_min: 0.04,
  peer_max: 0.55,
  size_decay_at_5m: 1.15,
  size_decay_at_5b: 0.55,
  growth_weight: 0.4,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.65,
  maturity_range: 0.5,
  maturity_days: 1460,
  unknown_age_days: 365,
  breadth_per_chain: 0.04,
  breadth_max_chains: 5,
};

/** Categories that are a wrapped/staked/bridged claim on a token that already
 *  trades, not a protocol still waiting to launch its own. */
const DERIVATIVE_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge',
  'Liquid Staking', 'Liquid Restaking', 'Restaked BTC',
  'Stablecoin Wrapper', 'Anchor BTC', 'Decentralized BTC', 'CEX',
]);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const DERIVATIVE_NAME = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_NAME = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** A protocol the board may rank: pre-token and not a derivative product. */
export function isRankable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    !(p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) &&
    !VERSIONED.test(p.name) &&
    !DERIVATIVE_NAME.test(p.name) &&
    !EXCHANGE_NAME.test(p.name)
  );
}

const DAY_MS = 86_400_000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export interface PeerStat {
  category: string;
  live_peers: number;
  median_multiple: number;
  used_multiple: number;
}

/** Category pricing evidence from live protocols: median mcap/TVL per
 *  category, shrunk toward the global median when the sample is thin. */
export function peerStats(snapshot: Snapshot): { globalMedian: number; byCategory: Map<string, PeerStat> } {
  const live = snapshot.protocols.filter((p) => !isPreToken(p) && (p.mcap_usd ?? 0) > 0 && p.tvl_usd > 0);
  // Winsorise: one live peer with a tiny TVL can carry a 100x ratio; it is
  // evidence, but it must not price a whole category by itself.
  const ratio = (p: SnapshotProtocol) => clamp(p.mcap_usd! / p.tvl_usd, 0.01, MODEL.peer_ratio_cap);
  const globalMedian = median(live.map(ratio));
  const groups = new Map<string, number[]>();
  for (const p of live) {
    const cat = p.category ?? 'Uncategorised';
    const arr = groups.get(cat) ?? [];
    arr.push(ratio(p));
    groups.set(cat, arr);
  }
  const byCategory = new Map<string, PeerStat>();
  for (const [category, vals] of groups) {
    const med = median(vals);
    const w = vals.length / (vals.length + MODEL.peer_shrink_k);
    const used = clamp(w * med + (1 - w) * globalMedian, MODEL.peer_min, MODEL.peer_max);
    byCategory.set(category, {
      category,
      live_peers: vals.length,
      median_multiple: round4(med),
      used_multiple: round4(used),
    });
  }
  return { globalMedian, byCategory };
}

export interface ScoreBreakdown {
  peer_multiple: number;
  peer_live_count: number;
  size_decay: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  age_days: number | null;
}

export function scoreProtocol(
  p: SnapshotProtocol,
  asOf: string,
  peers: { globalMedian: number; byCategory: Map<string, PeerStat> },
): { implied: number; breakdown: ScoreBreakdown } {
  const stat = peers.byCategory.get(p.category ?? 'Uncategorised');
  const peerMultiple = stat ? stat.used_multiple : clamp(peers.globalMedian, MODEL.peer_min, MODEL.peer_max);
  const t = clamp((Math.log10(Math.max(p.tvl_usd, 1)) - Math.log10(5e6)) / (Math.log10(5e9) - Math.log10(5e6)), 0, 1);
  const sizeDecay = MODEL.size_decay_at_5m + (MODEL.size_decay_at_5b - MODEL.size_decay_at_5m) * t;
  const growthPct = clamp(p.change_7d ?? 0, MODEL.growth_floor, MODEL.growth_cap);
  const growthMult = 1 + (growthPct / 100) * MODEL.growth_weight;
  const age = ageDays(asOf, p.listed_at);
  const ageForModel = age ?? MODEL.unknown_age_days;
  const maturityMult = MODEL.maturity_floor + (Math.min(ageForModel, MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
  const breadthMult = 1 + MODEL.breadth_per_chain * Math.min(Math.max(p.chains.length - 1, 0), MODEL.breadth_max_chains);
  const implied = Math.max(1, Math.round(p.tvl_usd * peerMultiple * sizeDecay * growthMult * maturityMult * breadthMult));
  return {
    implied,
    breakdown: {
      peer_multiple: round4(peerMultiple),
      peer_live_count: stat ? stat.live_peers : 0,
      size_decay: round4(sizeDecay),
      growth_pct: growthPct,
      growth_multiplier: round4(growthMult),
      maturity_multiplier: round4(maturityMult),
      breadth_multiplier: round4(breadthMult),
      age_days: age,
    },
  };
}

// ---------------------------------------------------------------- farm plans
/** Capital for one qualifying position, scaled to the protocol's size. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1e9) return 250;
  if (p.tvl_usd >= 1e8) return 100;
  if (p.tvl_usd >= 2e7) return 50;
  return 25;
}

/** Typical one-transaction gas on the protocol's first chain, in dollars. */
function gasFor(chain: string): string {
  if (chain === 'Ethereum') return '$4-$15 of gas';
  if (chain === 'Bitcoin') return '$2-$8 of network fees';
  if (chain === 'Solana' || chain === 'Sui' || chain === 'Aptos') return 'under $0.10 of gas';
  if (chain === 'Tron') return 'about $1 of energy/bandwidth';
  return 'under $1 of gas';
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The two core actions for a category: what to do first, then how to deepen it. */
function coreActions(p: SnapshotProtocol, capital: number, chain: string): [string, string] {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('curator'))
    return [
      `Deposit $${capital} of USDC into a ${n} curated vault on ${chain} and keep the vault shares; curators reward depositors who stay through a full vault cycle.`,
      `Add a second, smaller deposit to a different ${n} vault so the wallet shows breadth across curators, not one lucky vault.`,
    ];
  if (c.includes('allocator'))
    return [
      `Allocate $${capital} to a ${n} strategy vault on ${chain} and leave it deployed; allocator points usually accrue per dollar-day.`,
      `Top up or rebalance once after two weeks so the position reads as an active allocator, not a one-off deposit.`,
    ];
  if (c.includes('lend') || c.includes('collateral'))
    return [
      `Supply $${capital} of USDC on ${n} (${chain}) and keep the supply position open; lend-side balances are the classic qualifying signal.`,
      `Borrow a small amount against the collateral and repay it a week later, so both sides of the market record your wallet. Never loop leverage to chase points.`,
    ];
  if (c.includes('cdp'))
    return [
      `Open a ${n} vault on ${chain} with $${capital} of collateral and mint a conservative amount of its stablecoin, keeping the health factor comfortably high.`,
      `Hold or spend the minted stablecoin inside the ecosystem for a few weeks instead of repaying immediately.`,
    ];
  if (c.includes('dex'))
    return [
      `Swap on ${n} (${chain}) in several modest trades across different pairs rather than one large trade.`,
      `Provide $${capital} of liquidity to a main ${n} pool and leave it in place; note impermanent-loss risk on volatile pairs.`,
    ];
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('options'))
    return [
      `Deposit $${capital} of USDC margin on ${n} (${chain}) and open one small, hedged position; volume with real risk is what perps programmes measure.`,
      `Trade on at least three separate days and close positions cleanly. Wash trading and self-matching are the fastest route to exclusion.`,
    ];
  if (c.includes('prediction'))
    return [
      `Fund $${capital} on ${n} (${chain}) and take positions in several different markets, holding some to resolution.`,
      `Provide liquidity to a market if ${n} offers it, and trade again in a later week so activity spans more than one event.`,
    ];
  if (c.includes('rwa'))
    return [
      `Mint or buy $${capital} of ${n}'s yield asset on ${chain} and hold it; RWA distributions, if any, follow holders, not traders.`,
      `Complete any identity or eligibility checks ${n} requires early, so a future claim is not blocked by paperwork.`,
    ];
  if (c.includes('basis'))
    return [
      `Deposit $${capital} into ${n} on ${chain} for its basis/yield position and keep the receipt token in the same wallet.`,
      `Add a second deposit after a funding cycle turns, showing the wallet stayed through a full yield period.`,
    ];
  if (c.includes('yield'))
    return [
      `Deposit $${capital} into a ${n} yield vault on ${chain} and keep the shares for the whole holding window.`,
      `Claim and restake any interim rewards once, so the wallet shows compounding behaviour, not idle parking.`,
    ];
  if (c.includes('insurance'))
    return [
      `Buy $${capital} of cover through ${n} on ${chain} and keep the policy active to expiry.`,
      `If ${n} lets users underwrite or stake behind cover, add a small underwriting position as a second signal.`,
    ];
  if (c.includes('chain'))
    return [
      `Bridge $${capital} onto ${n} and use two or three native apps there; chain-level distributions reward wallets active across the ecosystem.`,
      `Return weekly for a swap, a mint or a vote on ${n} so the wallet's history spans several weeks of blocks.`,
    ];
  if (c.includes('payments') || c.includes('card'))
    return [
      `Route a real payment of about $${capital} through ${n} on ${chain} and keep the receipt; payment networks reward genuine volume.`,
      `Repeat with a second, smaller payment a week later rather than splitting one payment into many.`,
    ];
  if (c.includes('restak') || c.includes('staking'))
    return [
      `Stake $${capital} through ${n} on ${chain} and keep the receipt token; do not sell the receipt before any snapshot window closes.`,
      `Delegate or vote once if ${n} exposes governance, so the wallet is a participant and not only a balance.`,
    ];
  return [
    `Use ${n} on ${chain} as a real user: put $${capital} into its core action (deposit, trade, stake or lend) and keep the position open.`,
    `Repeat the core action in a later week at a different size, so the wallet shows a pattern of use rather than a single qualifying click.`,
  ];
}

/** Seven concrete steps, each with cost and time, derived from the record. */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const capital = capitalFor(p);
  const gas = gasFor(chain);
  const hold = holdDaysFor(age);
  const [first, second] = coreActions(p, capital, chain);
  const steps = [
    `Set up one dedicated farming wallet, fund it with $${capital} plus gas money, and keep the seed phrase offline. Cost: ${gas} to fund. Time: 10 minutes.`,
    `Reach ${p.name} only from its official site or official social links and check the URL character by character before connecting. Cost: $0. Time: 5 minutes.`,
    `${first} Cost: $${capital} of capital plus ${gas}. Time: 15 minutes to set up.`,
    `${second} Cost: ${gas} plus any added capital. Time: 10 minutes.`,
    `Hold the position at least ${hold} days and make one small qualifying action each week, so activity spans several snapshots. Cost: ${gas} per week. Time: 10 minutes a week.`,
    `Check ${p.name}'s official points or rewards page weekly and opt in if a programme exists; never pay anyone to claim or buy a token using its name before an official contract address is published. Cost: $0. Time: 5 minutes a week.`,
    `Keep a farm log: wallet, dates, amounts and transaction hashes for ${p.name}, so you can prove activity, repeat the position or unwind it. Cost: $0. Time: 5 minutes.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

// ------------------------------------------------------------------- board
export type Tier = 'watchlist' | 'above-floor' | 'early';

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tier: Tier;
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  token_status: 'pre-token';
  implied_value_usd: number;
  implied_multiple: number;
  model: ScoreBreakdown;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: typeof MODEL;
  global_peer_median: number;
  peers: PeerStat[];
  counts: { protocols: number; watchlist: number; board: number; early: number; above_floor: number; live_shown: number; live_total: number; set_aside: number };
  rows: BoardRow[];
  live: LiveRow[];
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const peers = peerStats(snapshot);
  const watch = new Set(snapshot.watchlist);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, { p: SnapshotProtocol; tier: Tier }>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p) chosen.set(slug, { p, tier: 'watchlist' });
  }
  let setAside = 0;
  for (const p of snapshot.protocols) {
    if (chosen.has(p.slug)) continue;
    if (isRankable(p)) {
      chosen.set(p.slug, { p, tier: p.tvl_usd >= snapshot.floor_usd ? 'above-floor' : 'early' });
    } else if (isPreToken(p)) {
      setAside++;
    }
  }
  const scored = [...chosen.values()].map(({ p, tier }) => {
    const { implied, breakdown } = scoreProtocol(p, snapshot.as_of, peers);
    return { p, tier, implied, breakdown };
  });
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));
  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tier: s.tier,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.breakdown.age_days,
    token_status: 'pre-token',
    implied_value_usd: s.implied,
    implied_multiple: round4(s.implied / s.p.tvl_usd),
    model: s.breakdown,
    farm_steps: farmSteps(s.p, s.breakdown.age_days),
  }));
  const liveAll = snapshot.protocols
    .filter((p) => !isPreToken(p) && (p.mcap_usd ?? 0) > 0 && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || (a.slug < b.slug ? -1 : 1));
  const live: LiveRow[] = liveAll.slice(0, 24).map((p) => ({
    slug: p.slug,
    name: p.name,
    symbol: p.symbol,
    category: p.category,
    tvl_usd: p.tvl_usd,
    mcap_usd: p.mcap_usd!,
    multiple: round4(p.mcap_usd! / p.tvl_usd),
    change_7d: p.change_7d,
  }));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model: MODEL,
    global_peer_median: round4(peers.globalMedian),
    peers: [...peers.byCategory.values()].sort((a, b) => b.live_peers - a.live_peers || (a.category < b.category ? -1 : 1)),
    counts: {
      protocols: snapshot.protocols.length,
      watchlist: snapshot.watchlist.length,
      board: board.length,
      early: board.filter((r) => r.tier === 'early').length,
      above_floor: board.filter((r) => r.tier === 'above-floor').length,
      live_shown: live.length,
      live_total: liveAll.length,
      set_aside: setAside,
    },
    rows: board,
    live,
  };
  return { board, radar };
}

/** Why a board would be refused, or null. Mirrors the published gate shape. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'duplicate slug';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `unknown slug ${r.slug}`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length) return `misses watchlist: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `rank ${i + 1} is ${r.rank}`;
    if (i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd) return `value rises at rank ${r.rank}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `bad value at ${r.slug}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm steps count at ${r.slug}`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `farm step length at ${r.slug}: ${s.trim().length}`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'all values equal';
  return null;
}

export class SnapshotError extends Error {}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not an object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || typeof o.source !== 'string' || typeof o.floor_usd !== 'number')
    throw new SnapshotError('snapshot.json lacks as_of, source or floor_usd');
  if (!Array.isArray(o.protocols) || !Array.isArray(o.watchlist)) throw new SnapshotError('snapshot.json lacks protocols or watchlist');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null) throw new SnapshotError(`protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number')
      throw new SnapshotError(`protocol ${i} lacks slug, name or tvl_usd`);
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist.filter((s): s is string => typeof s === 'string'),
  };
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
