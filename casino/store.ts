import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { CasinoState, Entry } from './catalog.ts'
import { STROOPS } from './money.ts'

/**
 * SQLite ledger. All balances and entry amounts are INTEGER stroops in STRICT
 * tables, read back as `bigint`. `CHECK` constraints keep balances
 * non-negative, and the `treasury_pending` index allows only one pending
 * withdrawal at a time.
 */
let connection: DatabaseSync | undefined

/** Opens (once) and migrates the ledger at `$CASINO_DATA_DIR/ledger.sqlite`. */
export function db() {
  if (connection) return connection
  const directory = resolve(process.env.CASINO_DATA_DIR || '.casino-data')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const database = new DatabaseSync(resolve(directory, 'ledger.sqlite'))
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS player (
      id TEXT PRIMARY KEY, demo INTEGER NOT NULL CHECK(demo >= 0),
      testnet INTEGER NOT NULL DEFAULT 0 CHECK(testnet >= 0),
      paused INTEGER NOT NULL DEFAULT 0, wallet TEXT,
      mines TEXT, stake TEXT, picks TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS session (
      token TEXT PRIMARY KEY, player TEXT NOT NULL, expiry INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS entry (
      id TEXT PRIMARY KEY, player TEXT NOT NULL, kind TEXT NOT NULL,
      game TEXT, amount INTEGER NOT NULL, detail TEXT NOT NULL, created TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS entry_player ON entry(player);
    CREATE TABLE IF NOT EXISTS deposit (
      hash TEXT PRIMARY KEY, player TEXT NOT NULL, wallet TEXT NOT NULL,
      amount TEXT NOT NULL, xdr TEXT NOT NULL, credited INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS dice_commitment (
      player TEXT PRIMARY KEY, commitment TEXT NOT NULL, seed TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS dice_proof (
      entry TEXT PRIMARY KEY, proof TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS deposit_player ON deposit(player);
    CREATE TABLE IF NOT EXISTS signed_deposit (
      hash TEXT PRIMARY KEY, xdr TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS failed_deposit (
      hash TEXT PRIMARY KEY, created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS withdrawal (
      hash TEXT PRIMARY KEY, player TEXT NOT NULL, amount TEXT NOT NULL,
      xdr TEXT NOT NULL, pending INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    CREATE INDEX IF NOT EXISTS withdrawal_player ON withdrawal(player);
    CREATE TABLE IF NOT EXISTS sports_ticket (
      id TEXT PRIMARY KEY, player TEXT NOT NULL, event TEXT NOT NULL, label TEXT NOT NULL,
      selection INTEGER NOT NULL, selection_label TEXT NOT NULL, price INTEGER NOT NULL, stake INTEGER NOT NULL,
      settles INTEGER NOT NULL, payout INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'Open', score TEXT,
      UNIQUE(player, event)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sports_result (
      event TEXT PRIMARY KEY, winner INTEGER NOT NULL, score TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sports_result_revision (
      event TEXT PRIMARY KEY, score TEXT NOT NULL, observed INTEGER NOT NULL
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS treasury_pending ON withdrawal(pending) WHERE pending = 1;
  `)
  connection = database
  return database
}

/**
 * Runs `action` inside a `BEGIN IMMEDIATE` transaction, committing on return
 * and rolling back on throw. Every balance change must go through this.
 */
export function atomic<T>(action: () => T): T {
  const database = db()
  database.exec('BEGIN IMMEDIATE')
  try {
    const result = action()
    database.exec('COMMIT')
    return result
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

/** Appends an audit entry for a balance movement. Call inside `atomic` with the balance update. */
export function record(player: string, kind: string, amount: bigint, detail: string, game: string | null = null) {
  const entry = randomUUID()
  db()
    .prepare('INSERT INTO entry VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(entry, player, kind, game, amount, detail, new Date().toISOString())
  return entry
}

/** Creates a player with the simulated 1,000 XLM demo grant and its ledger entry. */
export function createPlayer(id: string) {
  atomic(() => {
    const bonus = 1000n * STROOPS
    db().prepare('INSERT INTO player (id, demo) VALUES (?, ?)').run(id, bonus)
    record(id, 'Demo grant', bonus, 'Starting demo balance')
  })
}

export type Player = {
  demo: bigint
  testnet: bigint
  paused: bigint
  wallet: string | null
  mines: string | null
  stake: string | null
  picks: string | null
}
/** Reads a player's row with integer columns as `bigint`. */
export function player(id: string): Player | undefined {
  const statement = db().prepare('SELECT * FROM player WHERE id = ?')
  statement.setReadBigInts(true)
  return statement.get(id) as Player | undefined
}

/** Mines payout for `count` safe picks with a 1% house edge, in integer stroops. */
export function minesPayout(stake: bigint, count: number, mines = 3) {
  let numerator = stake * 99n
  let denominator = 100n
  for (let i = 0; i < count; i++) {
    numerator *= BigInt(25 - i)
    denominator *= BigInt(25 - mines - i)
  }
  return numerator / denominator
}

/** Builds the client-facing state: balances, recent entries, open round and transfer history. */
export function snapshot(id: string): CasinoState {
  const state = player(id)!
  const entries = db()
    .prepare(
      `SELECT entry.id, kind, game, CAST(amount AS TEXT) AS amount, detail, created, dice_proof.proof
       FROM entry LEFT JOIN dice_proof ON dice_proof.entry = entry.id
       WHERE entry.player = ? ORDER BY entry.rowid DESC LIMIT 40`
    )
    .all(id) as (Omit<Entry, 'proof'> & { proof: string | null })[]
  const mineCount = state.mines ? (JSON.parse(state.mines) as number[]).length : 3
  const picks: number[] = state.picks ? JSON.parse(state.picks) : []
  const withdrawal = db().prepare('SELECT hash, amount FROM withdrawal WHERE player = ? AND pending = 1').get(id) as
    CasinoState['withdrawal'] | undefined
  const deposit = db()
    .prepare(
      `
    SELECT hash, amount FROM deposit JOIN signed_deposit USING (hash)
    WHERE player = ? AND credited = 0 AND hash NOT IN (SELECT hash FROM failed_deposit) ORDER BY deposit.rowid DESC LIMIT 1
  `
    )
    .get(id) as CasinoState['deposit'] | undefined
  const transfers = db().prepare(
    `SELECT hash, amount, direction, status, created FROM (
      SELECT d.hash, d.amount, 'deposit' AS direction,
        CASE WHEN d.credited = 1 THEN 'confirmed' WHEN f.hash IS NOT NULL THEN 'failed' ELSE 'pending' END AS status,
        COALESCE(MAX(e.created), f.created, '') AS created
      FROM deposit d JOIN signed_deposit s USING (hash)
      LEFT JOIN failed_deposit f ON f.hash = d.hash
      LEFT JOIN entry e ON e.player = d.player AND e.detail = d.hash AND e.kind = 'Testnet deposit'
      WHERE d.player = ? GROUP BY d.hash
      UNION ALL
      SELECT w.hash, w.amount, 'withdrawal',
        CASE WHEN w.pending = 1 THEN 'pending'
             WHEN MAX(e.kind = 'Failed Testnet withdrawal released') = 1 THEN 'failed'
             ELSE 'confirmed' END,
        COALESCE(MAX(e.created), '')
      FROM withdrawal w
      LEFT JOIN entry e ON e.player = w.player AND e.detail = w.hash
        AND e.kind IN ('Withdrawal reserved', 'Testnet withdrawal confirmed', 'Failed Testnet withdrawal released')
      WHERE w.player = ? GROUP BY w.hash
    ) ORDER BY (status = 'pending') DESC, created DESC, hash LIMIT 8`,
  ).all(id, id) as CasinoState['transfers']
  return {
    demo: state.demo.toString(),
    testnet: state.testnet.toString(),
    entries: entries.map(({ proof, ...entry }) => proof ? { ...entry, proof: JSON.parse(proof) as Entry['proof'] } : entry),
    paused: state.paused === 1n,
    linkedWallet: state.wallet,
    walletEnabled: Boolean(process.env.CASINO_TESTNET_TREASURY_SECRET),
    round: state.stake
      ? {
          stake: state.stake,
          picks,
          mineCount,
          payout: minesPayout(BigInt(state.stake), picks.length, mineCount).toString(),
          nextPayout: minesPayout(BigInt(state.stake), picks.length + 1, mineCount).toString(),
        }
      : null,
    transfers,
    deposit: deposit || null,
    withdrawal: withdrawal || null,
  }
}
