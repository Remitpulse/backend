# Contributing to Remitpulse Backend

## Setup

```bash
npm install --legacy-peer-deps
cp .env.example .env
docker compose up postgres -d   # local postgres
npm run db:migrate
npm run dev
```

## Branch strategy

| Branch | Purpose |
|--------|---------|
| `main` | Production |
| `feat/*` | Feature branches — PR to main |
| `fix/*`  | Bug fixes — PR to main |

## Testing

```bash
npm test              # all tests
npx vitest           # watch mode
npx vitest run src/routes   # specific folder
```

## Adding a new route

1. Create `src/routes/myroute.ts` (Router pattern — see existing routes)
2. Register in `src/app.ts`: `app.use(myRouter)`
3. Add OpenAPI annotation in `src/openapi.ts`
4. Write tests in `src/routes/myroute.test.ts`

## Commit format (Conventional Commits)

```
feat: add admin webhook delivery endpoint
fix: race condition in idempotency store
test: add circuit breaker unit tests
chore: upgrade drizzle-orm to 0.32
```
