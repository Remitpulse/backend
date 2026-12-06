// Invariants of the exact-stroop ledger: integer amounts, atomic mutations and
// non-negative balances enforced by the database itself.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'

import { parseXlm, STROOPS, xlm } from './money.ts'
import { atomic, createPlayer, db, minesPayout, player, record, snapshot } from './store.ts'

process.env.CASINO_DATA_DIR = mkdtempSync(join(tmpdir(), 'casino-ledger-'))

test('parseXlm converts decimal XLM strings to exact integer stroops', () => {
  assert.equal(parseXlm('0'), 0n)
  assert.equal(parseXlm('1'), STROOPS)
  assert.equal(parseXlm('0.0000001'), 1n)
  assert.equal(parseXlm('12.5'), 125_000_000n)
  assert.equal(parseXlm('999999999999.9999999'), 9_999_999_999_999_999_999n)
  for (const invalid of ['', '-1', '1.', '.5', '1e3', '0.00000001', '1,5', ' 1', '1000000000000', 1, null, undefined]) {
    assert.throws(() => parseXlm(invalid), /up to seven decimal places/, String(invalid))
  }
})

test('xlm formats stroops without floating-point rounding', () => {
  assert.equal(xlm(0n), '0.00')
  assert.equal(xlm(1n), '0.0000001')
  assert.equal(xlm(125_000_000n), '12.50')
  assert.equal(xlm('125000000', 0), '12.5')
  assert.equal(xlm(10n * STROOPS, 0), '10')
  assert.equal(xlm(-15_000_000n), '−1.50')
  assert.equal(xlm(9_007_199_254_740_993n, 0), '900719925.4740993', 'beyond Number.MAX_SAFE_INTEGER')
  for (const stroops of [1n, 7n, 10_000_001n, 123_456_789n]) {
    assert.equal(parseXlm(xlm(stroops, 0)), stroops, 'round-trips exactly')
  }
})

test('a new player starts with a recorded demo grant and no withdrawable Testnet XLM', () => {
  createPlayer('grant')
  assert.equal(player('grant')?.demo, 1000n * STROOPS)
  assert.equal(player('grant')?.testnet, 0n)
  const [grant] = snapshot('grant').entries
  assert.equal(grant?.kind, 'Demo grant')
  assert.equal(grant?.amount, (1000n * STROOPS).toString())
  assert.throws(() => createPlayer('grant'), /UNIQUE/, 'a player id is created once')
  assert.equal(snapshot('grant').entries.length, 1, 'the failed duplicate left no entry behind')
})

test('atomic rolls back every write when the action throws', () => {
  createPlayer('rollback')
  assert.throws(() =>
    atomic(() => {
      db().prepare('UPDATE player SET testnet = testnet + ? WHERE id = ?').run(5n, 'rollback')
      record('rollback', 'Testnet deposit', 5n, 'never')
      throw new Error('abort')
    }), /abort/)
  assert.equal(player('rollback')?.testnet, 0n)
  assert.equal(snapshot('rollback').entries.filter(entry => entry.detail === 'never').length, 0)
})

test('the schema refuses negative balances and non-integer amounts', () => {
  createPlayer('constraints')
  assert.throws(() => db().prepare('UPDATE player SET testnet = -1 WHERE id = ?').run('constraints'), /CHECK/)
  assert.throws(() => db().prepare('UPDATE player SET demo = -1 WHERE id = ?').run('constraints'), /CHECK/)
  assert.throws(() => db().prepare('UPDATE player SET testnet = 1.5 WHERE id = ?').run('constraints'), /integer|INTEGER|datatype/)
  assert.throws(() => record('constraints', 'Bad', 1.5 as unknown as bigint, 'float'), /integer|INTEGER|datatype/)
})

test('large stroop balances survive the database as exact bigints', () => {
  createPlayer('large')
  const huge = 9_007_199_254_740_993n
  db().prepare('UPDATE player SET testnet = ? WHERE id = ?').run(huge, 'large')
  assert.equal(player('large')?.testnet, huge)
  assert.equal(snapshot('large').testnet, huge.toString())
})

test('only one withdrawal can be pending across the whole treasury', () => {
  createPlayer('pending-a')
  createPlayer('pending-b')
  db().prepare('INSERT INTO withdrawal (hash, player, amount, xdr) VALUES (?, ?, ?, ?)').run('a'.repeat(64), 'pending-a', '1', 'x')
  assert.throws(
    () => db().prepare('INSERT INTO withdrawal (hash, player, amount, xdr) VALUES (?, ?, ?, ?)').run('b'.repeat(64), 'pending-b', '1', 'x'),
    /UNIQUE/,
  )
})

test('minesPayout uses integer arithmetic with a 1% edge', () => {
  assert.equal(minesPayout(100n, 0), 99n)
  assert.equal(minesPayout(STROOPS, 1), 11_250_000n)
  assert.equal(minesPayout(STROOPS, 1, 24), 247_500_000n)
})
