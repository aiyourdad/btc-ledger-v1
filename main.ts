// BTC Ledger entry: selective top-2 momentum rider with wide hysteresis and a
// per-position trailing exit.
//
// Design, derived from the scoring criteria (score = final BTC x (1 - worst
// drawdown), 0.3% fee per fill, fills at the next candle's open, final window
// is unseen data recorded after entries close):
//
//   * Selectivity first. The bot only rides an asset whose trailing 6-candle
//     (90-minute) return versus BTC clears +2%. In a flat or falling tape it
//     sits in BTC, so drawdown stays near zero and no fees bleed. A trade
//     must promise well over the ~0.6% round-trip fee before it is taken.
//   * Top-2 split with a BTC reserve. At most the two strongest qualifying
//     assets are held, bought at 35% of total holdings each: 70% invested,
//     30% kept in BTC. Splitting across two names halves single-asset gap
//     risk, and the reserve scales the whole equity drawdown down by the
//     invested fraction -- exits fill one candle late, so a gap move hits
//     equity before any trailing exit can act, and position size is the
//     only lever that works before the fact. Drawdown is the binding
//     criterion; sizing is how it is respected.
//   * Wide hysteresis. A held asset is not dropped merely for slipping out
//     of the top two or under the entry bar: it stays until its 6-candle
//     return falls below -1% (entry bar minus a 3% hysteresis band) or a
//     challenger beats it by more than the band. Churn is fee drag plus
//     whipsaw drawdown; the band is deliberately wider than one candle's
//     noise.
//   * Trailing exit at 1.5%. Each position tracks its peak close since the
//     buy decision; a close 1.5% under that peak sells the whole position.
//     Drawdown is measured at every close and fills lag one candle, so the
//     exit has to lead the fall, not follow it. After a trailing exit the
//     asset is latched out until its momentum resets below the entry bar,
//     so the bot cannot immediately buy back the fall it just escaped.
//   * Minimum-bar guard. The rules rank a bot with no filled trade below
//     every bot that traded. If nothing has qualified by step 240 of 288,
//     the bot buys 20% of the strongest asset once, whatever its return.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle per stdin line, one
// decision line back per input line, in lockstep, nothing else on either
// stream. Lines arrive per 15-minute step in ETH, SOL, RAY order, so when
// an asset's line is answered the other assets' same-step closes may not
// have arrived yet; rankings use each asset's latest known close. Orders
// fill at the next candle's open; an order whose asset has no candle at
// the next step is rejected, which the pending-order bookkeeping below
// mirrors. Everything is deterministic: no clock, no randomness, no I/O
// beyond stdin/stdout.

const STEP_MS = 15 * 60_000;
const WINDOW = 6; // candles in the momentum lookback (90 minutes)
const ENTRY_BAR = 0.02; // minimum 6-candle return to enter
const HYSTERESIS = 0.03; // band below the entry bar before a holding is dropped
const TRAIL = 0.015; // trailing exit distance under the position peak close
const BUY_PCT = 35; // percent of total holdings per position (two positions, 30% BTC reserve)
const SELL_PCT = 100; // sell the whole position
const MAX_POSITIONS = 2;
const TOTAL_STEPS = 288;
const FORCE_STEP = 240; // minimum-bar guard deadline
const FORCE_PCT = 20;

const HOLD = { action: 'hold' } as const;

interface AssetState {
  closes: number[]; // recent closes, oldest first, capped
  held: boolean;
  peak: number; // peak close since buy decision (0 when flat)
  latched: boolean; // trailing-exit latch: no re-entry until momentum resets
  pending: { side: 'buy' | 'sell'; t: number } | null;
  lastT: number;
}

const assets = new Map<string, AssetState>();
let stepsSeen = 0;
let lastStepT = -1;
let everBought = false;

function stateFor(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { closes: [], held: false, peak: 0, latched: false, pending: null, lastT: -1 };
    assets.set(asset, s);
  }
  return s;
}

/** Trailing WINDOW-candle return, or null until enough closes are known. */
function momentum(s: AssetState): number | null {
  const n = s.closes.length;
  if (n <= WINDOW) return null;
  const past = s.closes[n - 1 - WINDOW];
  if (!(past > 0)) return null;
  return s.closes[n - 1] / past - 1;
}

/** Assets ranked by momentum, strongest first; ties broken by name. */
function ranking(): { asset: string; mom: number }[] {
  const rows: { asset: string; mom: number }[] = [];
  for (const [asset, s] of assets) {
    const mom = momentum(s);
    if (mom !== null) rows.push({ asset, mom });
  }
  rows.sort((a, b) => b.mom - a.mom || (a.asset < b.asset ? -1 : 1));
  return rows;
}

function heldCount(): number {
  let n = 0;
  for (const s of assets.values()) if (s.held || s.pending?.side === 'buy') n += 1;
  return n;
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, close } = c;
  if (typeof asset !== 'string' || !Number.isSafeInteger(t) || typeof close !== 'string' || !/^[0-9]{1,20}$/.test(close)) {
    return HOLD;
  }
  const closeNum = Number(BigInt(close));
  if (!(closeNum > 0)) return HOLD;

  const s = stateFor(asset);
  const now = t as number;
  if (now !== lastStepT) {
    lastStepT = now;
    stepsSeen += 1;
  }

  // Settle the order decided on this asset's previous line: it filled at
  // this candle's open only when this is the very next step.
  if (s.pending !== null) {
    if (now === s.pending.t + STEP_MS) {
      s.held = s.pending.side === 'buy';
      if (!s.held) s.peak = 0;
    }
    s.pending = null;
  }
  s.lastT = now;
  s.closes.push(closeNum);
  if (s.closes.length > WINDOW + 8) s.closes.splice(0, s.closes.length - (WINDOW + 8));

  const mom = momentum(s);
  if (mom === null) return HOLD;

  // The trailing latch clears once momentum has reset below the entry bar:
  // a later fresh push over the bar is a new setup, not the escaped fall.
  if (s.latched && mom < ENTRY_BAR) s.latched = false;

  if (s.held) {
    if (closeNum > s.peak) s.peak = closeNum;
    // Trailing exit: protect the peak the drawdown factor is measured from.
    if (s.peak > 0 && closeNum <= s.peak * (1 - TRAIL)) {
      s.pending = { side: 'sell', t: now };
      s.latched = true;
      return { action: 'sell', pct: SELL_PCT };
    }
    // Hysteresis exit: momentum has genuinely rolled over, or a challenger
    // is stronger by more than the whole band and a slot swap is worth it.
    const ranked = ranking();
    const challenger = ranked.find((r) => r.asset !== asset && !stateFor(r.asset).held);
    const rolledOver = mom < ENTRY_BAR - HYSTERESIS;
    const displaced =
      challenger !== undefined &&
      challenger.mom > ENTRY_BAR &&
      challenger.mom - mom > HYSTERESIS &&
      !ranked.slice(0, MAX_POSITIONS).some((r) => r.asset === asset);
    if (rolledOver || displaced) {
      s.pending = { side: 'sell', t: now };
      return { action: 'sell', pct: SELL_PCT };
    }
    return HOLD;
  }

  // Flat: enter only a top-2 asset clearing the selectivity bar.
  if (!s.latched && mom > ENTRY_BAR && heldCount() < MAX_POSITIONS) {
    const ranked = ranking();
    if (ranked.slice(0, MAX_POSITIONS).some((r) => r.asset === asset)) {
      s.pending = { side: 'buy', t: now };
      s.peak = closeNum;
      everBought = true;
      return { action: 'buy', pct: BUY_PCT };
    }
    return HOLD;
  }

  // Minimum-bar guard: one small trade beats ranking below every trader.
  if (!everBought && stepsSeen >= FORCE_STEP && stepsSeen < TOTAL_STEPS) {
    const ranked = ranking();
    if (ranked.length > 0 && ranked[0].asset === asset) {
      s.pending = { side: 'buy', t: now };
      s.peak = closeNum;
      everBought = true;
      return { action: 'buy', pct: FORCE_PCT };
    }
  }
  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
