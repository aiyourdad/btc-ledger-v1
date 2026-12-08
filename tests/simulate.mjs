// Offline replica of the btc-ledger rules over the kit practice dataset,
// used to compare design variants of main.ts on the full window and on
// subwindows (halves and thirds) before anything is submitted. It mirrors
// the ledger: start 1 BTC, orders decided at a close fill at the next
// candle's open with a 0.3% fee, buy/sell sizes are percents of total
// holdings, equity is marked at every close, positions are sold at the
// final close, score = final x (1 - worst drawdown).
//
// Usage: node tests/simulate.mjs <kit-dir> [variant-json]
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const kit = process.argv[2];
const ASSETS = ['ETH', 'SOL', 'RAY'];
const series = {};
for (const a of ASSETS) {
  const raw = gunzipSync(readFileSync(join(kit, 'dataset', 'candles', `${a}.ndjson.gz`))).toString('utf8');
  series[a] = raw.trim().split('\n').map((l) => JSON.parse(l));
}
const btcRaw = gunzipSync(readFileSync(join(kit, 'dataset', 'candles', 'BTC.ndjson.gz'))).toString('utf8');
const btc = btcRaw.trim().split('\n').map((l) => JSON.parse(l));
const steps = series.ETH.length;

const base = {
  window: 6, entryBar: 0.02, hysteresis: 0.03, trail: 0.015,
  buyPct: 35, maxPos: 2, displacedExit: true, latch: true,
  rankLag: 0, simultaneous: false, stopLoss: 0, momExit: null, entryClose: {}, // 0: latest known closes; 1: rank on previous step for all
};
const cfg = { ...base, ...(process.argv[3] ? JSON.parse(process.argv[3]) : {}) };

function run(from, to) {
  // Decision logic identical in shape to main.ts, parameterised by cfg.
  const closes = { ETH: [], SOL: [], RAY: [] };
  const held = { ETH: false, SOL: false, RAY: false };
  const peak = { ETH: 0, SOL: 0, RAY: 0 };
  const latched = { ETH: false, SOL: false, RAY: false };
  let cash = 1; // BTC
  const qty = { ETH: 0, SOL: 0, RAY: 0 };
  let pending = []; // {asset, side, pct} filling at next step open
  let trades = 0;
  let equityPeak = 1;
  let worstDD = 0;
  let everBought = false;

  const price = (a, i, k) => Number(BigInt(series[a][i][k === 'open' ? 'o' : 'c'])) / Number(BigInt(btc[i][k === 'open' ? 'o' : 'c']));
  const totalAt = (i) => cash + ASSETS.reduce((s, a) => s + qty[a] * price(a, i, 'close'), 0);
  const mom = (a) => {
    const c = closes[a];
    return c.length > cfg.window ? c[c.length - 1] / c[c.length - 1 - cfg.window] - 1 : null;
  };
  const ranking = () =>
    ASSETS.map((a) => ({ a, m: mom(a) })).filter((r) => r.m !== null)
      .sort((x, y) => y.m - x.m || (x.a < y.a ? -1 : 1));

  for (let i = from; i < to; i++) {
    // fills at this step's opens, in decision order
    for (const o of pending) {
      const open = price(o.asset, i, 'open');
      const total = cash + ASSETS.reduce((s, a) => s + qty[a] * price(a, i, 'open'), 0);
      if (o.side === 'buy') {
        const spend = Math.min((total * o.pct) / 100, cash);
        if (spend > 0) { qty[o.asset] += (spend * 0.997) / open; cash -= spend; trades++; }
      } else if (qty[o.asset] > 0) {
        const want = (total * o.pct) / 100;
        const sellQty = Math.min(qty[o.asset], want / open);
        cash += sellQty * open * 0.997; qty[o.asset] -= sellQty; trades++;
        if (qty[o.asset] < 1e-15) qty[o.asset] = 0;
      }
    }
    pending = [];
    if (cfg.simultaneous) for (const a of ASSETS) closes[a].push(price(a, i, 'close'));
    // decisions, asset by asset in line order
    for (const a of ASSETS) {
      const close = price(a, i, 'close');
      if (cfg.rankLag === 0 && !cfg.simultaneous) closes[a].push(close);
      const m = mom(a);
      if (m === null) continue;
      if (latched[a] && m < cfg.entryBar) latched[a] = false;
      const isHeld = qty[a] > 0 || pending.some((o) => o.asset === a && o.side === 'buy');
      if (isHeld) {
        if (close > peak[a]) peak[a] = close;
        if (peak[a] > 0 && close <= peak[a] * (1 - cfg.trail)) {
          pending.push({ asset: a, side: 'sell', pct: 100 });
          if (cfg.latch) latched[a] = true;
          continue;
        }
        const ranked = ranking();
        const challenger = ranked.find((r) => r.a !== a && !(qty[r.a] > 0));
        const rolled = m < (cfg.momExit !== null ? cfg.momExit : cfg.entryBar - cfg.hysteresis) || (cfg.stopLoss > 0 && cfg.entryClose[a] && close <= cfg.entryClose[a] * (1 - cfg.stopLoss));
        const displaced = cfg.displacedExit && challenger && challenger.m > cfg.entryBar &&
          challenger.m - m > cfg.hysteresis &&
          !ranked.slice(0, cfg.maxPos).some((r) => r.a === a);
        if (rolled || displaced) pending.push({ asset: a, side: 'sell', pct: 100 });
      } else if (!latched[a] && m > cfg.entryBar) {
        const heldN = ASSETS.filter((x) => qty[x] > 0 || pending.some((o) => o.asset === x && o.side === 'buy')).length;
        if (heldN < cfg.maxPos && ranking().slice(0, cfg.maxPos).some((r) => r.a === a)) {
          pending.push({ asset: a, side: 'buy', pct: cfg.buyPct });
          peak[a] = close; cfg.entryClose[a] = close; everBought = true;
        }
      }
      if (!everBought && i - from >= 240 && i - from < 288) {
        const ranked = ranking();
        if (ranked.length && ranked[0].a === a && !pending.length) {
          pending.push({ asset: a, side: 'buy', pct: 20 }); peak[a] = close; cfg.entryClose[a] = close; everBought = true;
        }
      }
    }
    if (cfg.rankLag === 1) for (const a of ASSETS) closes[a].push(price(a, i, 'close'));
    const eq = totalAt(i);
    if (eq > equityPeak) equityPeak = eq;
    worstDD = Math.max(worstDD, (equityPeak - eq) / equityPeak);
  }
  // final liquidation at last close
  let final = cash;
  for (const a of ASSETS) if (qty[a] > 0) final += qty[a] * price(a, to - 1, 'close') * 0.997;
  if (final > equityPeak) equityPeak = final;
  worstDD = Math.max(worstDD, (equityPeak - final) / equityPeak);
  return { score: final * (1 - worstDD), final, ddPpm: Math.round(worstDD * 1e6), trades };
}

const windows = [['full', 0, steps], ['half1', 0, 144], ['half2', 144, steps],
  ['third1', 0, 96], ['third2', 96, 192], ['third3', 192, steps]];
console.log(JSON.stringify(cfg));
for (const [name, f, t] of windows) {
  const r = run(f, t);
  console.log(name, 'score', r.score.toFixed(4), 'final', r.final.toFixed(4), 'ddPpm', r.ddPpm, 'trades', r.trades);
}
