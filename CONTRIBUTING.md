# Contributing to RemitPulse backend

Thanks for helping. This repository is a Stellar **Testnet** payments ledger and
settlement service. Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first: it
explains the module layout, the ledger invariants every change must keep, and
good places to start.

By participating you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
Report security issues privately as described in [SECURITY.md](SECURITY.md),
never in a public issue.

## Prerequisites

- **Node.js 24**, pinned in [`.nvmrc`](.nvmrc). The ledger uses the built-in
  `node:sqlite` module and Node's native TypeScript type stripping, so older
  versions will not run it.

  ```sh
  nvm install   # reads .nvmrc
  nvm use
  node -v       # v24.x
  ```

- npm (bundled with Node). No database server, Docker or Stellar account is
  needed for development or tests.

## Setup

```sh
git clone https://github.com/Remitpulse/backend.git
cd backend
npm ci
cp .env.example .env   # optional; every variable has a local default
npm start              # http://127.0.0.1:4010/health
```

The ledger is created at `.casino-data/ledger.sqlite` (git-ignored). Delete that
directory to start from an empty ledger.

Testnet deposits and withdrawals only work when `CASINO_TESTNET_TREASURY_SECRET`
holds a funded **Testnet** secret key (fund one with
[Friendbot](https://laboratory.stellar.org/#account-creator?network=test)). You
do not need it to run the tests: they stub Horizon.

## Checks

Run all three before opening a pull request. CI runs the same commands on every
pull request.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` in strict mode |
| `npm run lint` | [oxlint](https://oxc.rs/docs/guide/usage/linter) correctness rules, warnings fail the run |
| `npm test` | Node's built-in test runner over `casino/*.test.ts` |
| `npm run test:coverage` | Tests plus a per-file coverage table and `coverage/lcov.info` |

Tests create their own temporary ledger with `CASINO_DATA_DIR` and never contact
Stellar. Keep it that way: stub `Horizon.Server.prototype` methods as
[`casino/transfers.test.ts`](casino/transfers.test.ts) does, or pass a `lookup`
function to `settleTestnetEnvelope` / `reconcileTestnetTransfer`.

## Branches and commits

- Branch from `main`, the default branch. Name branches by type:
  `feature/<short-name>`, `fix/<short-name>`, `docs/<short-name>`,
  `test/<short-name>` or `chore/<short-name>`.
- Write commit messages in the
  [Conventional Commits](https://www.conventionalcommits.org/) style:
  `type(scope): summary` in the imperative mood, for example
  `fix(stellar): keep the reserve when Horizon times out`. Common types are
  `feat`, `fix`, `test`, `docs`, `refactor`, `ci`, `build` and `chore`.
- Keep commits small and focused. Explain *why* in the body when it is not
  obvious from the diff.
- Never commit `.env`, secret keys, ledger files or backups.

## Pull requests

1. Open or pick an issue first for anything larger than a small fix, so the
   approach can be agreed before you write code.
2. Link the pull request to its issue by writing `Closes #N` (or `Fixes #N`) in
   the description, where `N` is the issue number. GitHub then closes the issue
   when the pull request merges.
3. Fill in the [pull request template](.github/PULL_REQUEST_TEMPLATE.md).

### Checklist

- [ ] `npm run typecheck`, `npm run lint` and `npm test` pass locally
- [ ] New behavior has tests, and bug fixes include a test that failed before
- [ ] Ledger changes keep the invariants in
      [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#ledger-invariants): integer
      stroops, one `atomic()` call per balance change with its `entry` row,
      idempotent credits and releases
- [ ] Only Stellar Testnet is used
- [ ] README, `docs/ARCHITECTURE.md` and `.env.example` are updated when
      behavior or configuration changes
- [ ] The description includes `Closes #N`

## Review

- A maintainer listed in [`.github/CODEOWNERS`](.github/CODEOWNERS) is requested
  automatically.
- Expect a **first review within 2 business days** of opening a pull request
  (or of pushing changes in response to a review). If you have heard nothing
  after that, comment on the pull request to ask.
- Changes to `casino/store.ts`, `casino/money.ts` or `casino/stellar.ts` get a
  closer review and may need more than one round.
- Pull requests are merged once CI is green and a maintainer approves.
