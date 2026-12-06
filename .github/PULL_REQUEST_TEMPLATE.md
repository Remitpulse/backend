## Summary

<!-- What does this change, and why? -->

Closes #<!-- issue number -->

## Type of change

- [ ] Bug fix
- [ ] Feature
- [ ] Tests only
- [ ] Docs, CI or tooling

## Ledger and settlement impact

<!-- Delete this section if the change does not touch casino/store.ts, money.ts, stellar.ts or any balance mutation. -->

- [ ] Amounts stay integer stroops (`bigint`), with no floating-point arithmetic
- [ ] Every balance change and its `entry` record happen in the same `atomic()` call
- [ ] Credits and releases stay idempotent (a retry or concurrent request cannot apply twice)
- [ ] Only Stellar Testnet is used; no Mainnet passphrase, Horizon URL or real funds

## Checklist

- [ ] `npm run typecheck` passes
- [ ] `npm run lint` passes
- [ ] `npm test` passes, and new behavior has tests
- [ ] Docs (README, `docs/ARCHITECTURE.md`, `.env.example`) are updated if behavior or configuration changed
- [ ] No secrets, signing keys or `.env` files are committed

## How was this tested?

<!-- Commands run, scenarios covered, screenshots of API output if useful. -->
