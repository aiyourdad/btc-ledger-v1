# btc-ledger-v1

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/aiyourdad/btc-ledger-v1/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/aiyourdad/btc-ledger-v1/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Selective top-2 momentum rider for the BTC Ledger bounty: it rides ETH, SOL
and RAY against BTC only when 90-minute momentum clears +2%, holds at most
two names at 35% of holdings each with a 30% BTC reserve, exits on a wide
3% hysteresis band or a 1.5% trailing stop, and otherwise sits in BTC so
drawdown and fees stay near zero. See STRATEGY.md for the full rationale.

## Run it

```sh
node main.ts
```

The bot speaks the agent-fun/btc-ledger/v1 protocol: one JSON candle per
stdin line, one decision line back per input line, in lockstep.

---

<sub>Entered on [make.fun](https://make.fun/?ref=msc2f6m3&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
