# RemitPulse backend

[![CI](https://github.com/Remitpulse/backend/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Remitpulse/backend/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A Stellar payments ledger and settlement service. It keeps an exact, auditable
XLM ledger in SQLite and settles native XLM deposits and withdrawals against
Stellar Testnet, with treasury reconciliation and passkey account recovery.

> [!IMPORTANT]
> **Stellar Testnet only. No real-money wagering.** This service connects only
> to Stellar Testnet and never handles Mainnet funds. The bundled games and
> sportsbook are a demo client that uses simulated XLM, which has no value and
> cannot be withdrawn. Real-money operation is out of scope; see
> [Mainnet launch readiness](docs/mainnet-launch-readiness.md).

- [Architecture and ledger invariants](docs/ARCHITECTURE.md)
- [Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md)

## What it does

### Exact-stroop SQLite ledger

Every amount is an integer number of stroops (1 XLM = 10,000,000 stroops), held
as a `bigint` in code and an `INTEGER` column in `STRICT` SQLite tables.
Floating-point numbers never represent money. Each balance change and its
append-only audit entry are written in one `BEGIN IMMEDIATE` transaction, and
`CHECK` constraints keep balances non-negative. The ledger uses Node's built-in
`node:sqlite`, so no database server is needed.

The ledger keeps two balances per player, and they never mix:

| Balance | Source | Used for |
| --- | --- | --- |
| Testnet XLM | Confirmed native XLM deposits | Withdrawals to the player's linked wallet |
| Simulated XLM | A 1,000 XLM demo grant | The demo client only; never withdrawable |

### Native XLM deposits and withdrawals

Set `CASINO_TESTNET_TREASURY_SECRET` to a funded Testnet-only account to enable
transfers.

- **Credit-once deposits.** The backend prepares a native payment to the
  treasury. The player's wallet (for example Freighter) signs it. The backend
  checks that the linked wallet signed, stores the envelope and submits it. A
  confirmed transaction hash is credited exactly once, even when submissions or
  operator reconciliations run concurrently. A failed deposit closes without
  credit.
- **Reserve-before-submit withdrawals.** The treasury signs a payment to the
  linked wallet, and the amount is debited and the signed envelope stored in one
  transaction *before* submission. If submission fails or times out, the
  reserve stays and a retry resubmits the same envelope, so a withdrawal can
  pay out at most once. A failed withdrawal returns its reserve once. The
  treasury settles one withdrawal at a time.

### Treasury reconciliation

`GET /admin` (operator token required) reports the treasury's Horizon balance
next to player liabilities and pending reserves. It also runs a balance audit
that recomputes every Testnet balance from the audit log and counts mismatched
reservations and credits. `POST /admin/transfer/{hash}` applies a definitive
Horizon outcome to an interrupted transfer:

| Horizon outcome | Deposit | Withdrawal |
| --- | --- | --- |
| Confirmed | Credit once by transaction hash | Close the reservation without debiting again |
| Failed | Record failure without credit | Return the reserved stroops once |
| No receipt, envelope valid | Retry the same signed envelope | Retry the same signed envelope |
| No receipt, envelope expired | Keep pending for investigation | Keep the reserve pending for investigation |

Use the operator report to check the hash, wallet and amount, and compare
treasury and player liabilities with attention to pending transfers and Stellar
account reserves. The [Stellar Testnet treasury toolkit](https://github.com/Remitpulse/contracts)
independently verifies native XLM receipts, compares reconciliation exports
with ledger snapshots and inspects stored Testnet envelopes. Its offline example
runs without the backend or access to the treasury signing key.

### Passkey recovery

Players can register a WebAuthn passkey (user verification required) and later
sign in with it from a new browser or device to recover the same ledger account
and balances. Challenges are single-use and expire after three minutes, and the
authenticator counter is checked atomically. Set `CASINO_PUBLIC_ORIGIN` to the
exact frontend origin.

## Architecture

```mermaid
flowchart LR
    Player["Player browser"] --> UI["Next.js frontend"]
    UI --> API["RemitPulse backend"]
    API --> DB[("SQLite ledger · integer stroops")]
    API --> Stellar["Stellar Testnet Horizon"]
    API --> Football["Optional sports data providers"]
    Player <--> Wallet["Freighter wallet"]
```

The browser calls the same-origin Next.js relay at `/api/casino`. Keep the
backend private in hosted deployments. The backend owns settlement and every
ledger mutation. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the module
layout, data model and ledger invariants.

## Start locally

Requires Node.js 24 (see [`.nvmrc`](.nvmrc)).

```sh
npm ci
npm start
```

The default bind address is `127.0.0.1:4010`. Copy `.env.example` to `.env` for
local overrides.

```sh
npm run typecheck      # tsc --noEmit
npm run lint           # oxlint
npm test               # node --test, offline (Horizon is stubbed)
npm run test:coverage  # tests plus per-file coverage and coverage/lcov.info
```

### Configuration

| Variable | Default or purpose |
| --- | --- |
| `PORT`, `CASINO_HOST` | `4010`, `127.0.0.1` locally |
| `CASINO_PUBLIC_ORIGIN` | Exact frontend origin for passkeys |
| `CASINO_SECURE_COOKIE` | Set to `1` when served over HTTPS |
| `CASINO_DATA_DIR` | SQLite directory, defaults to `.casino-data` locally |
| `CASINO_TESTNET_TREASURY_SECRET` | Optional funded Testnet signer. Store it as a deployment secret. |
| `CASINO_ADMIN_TOKEN` | Optional bearer token for the operator report and recovery actions |
| `CASINO_FOOTBALL_DATA_TOKEN` | Optional server-side football-data.org token (demo client) |
| `CASINO_SPORTSDB_KEY` | Optional TheSportsDB key for the daily schedule (demo client) |

The supplied Compose file forwards the treasury and operator credentials. To
enable provider football under Compose, also pass `CASINO_FOOTBALL_DATA_TOKEN`
into the `casino` service environment.

### API at a glance

| Route | Purpose |
| --- | --- |
| `GET /health` | Backend liveness and network identity |
| `GET /game` | Load or establish the player session and return balances and activity |
| `POST /game` | Wallet operations, passkeys, and demo client actions |
| `GET /admin` | Operator treasury, liability, and reconciliation report |
| `GET /admin/transfer/{hash}` | Read Horizon status and envelope expiry |
| `POST /admin/transfer/{hash}` | Reconcile an already recorded Testnet outcome |

Player POST requests use JSON and the cookie issued by a preceding GET.
Operator requests require `Authorization: Bearer <token>`. Wallet actions are
`deposit-prepare`, `deposit-submit`, `deposit-retry`, `withdraw`,
`withdraw-retry` and `wallet-balance`. Passkey actions start with `passkey-`.

The player and operator can check the same transaction hash after an
interruption. An expired envelope with no Horizon receipt remains pending for
operator investigation. Use HTTPS and `CASINO_SECURE_COOKIE=1` outside local
development.

## Ledger backup and recovery drill

Create a snapshot in a restricted directory on the backup volume. Give each
snapshot a new filename. The command uses SQLite's backup API, checks database
integrity, and refuses to replace an existing destination.

```sh
npm run ledger:backup -- /secure-backups/ledger-2026-11-23.sqlite
```

Restore to an isolated directory and pass the backup as the source.

```sh
mkdir -m 700 /secure-backups/restore-drill
npm run ledger:backup -- /secure-backups/restore-drill/ledger.sqlite /secure-backups/ledger-2026-11-23.sqlite
```

From the [contracts checkout](https://github.com/Remitpulse/contracts), compare
the snapshot with the restored copy:

```sh
npm run treasury:audit -- /secure-backups/ledger-2026-11-23.sqlite /secure-backups/restore-drill/ledger.sqlite
```

The audit checks integrity, individual Testnet balances, and pending transfers.
Keep the restore drill disconnected from the treasury signer. Before replacing a
live database, stop the service, preserve its database and WAL files together,
and reconcile on-chain transfers since the snapshot.

## Deploy both services

Place the frontend and backend checkouts side by side, with the frontend
directory named `frontend`. From the backend checkout, run
`docker compose up --build --wait`. The frontend binds to loopback on port 3000.
The private backend stores the ledger on the `casino-ledger` volume.

On a remote host, forward HTTPS requests to `127.0.0.1:3000`. Set
`CASINO_PUBLIC_ORIGIN` without a trailing slash and `CASINO_SECURE_COOKIE=1` in
the backend checkout's `.env`. Keep Testnet signing secrets outside Git. Back up
the database using SQLite-aware tools. Real-money authorization and
jurisdiction checks are outside this project's scope; see
[Mainnet launch readiness](docs/mainnet-launch-readiness.md) for the current
release decision.

## Demo client: games and sportsbook

The repository includes a reference client that exercises the ledger with
concurrent stakes, payouts and settle-once tickets. It runs entirely on
**simulated XLM** and only ever changes the simulated balance. It never touches
Testnet balances, the treasury or any real funds.

- Each new account receives 1,000 simulated XLM. Stakes, payouts and balances
  use integer stroops. Server-side random draws determine outcomes.
- Mines stores the full board on the server, locks the selected mine count, and
  returns the current and next-safe-tile payout estimates. The board is revealed
  when the round ends.
- Results include the data needed for the interface to show the outcome, such
  as drawn cards, Keno numbers, or the Plinko path.
- The default sportsbook offers fictional football, basketball and tennis
  fixtures with server-quoted decimal odds. It enforces the kickoff cutoff,
  reserves the stake and settles each eligible ticket once against a shared
  match result. Simulated fixture tickets settle when the player refreshes the
  market or session.

### Dice verification

The Dice client requests a SHA-256 commitment before generating its client
seed. The settlement consumes that commitment once, calculates the roll using
HMAC-SHA256 with rejection sampling, and records the revealed seed, roll,
target, stake, and payout in an activity receipt. The
[contracts repository](https://github.com/Remitpulse/contracts) provides an
independent receipt verifier.

### Football data

Set `CASINO_FOOTBALL_DATA_TOKEN` to use
[football-data.org](https://docs.football-data.org/general/v4/match.html) for
football fixtures and regulation-time results. The sportsbook still uses
simulated odds and simulated XLM. When the configured feed is unavailable, new
provider football tickets are paused. Existing tickets wait for a valid result.
Cancelled or awarded fixtures are voided and refunded. A provider score
revision is displayed separately from the original settlement.

### Worldwide daily schedule

Set `CASINO_SPORTSDB_KEY` to your TheSportsDB API key. The sportsbook fetches
today and tomorrow in UTC. It supplements the general feed with football, UEFA
Champions League, basketball and tennis queries, caches each date for up to 24
hours, and expires past kickoff times. The available leagues, sports and badges
depend on the provider's coverage and plan. With the feed enabled, supported
matches become pre-match markets in simulated XLM. New tickets use fixed demo
odds, close at kickoff and settle from the provider's final score. Missing or
provisional scores keep tickets open. Existing football-data.org and simulated
tickets keep their original settlement rules.

## License

[MIT](LICENSE). See [ATTRIBUTION.md](ATTRIBUTION.md) for dependency attribution.
