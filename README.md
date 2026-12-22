<div align="center">
  <h1>⬡ Remitpulse — Backend</h1>
  <p><strong>Express API server for the Remitpulse knowledge vault marketplace</strong></p>
  <p>
    <a href="https://github.com/Remitpulse/backend/actions"><img src="https://github.com/Remitpulse/backend/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
    <img src="https://img.shields.io/badge/Node.js-26-green" alt="Node.js">
    <img src="https://img.shields.io/badge/TypeScript-5-blue" alt="TypeScript">
    <img src="https://img.shields.io/badge/Stellar-x402-7D00FF" alt="Stellar">
    <img src="https://img.shields.io/badge/network-Testnet-blue" alt="Testnet">
    <img src="https://img.shields.io/badge/license-MIT-green" alt="MIT">
  </p>
</div>

---

## Overview

Remitpulse-backend is the Express.js API powering the Remitpulse marketplace. It handles:

- **Publisher registration** — API key issuance, wallet linking
- **Resource publishing** — file upload to Supabase, link registration
- **x402 payment verification** — Stellar USDC micropayment validation
- **On-chain registration** — Soroban vault-registry contract calls
- **Catalog serving** — searched, filtered, paginated resource listings
- **Admin panel** — protected stats, force-delist, payment audit
- **Webhook delivery** — HMAC-signed event fanout to publisher endpoints

## Verified Testnet flow

Open the [live Remitpulse Testnet app](https://remitpulse-testnet.vercel.app/) with Freighter set to **Test Net**. The test published `stellar-fee-reference.txt`, verified the listing, registered it on Soroban with the creator’s Freighter wallet, and bought it with a separate Freighter wallet for **0.05 Testnet USDC**.

| Step | Public evidence |
|---|---|
| Paid AI verification | [Stellar Testnet transaction](https://stellar.expert/explorer/testnet/tx/aa1b1a2e0f9b4f16397bb628b0a580742df62b0aacb4dac8a7b6b3105f043dc5) |
| Freighter-signed resource registration | [Stellar Testnet transaction](https://stellar.expert/explorer/testnet/tx/b976d0cadbaa135501ad23835be680d14622b06b84feea7f71861f22efd417ef) |
| Repeat Freighter purchase after the filename fix | [Payment receipt](https://remitpulse-testnet-api.onrender.com/payments/tolisqayg7utqjylkpviyh3g/receipt) · [Stellar Testnet transaction](https://stellar.expert/explorer/testnet/tx/b58ddd10729457ec80ec1571c77e01fa84a208392c9ae4ddedfabca57acbec4f) |

The purchase settled at Testnet ledger **6370501**. The receipt identifies the resource, buyer, publisher, and amount. The browser saved the file as `stellar-fee-reference.txt`, and its bytes matched the upload. [Backend PR #99](https://github.com/Remitpulse/backend/pull/99) exposes `Content-Disposition` to the allowed frontend origins so the web app can read the original filename.

## Architecture

```
                    ┌─────────────────────────────────────────┐
                    │           Remitpulse Backend             │
                    │                                         │
  Frontend ──────►  │  Express app                            │
  (React/Vite)      │  ├── /resources    CRUD + catalog       │
                    │  ├── /verify       x402 payment check   │
                    │  ├── /publishers   profile + keys       │
                    │  ├── /registry     on-chain status      │
                    │  ├── /payments     purchase history     │
                    │  ├── /admin        protected stats      │
                    │  ├── /health       k8s probes           │
                    │  └── /docs         OpenAPI + Swagger    │
                    │                                         │
                    │  Middleware stack                        │
                    │  ├── CORS + Security headers            │
                    │  ├── Rate limiting (IP + wallet)        │
                    │  ├── API key auth                       │
                    │  ├── Request signature auth             │
                    │  ├── Audit log (all mutations)          │
                    │  ├── Circuit breaker (Stellar RPC)      │
                    │  └── Request tracing (OpenTelemetry)    │
                    └──────────────┬──────────────────────────┘
                                   │
               ┌───────────────────┼───────────────────┐
               ▼                   ▼                   ▼
        Supabase DB         Stellar Horizon      Soroban Contracts
        (PostgreSQL)        (x402 + USDC)       (vault-registry
        resources           payment verify       access-lease
        payments            tx submission        subscription)
        publishers
```

## Quick start

```bash
git clone https://github.com/Remitpulse/backend
cd backend
npm install --legacy-peer-deps

cp .env.example .env
# Fill in the required values listed in .env.example

# Run database migrations
npm run db:migrate

# Start dev server (hot reload)
npm run dev

# Run tests
npm test

# Production build
npm run build && npm start
```

## Docker (recommended for production)

```bash
# Single container
docker build -t remitpulse-backend .
docker run --env-file .env -p 3000:3000 remitpulse-backend

# Full stack (API + Postgres)
docker compose up
```

## API reference

Full OpenAPI spec at `/docs` when running.

| Method | Route | Auth | Description |
|---|---|---|---|
| `GET` | `/health, /health/ready` | — | Health checks |
| `GET` | `/metrics` | Metrics token if set | Prometheus metrics |
| `GET` | `/resources` | — | Browse catalog |
| `POST` | `/resources` | API key | Publish resource |
| `GET` | `/resources/:id` | x402 | Access (paywall) |
| `GET` | `/resources/:id/meta` | — | Resource details |
| `DELETE` | `/resources/:id` | API key + signature | Delist resource |
| `GET / POST` | `/resources/:id/register/prepare, /register` | API key | Register on-chain |
| `POST` | `/resources/:id/price/prepare, /price` | API key | Update price |
| `POST` | `/resources/:id/ownership/prepare, /ownership` | API key | Transfer ownership |
| `POST` | `/publishers` | — | Register publisher |
| `GET` | `/publishers/me` | API key | Own profile |
| `GET` | `/publishers/leaderboard` | — | Top publishers |
| `GET` | `/payments/:id/receipt` | — | Payment receipt |
| `GET` | `/buyers/:address/payments` | — | Buyer history |
| `POST` | `/verify-content` | — | Content verification |
| `GET` | `/agent/status` | — | Agent status |
| `GET` | `/registry/status` | — | Registry status |
| `GET` | `/admin/stats, /admin/audit` | Admin key | Stats and audit log |
| `POST` | `/admin/delist/:id` | Admin key | Force delist |
| `GET` | `/docs` | — | Swagger UI |

## Environment variables

See [`.env.example`](./.env.example) for the full list and descriptions.

## Workflow / CI

Pull requests to `main` run a type check, tests, a build and a dependency scan.

## Repo siblings

| Repo | Description |
|---|---|
| [Remitpulse-frontend](https://github.com/Remitpulse/frontend) | React UI |
| [Remitpulse-contracts](https://github.com/Remitpulse/contracts) | Soroban contracts |
| [Remitpulse-deploy](https://github.com/Remitpulse/deploy) | Deployment runbook and scripts |

## Attribution and license

This repository builds on [AtriumMind’s backend](https://github.com/AtriumMind/AtriumMind-backend). The [Remitpulse import commit](https://github.com/Remitpulse/backend/commit/30686b7a1331c17f444dcb80ba0b35637360214f) records the source replacement and rename. Later Remitpulse work includes Testnet registration and receipt fixes, browser download filename handling, and fresh database migration checks.

This repository is distributed under the [MIT License](./LICENSE), which includes the AtriumMind and Remitpulse copyright notices.
