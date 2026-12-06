# Architecture

RemitPulse backend is a small Node.js 24 service with one job: keep an exact,
auditable XLM ledger and settle native XLM transfers against **Stellar Testnet**.
A demo client (casino games and a sportsbook) uses that ledger with simulated
funds, which exercises it under real concurrency.

There is no framework and no ORM. The service uses `node:http`, `node:sqlite`,
`node:crypto` and `node:test`, plus two runtime dependencies:
`@stellar/stellar-sdk` and `@simplewebauthn/server`. Node runs the TypeScript
sources directly through type stripping, so there is no build step.

```mermaid
flowchart LR
    Browser["Browser"] --> Relay["Frontend relay /api/casino"]
    Relay --> Server["casino/server.ts"]
    Server --> Ledger["store.ts + money.ts<br/>SQLite ledger, integer stroops"]
    Server --> Stellar["stellar.ts<br/>deposits, withdrawals, reconciliation"]
    Server --> Passkeys["passkeys.ts<br/>WebAuthn recovery"]
    Server --> Demo["game.ts, sports.ts, ...<br/>demo client"]
    Stellar --> Horizon["Horizon Testnet"]
    Stellar --> Ledger
    Passkeys --> Ledger
    Demo --> Ledger
```

## Module layout

Everything lives in [`casino/`](../casino). Each `*.test.ts` file sits next to
the module it covers.

### Core: ledger and settlement

| Module | Responsibility |
| --- | --- |
| [`money.ts`](../casino/money.ts) | `STROOPS` constant, `parseXlm` (decimal string to `bigint` stroops) and `xlm` (formatting). The only place amounts cross between text and integers. |
| [`store.ts`](../casino/store.ts) | Opens and migrates `ledger.sqlite`; `atomic()` transactions; `record()` audit entries; `createPlayer`, `player`, `snapshot`. |
| [`stellar.ts`](../casino/stellar.ts) | Native XLM deposits and withdrawals through the treasury account, Horizon status lookups, envelope expiry, operator reconciliation and the treasury balance. |
| [`passkeys.ts`](../casino/passkeys.ts) | WebAuthn registration and login, so a player can recover the same ledger account from a new browser or device. |
| [`backup.ts`](../casino/backup.ts) | `npm run ledger:backup`: copies the ledger with SQLite's backup API, checks integrity and refuses to overwrite. |
| [`server.ts`](../casino/server.ts) | HTTP routes, session cookies, request size limits, the operator report (`GET /admin`) and transfer recovery (`/admin/transfer/:hash`). |

### Demo client: simulated funds only

| Module | Responsibility |
| --- | --- |
| [`game.ts`](../casino/game.ts), [`table-games.ts`](../casino/table-games.ts), [`fairness.ts`](../casino/fairness.ts), [`catalog.ts`](../casino/catalog.ts) | Casino-style games settled server-side against the `demo` balance, including commit-reveal Dice. |
| [`sports.ts`](../casino/sports.ts), [`football.ts`](../casino/football.ts), [`schedule.ts`](../casino/schedule.ts) | Sportsbook tickets with reserve-then-settle-once semantics, fed by simulated fixtures or optional data providers. |

The demo client only reads and writes `player.demo`. Only `stellar.ts` changes
`player.testnet`, the withdrawable Testnet balance.

## Data model

All tables are `STRICT`. Amounts are `INTEGER` stroops.

| Table | Purpose |
| --- | --- |
| `player` | `demo` (simulated) and `testnet` (withdrawable) balances, both `CHECK (>= 0)`; linked `wallet`; open Mines round. |
| `entry` | Append-only audit log of every balance movement: `kind`, signed `amount`, `detail` (for transfers, the transaction hash). |
| `deposit` | Deposit intents keyed by transaction hash, with `credited` 0/1. |
| `signed_deposit` | The wallet-signed envelope for a deposit, kept so retries resubmit the exact same transaction. |
| `failed_deposit` | Deposits Horizon recorded as failed; they are never credited. |
| `withdrawal` | Treasury-signed withdrawal envelopes with `pending` 0/1. A partial unique index (`treasury_pending`) allows only one pending withdrawal at a time. |
| `session`, `passkey`, `challenge` | Session cookies, WebAuthn credentials and single-use challenges. |
| `sports_ticket`, `sports_result`, `sports_result_revision`, `dice_commitment`, `dice_proof` | Demo client state. |

## Ledger invariants

Every change must keep these true. Tests in
[`ledger.test.ts`](../casino/ledger.test.ts),
[`transfers.test.ts`](../casino/transfers.test.ts) and
[`stellar.test.ts`](../casino/stellar.test.ts) check them.

1. **Integer stroops only.** Money is a `bigint` count of stroops
   (1 XLM = 10,000,000). Parse user input with `parseXlm` and format with
   `xlm`. Never use `Number`, `parseFloat` or floating-point math on amounts.
   Reads use `setReadBigInts(true)` so large values stay exact.
2. **Balance and audit entry move together.** Each balance update and its
   `record()` entry run inside the same `atomic()` call (`BEGIN IMMEDIATE`),
   so a crash or error leaves neither or both.
3. **Balances cannot go negative.** Debits use a guarded update such as
   `UPDATE player SET testnet = testnet - ? WHERE id = ? AND testnet >= ?` and
   check `changes`. The schema's `CHECK` constraints are a backstop.
4. **Credits are idempotent.** A deposit is credited by flipping
   `deposit.credited` from 0 to 1 in the same transaction as the balance
   update. A second attempt, including a concurrent one or an operator
   reconciliation, sees `changes = 0` and does nothing. Withdrawal confirmation
   and failed-withdrawal release use the same `pending = 1` to `0` guard.
5. **Reserve before submit.** A withdrawal debits `testnet` and stores its
   signed envelope in one transaction *before* the envelope goes to Horizon. If
   submission fails or times out, the reserve stays. Retries resubmit the stored
   envelope, never a new one, so one request can pay out at most once.
6. **Only definitive outcomes change balances.** `confirmed` closes a transfer,
   `failed` closes a deposit without credit or returns a withdrawal reserve, and
   `not-found` with an expired envelope stays pending for an operator.
7. **Testnet only.** `stellar.ts` hardcodes `Networks.TESTNET` and the Testnet
   Horizon URL. Simulated `demo` funds are never converted into `testnet` funds.

The operator report (`GET /admin`) runs a balance audit that recomputes each
player's `testnet` balance from `entry` rows and counts mismatched reservations
and credits. A healthy ledger reports zero in every field.

## Transfer flows

```text
Deposit   deposit-prepare ─▶ wallet signs ─▶ deposit-submit ─▶ Horizon receipt
          (store intent)                     (verify signer,     confirmed ─▶ credit once
                                              link wallet,       failed    ─▶ close, no credit
                                              store envelope)    none      ─▶ resubmit same envelope

Withdraw  withdraw ─▶ treasury signs ─▶ reserve + store envelope ─▶ submit
                                       (one transaction)           confirmed ─▶ close reserve
                                                                   failed    ─▶ return reserve once
                                                                   error     ─▶ keep reserve; withdraw-retry
```

## Where to start

1. Run `npm ci && npm test`, then `npm start` and open
   `http://127.0.0.1:4010/health`.
2. Read `money.ts` and `store.ts` (about 200 lines together), then `payment()`
   in `stellar.ts`.
3. Read `transfers.test.ts`. It shows how to drive the deposit and withdrawal
   flows offline by stubbing `Horizon.Server.prototype`.

Good first contributions:

- **Tests for `schedule.ts` and `backup.ts`'s CLI**, the least covered modules
  (`npm run test:coverage` shows the per-file table).
- **Ledger audit coverage**: a test that drives the `/admin` balance audit
  query to a non-zero mismatch.
- **Stricter lint rules**: `.oxlintrc.json` enforces the `correctness` category.
  Enabling `suspicious` flags variable shadowing and in-place `sort()` calls
  that are worth cleaning up.

Before changing anything that touches balances, re-read the
[ledger invariants](#ledger-invariants) and add a test that would fail if one
of them broke.
