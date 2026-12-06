// End-to-end tests for the native XLM deposit and withdrawal paths in
// `payment()`. Horizon is stubbed on the SDK prototype, so these tests run
// offline and never touch Stellar Testnet.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { Account, Horizon, Keypair, Networks, TransactionBuilder, type Transaction } from '@stellar/stellar-sdk'

import { createPlayer, db, player, snapshot } from './store.ts'
import { payment, testnetTransferStatus, treasuryBalance, walletBalance } from './stellar.ts'

process.env.CASINO_DATA_DIR = mkdtempSync(join(tmpdir(), 'casino-payment-'))

const treasury = Keypair.random()
const XLM = 10_000_000n

type Receipt = { hash: string; successful: boolean; ledger_attr: number }
const server = Horizon.Server.prototype as unknown as {
  loadAccount: (id: string) => Promise<unknown>
  submitTransaction: (tx: Transaction) => Promise<unknown>
  transactions: () => { transaction: (hash: string) => { call: () => Promise<Receipt> } }
}

const notFound = () => Object.assign(new Error('Not Found'), { response: { status: 404 } })

/** Horizon receipts keyed by hash. A missing hash answers 404 (no receipt yet). */
let receipts: Map<string, Receipt>
/** What `submitTransaction` does with an envelope. */
let submit: (tx: Transaction) => Promise<unknown>

beforeEach(() => {
  process.env.CASINO_TESTNET_TREASURY_SECRET = treasury.secret()
  receipts = new Map()
  submit = async tx => {
    const hash = Buffer.from(tx.hash()).toString('hex')
    receipts.set(hash, { hash, successful: true, ledger_attr: 7 })
    return { hash }
  }
  mock.method(server, 'loadAccount', async (id: string) =>
    Object.assign(new Account(id, '100'), { balances: [{ asset_type: 'native', balance: '25.5000000' }] }))
  mock.method(server, 'submitTransaction', (tx: Transaction) => submit(tx))
  mock.method(server, 'transactions', () => ({
    transaction: (hash: string) => ({
      call: async () => {
        const receipt = receipts.get(hash)
        if (!receipt) throw notFound()
        return receipt
      },
    }),
  }))
})

afterEach(() => {
  mock.restoreAll()
  delete process.env.CASINO_TESTNET_TREASURY_SECRET
})

function sign(xdr: string, key: Keypair) {
  const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction
  tx.sign(key)
  return tx.toXDR()
}

function entries(id: string, kind: string) {
  return snapshot(id).entries.filter(entry => entry.kind === kind)
}

/** A player with a linked wallet and a withdrawable Testnet balance. */
function funded(id: string, testnet: bigint) {
  const wallet = Keypair.random()
  createPlayer(id)
  db().prepare('UPDATE player SET testnet = ?, wallet = ? WHERE id = ?').run(testnet, wallet.publicKey(), id)
  return wallet
}

test('payment refuses wallet actions until the operator configures a treasury', async () => {
  delete process.env.CASINO_TESTNET_TREASURY_SECRET
  createPlayer('no-treasury')
  await assert.rejects(payment('no-treasury', { action: 'withdraw' }), /has not configured a Stellar Testnet treasury/)
})

test('deposit-prepare validates eligibility, wallet and amount before building a payment', async () => {
  const id = 'prepare-validation'
  const wallet = Keypair.random().publicKey()
  createPlayer(id)
  const prepare = (input: Record<string, unknown>) =>
    payment(id, { action: 'deposit-prepare', eligible: true, wallet, amount: '1', ...input })

  await assert.rejects(prepare({ eligible: false }), /Confirm Testnet participation/)
  await assert.rejects(prepare({ wallet: 'not-a-key' }), /Connect a Stellar Testnet wallet/)
  await assert.rejects(prepare({ amount: '0' }), /up to 1000 XLM/)
  await assert.rejects(prepare({ amount: '1000.0000001' }), /up to 1000 XLM/)
  await assert.rejects(prepare({ amount: '1.12345678' }), /up to seven decimal places/)
  mock.method(server, 'loadAccount', async () => { throw notFound() })
  await assert.rejects(prepare({}), /has no Stellar Testnet account/)
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM deposit WHERE player = ?').get(id)?.n, 0)
})

test('a signed deposit is credited exactly once, even when submitted concurrently', async () => {
  const id = 'deposit-once'
  const user = Keypair.random()
  createPlayer(id)
  const { hash, xdr } = (await payment(id, {
    action: 'deposit-prepare', eligible: true, wallet: user.publicKey(), amount: '12.5',
  })) as { hash: string; xdr: string }

  const prepared = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction
  assert.equal(prepared.operations[0]?.type, 'payment')
  assert.equal((prepared.operations[0] as { destination: string }).destination, treasury.publicKey())
  assert.equal(player(id)?.testnet, 0n, 'preparing a deposit never credits')

  const signed = sign(xdr, user)
  const results = await Promise.all([
    payment(id, { action: 'deposit-submit', xdr: signed }),
    payment(id, { action: 'deposit-submit', xdr: signed }),
  ])
  assert.ok(results.every(result => result.hash === hash))
  assert.equal(player(id)?.testnet, 125_000_000n)
  assert.equal(player(id)?.wallet, user.publicKey(), 'the signing wallet is linked to the player')
  assert.equal(entries(id, 'Testnet deposit').length, 1)

  const retried = await payment(id, { action: 'deposit-retry', hash })
  assert.equal(retried.message, 'Deposit already credited.')
  assert.equal(player(id)?.testnet, 125_000_000n)
  assert.equal(snapshot(id).transfers[0]?.status, 'confirmed')
})

test('a deposit signed by a different key is rejected without credit or wallet link', async () => {
  const id = 'deposit-wrong-signer'
  const user = Keypair.random()
  createPlayer(id)
  const { xdr } = (await payment(id, {
    action: 'deposit-prepare', eligible: true, wallet: user.publicKey(), amount: '3',
  })) as { xdr: string }

  await assert.rejects(payment(id, { action: 'deposit-submit', xdr: sign(xdr, Keypair.random()) }),
    /connected wallet must sign/)
  assert.equal(player(id)?.testnet, 0n)
  assert.equal(player(id)?.wallet, null)
  assert.equal(snapshot(id).deposit, null)
})

test('a deposit for another session cannot be submitted by this player', async () => {
  const owner = 'deposit-owner'
  const intruder = 'deposit-intruder'
  const user = Keypair.random()
  createPlayer(owner)
  createPlayer(intruder)
  const { xdr } = (await payment(owner, {
    action: 'deposit-prepare', eligible: true, wallet: user.publicKey(), amount: '2',
  })) as { xdr: string }

  await assert.rejects(payment(intruder, { action: 'deposit-submit', xdr: sign(xdr, user) }),
    /does not match this session/)
  assert.equal(player(owner)?.testnet, 0n)
  assert.equal(player(intruder)?.testnet, 0n)
})

test('a deposit Horizon records as failed closes without credit and stays closed', async () => {
  const id = 'deposit-failed'
  const user = Keypair.random()
  createPlayer(id)
  const { hash, xdr } = (await payment(id, {
    action: 'deposit-prepare', eligible: true, wallet: user.publicKey(), amount: '4',
  })) as { hash: string; xdr: string }
  receipts.set(hash, { hash, successful: false, ledger_attr: 9 })

  const first = await payment(id, { action: 'deposit-submit', xdr: sign(xdr, user) })
  assert.match(String(first.message), /recorded this deposit as failed/)
  const again = await payment(id, { action: 'deposit-retry', hash })
  assert.match(String(again.message), /recorded this deposit as failed/)
  assert.equal(player(id)?.testnet, 0n)
  assert.equal(snapshot(id).transfers[0]?.status, 'failed')
  assert.equal(entries(id, 'Testnet deposit').length, 0)
})

test('withdrawal validation rejects ineligible, unlinked and overdrawn requests without reserving', async () => {
  const id = 'withdraw-validation'
  const wallet = funded(id, 5n * XLM)
  const withdraw = (input: Record<string, unknown>) =>
    payment(id, { action: 'withdraw', eligible: true, wallet: wallet.publicKey(), amount: '1', ...input })

  await assert.rejects(withdraw({ eligible: false }), /Confirm Testnet participation/)
  await assert.rejects(withdraw({ wallet: Keypair.random().publicKey() }), /wallet used for your confirmed deposit/)
  await assert.rejects(withdraw({ amount: '5.0000001' }), /Insufficient Testnet balance/)
  await assert.rejects(payment(id, { action: 'withdraw-retry' }), /no pending withdrawal/)
  await assert.rejects(payment(id, { action: 'bogus' }), /Choose a wallet action/)
  assert.equal(player(id)?.testnet, 5n * XLM)
  assert.equal(snapshot(id).withdrawal, null)
})

test('a withdrawal reserves funds before submission and confirms on retry without a second debit', async () => {
  const id = 'withdraw-reserve'
  const wallet = funded(id, 10n * XLM)
  submit = async () => { throw new Error('socket hang up') }

  await assert.rejects(
    payment(id, { action: 'withdraw', eligible: true, wallet: wallet.publicKey(), amount: '4' }),
    /Withdrawal is reserved, awaiting Testnet confirmation/,
  )
  const pending = snapshot(id).withdrawal
  assert.ok(pending, 'the reserve survives the failed submission')
  assert.equal(pending.amount, (4n * XLM).toString())
  assert.equal(player(id)?.testnet, 6n * XLM, 'funds are debited before the envelope is submitted')
  assert.deepEqual(entries(id, 'Withdrawal reserved').map(entry => entry.amount), [(-4n * XLM).toString()])

  // The treasury signs one withdrawal at a time.
  const other = 'withdraw-blocked'
  const otherWallet = funded(other, 10n * XLM)
  await assert.rejects(
    payment(other, { action: 'withdraw', eligible: true, wallet: otherWallet.publicKey(), amount: '1' }),
    /settling another withdrawal/,
  )
  assert.equal(player(other)?.testnet, 10n * XLM)

  // The retry resubmits the same stored envelope rather than building a new one.
  const submitted: string[] = []
  submit = async tx => {
    const hash = Buffer.from(tx.hash()).toString('hex')
    submitted.push(hash)
    receipts.set(hash, { hash, successful: true, ledger_attr: 8 })
    return { hash }
  }
  const confirmed = await payment(id, { action: 'withdraw-retry', hash: pending.hash })
  assert.equal(confirmed.message, 'Testnet withdrawal confirmed.')
  assert.deepEqual(submitted, [pending.hash])
  assert.equal(player(id)?.testnet, 6n * XLM, 'confirmation does not debit again')
  assert.equal(snapshot(id).withdrawal, null)
  assert.equal(entries(id, 'Testnet withdrawal confirmed').length, 1)
})

test('a withdrawal Horizon records as failed returns the reserve once', async () => {
  const id = 'withdraw-failed'
  const wallet = funded(id, 3n * XLM)
  submit = async tx => {
    const hash = Buffer.from(tx.hash()).toString('hex')
    receipts.set(hash, { hash, successful: false, ledger_attr: 11 })
    throw new Error('tx_failed')
  }
  await assert.rejects(
    payment(id, { action: 'withdraw', eligible: true, wallet: wallet.publicKey(), amount: '2' }),
    /Withdrawal is reserved/,
  )
  assert.equal(player(id)?.testnet, 1n * XLM)

  const hash = snapshot(id).withdrawal?.hash
  const released = await payment(id, { action: 'withdraw-retry', hash })
  assert.match(String(released.message), /reserved XLM was returned/)
  assert.equal(player(id)?.testnet, 3n * XLM)
  assert.equal(snapshot(id).withdrawal, null)
  assert.equal(entries(id, 'Failed Testnet withdrawal released').length, 1)
})

test('testnetTransferStatus maps Horizon receipts and rejects mismatched ones', async () => {
  const hash = '1'.repeat(64)
  assert.deepEqual(await testnetTransferStatus(hash), { status: 'not-found', ledger: null })
  receipts.set(hash, { hash, successful: true, ledger_attr: 3 })
  assert.deepEqual(await testnetTransferStatus(hash), { status: 'confirmed', ledger: 3 })
  receipts.set(hash, { hash, successful: false, ledger_attr: 3 })
  assert.deepEqual(await testnetTransferStatus(hash), { status: 'failed', ledger: 3 })
  receipts.set(hash, { hash: '2'.repeat(64), successful: true, ledger_attr: 3 })
  await assert.rejects(testnetTransferStatus(hash), /incomplete or mismatched/)
  receipts.set(hash, { hash, successful: true, ledger_attr: 0 })
  await assert.rejects(testnetTransferStatus(hash), /incomplete or mismatched/)
})

test('walletBalance and treasuryBalance report native balances in stroops', async () => {
  await assert.rejects(walletBalance('nope'), /Connect a Stellar Testnet wallet/)
  const funded = await walletBalance(Keypair.random().publicKey())
  assert.deepEqual(funded, { walletBalance: { funded: true, stroops: '255000000' } })
  const unfunded = Keypair.random().publicKey()
  mock.method(server, 'loadAccount', async () => { throw notFound() })
  assert.deepEqual(await walletBalance(unfunded), { walletBalance: { funded: false, stroops: '0' } })
  mock.restoreAll()

  mock.method(server, 'loadAccount', async (id: string) =>
    Object.assign(new Account(id, '1'), { balances: [{ asset_type: 'native', balance: '1.0000001' }] }))
  assert.equal(await treasuryBalance(), '10000001')
  delete process.env.CASINO_TESTNET_TREASURY_SECRET
  assert.equal(await treasuryBalance(), null)
})
