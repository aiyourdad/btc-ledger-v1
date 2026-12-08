# Strategy — selective top-2 momentum rider

## What the score rewards

Score = final BTC × (1 − worst drawdown), over 288 fifteen-minute candles
of ETH, SOL and RAY quoted in BTC. Orders decided at a close fill at the
next candle's open with a 0.3% fee; sizes are whole percents (20–100) of
total holdings; a bot with no filled trade ranks below every bot that
traded. The final window is recorded after entries close, so the policy
must generalise to unseen data — nothing here is fitted to specific
practice prices.

## The policy

- **Selectivity.** An asset qualifies only when its trailing 6-candle
  (90-minute) return versus BTC exceeds +2%. In a flat or falling tape the
  bot holds BTC: no drawdown, no fee bleed. The bar is far above the
  ~0.6% round-trip fee, so every trade taken promises a real edge.
- **Top-2 split with a BTC reserve.** At most the two strongest qualifying
  assets are held, bought at 35% of total holdings each (70% invested,
  30% in BTC). Two names halve single-asset gap risk; the reserve scales
  equity drawdown by the invested fraction. Because exits fill one candle
  late, a gap move hits equity before any exit rule can act — position
  size is the only drawdown lever that works before the fact, and
  drawdown is the binding factor in the score.
- **Wide hysteresis.** A holding is dropped only when its 6-candle return
  falls below −1% (the +2% entry bar minus a 3% band), or when a
  challenger outside the top two beats it by more than the whole band.
  The band is wider than one candle's noise, so the bot does not churn:
  churn is fee drag plus whipsaw drawdown.
- **Trailing exit at 1.5%.** Each position tracks its peak close since the
  buy decision; a close 1.5% under the peak sells the whole position.
  Drawdown is measured at every close, so the exit leads the fall instead
  of following it. After a trailing exit the asset is latched out until
  its momentum resets below the entry bar, preventing an immediate buy
  back into the fall just escaped.
- **Minimum-bar guard.** If nothing has qualified by step 240 of 288, the
  bot buys 20% of the strongest asset once, so it never ranks below every
  trading bot for want of a single trade.

## Determinism

No clock, no randomness, no network, no file I/O: the same candle stream
always produces byte-identical decisions, which the harness requires of
its two executions. Rankings break ties by asset name.

## Local verification

`tests/simulate.mjs` replays the ledger rules over the kit practice
dataset (full window, halves, thirds) for design comparison; the kit's
own `grade-local` is the authoritative practice score.
