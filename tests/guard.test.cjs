const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { fixture, order, receipt, write, code } = require('./fixtures.cjs')
const { assertDeliveryEligible, withDeliveryGuard } = require('../dist/domain/delivery-guard')
const row = (status, id = order.sourceOrderId) => ({ ...order,sourceOrderId:id,attemptId:'old',status,messageId:'<old@test.invalid>',invoiceNumber:null })
const accepted = async a => { a.markSending(); a.markSent(receipt(a),'WV06012605') }
test('v1 compatibility with three receipts, reconciliations and fifteen legacy records', async t => {
  const f = fixture(t)
  const receipts = [1,2,3].map(i => ({ ...row('sent_verified','ref:'+i),gmailReceipt:{ sentVerified:true },sourceOrder:{ row:i } }))
  write(f.file('ledger'),{ ...f.ledger(),receipts })
  const deliveries = Array.from({ length:15 },(_,i) => ({ ...order,beatName:'beat '+i,sourceOrderId:undefined }))
  write(f.file('history'),{ deliveries })
  const before = f.snapshot()
  for (const r of receipts) {
    assert.throws(() => assertDeliveryEligible({ ...r,beatName:r.beatName.toUpperCase(),customerEmail:' BUYER@example.invalid ' }, f.options),code('ALREADY_DELIVERED'))
    await assert.rejects(withDeliveryGuard({ ...r,beatName:'Different' },accepted,f.options),code('RECONCILIATION_REQUIRED'))
  }
  assert.throws(() => assertDeliveryEligible({ ...order,beatName:'BEAT 14' },f.options),code('RECONCILIATION_REQUIRED'))
  assertDeliveryEligible(order,f.options)
  assert.deepEqual(f.snapshot(),before)
  await withDeliveryGuard(order,accepted,f.options)
  assert.deepEqual(f.ledger().receipts.slice(0,3),receipts)
  assert.deepEqual(f.ledger().reconciliations,[{ note:'keep' }])
  assert.equal(f.ledger().receipts[3].invoiceNumber,'WV06012605')
  assert.equal(fs.statSync(f.file('ledger')).mode & 0o777,0o600)
})
test('missing and corrupt stores, orphan history, duplicate receipts and incomplete states fail closed', t => {
  const f = fixture(t)
  const blocked = () => assert.throws(() => assertDeliveryEligible(order,f.options),code('RECONCILIATION_REQUIRED'))
  for (const records of [[row('claimed')],[row('sending')],[row('uncertain')],[row('invented')],[row('sent'),row('sent')],[{}]]) {
    write(f.file('ledger'),{ schemaVersion:1,receipts:records }); blocked()
  }
  fs.unlinkSync(f.file('ledger')); blocked()
  write(f.file('ledger'),{ schemaVersion:1,receipts:[] })
  write(f.file('history'),{ deliveries:[order] }); blocked()
  fs.writeFileSync(f.file('history'),'{'); blocked()
})
test('parallel sends serialize and stale or changed lock ownership is never cleared', async t => {
  const f = fixture(t)
  await withDeliveryGuard(order, async a => {
    assert.equal(fs.statSync(f.file('lock')).mode & 0o777,0o600)
    await assert.rejects(withDeliveryGuard({ ...order,sourceOrderId:'another' },accepted,f.options),code('DELIVERY_BUSY'))
    await accepted(a)
  },f.options)
  for (const pid of [0,2147483647]) {
    write(f.file('lock'),{ pid })
    assert.throws(() => assertDeliveryEligible({ ...order,sourceOrderId:'next' },f.options),code('RECONCILIATION_REQUIRED'))
    fs.unlinkSync(f.file('lock'))
  }
  await assert.rejects(withDeliveryGuard({ ...order,sourceOrderId:'next' }, async a => {
    await accepted(a)
    write(f.file('lock'),{ token:'another',pid:process.pid })
  },f.options),code('RECONCILIATION_REQUIRED'))
  assert(fs.existsSync(f.file('lock')))
})
test('pre-SMTP failure is retryable only with matching purchase details', async t => {
  const f = fixture(t)
  await assert.rejects(withDeliveryGuard(order, async () => { throw Error('private detail') },f.options))
  assert.equal(f.ledger().receipts[0].status,'failed_pre_send')
  assert(!JSON.stringify(f.ledger()).includes('private detail'))
  assert.throws(() => assertDeliveryEligible({ ...order,customerEmail:'new@example.invalid' },f.options),code('RECONCILIATION_REQUIRED'))
  await withDeliveryGuard(order,accepted,f.options)
  assert.equal(f.ledger().receipts.length,1)
  assert.equal(f.ledger().receipts[0].status,'sent')
  await assert.rejects(withDeliveryGuard(order,accepted,f.options),code('ALREADY_DELIVERED'))
})
for (const problem of ['timeout','extra recipient','wrong ID','rejected','bad response','no receipt']) {
  test(`post-markSending ${problem} remains uncertain and blocks retry`, async t => {
    const f = fixture(t)
    await assert.rejects(withDeliveryGuard(order, async a => {
      a.markSending()
      assert.equal(f.ledger().receipts[0].status,'sending')
      const r = receipt(a)
      if (problem === 'timeout') throw Error('timeout')
      if (problem === 'extra recipient') r.accepted.push('other@test.invalid')
      if (problem === 'wrong ID') r.messageId = 'bad'
      if (problem === 'rejected') r.rejected.push(order.customerEmail)
      if (problem === 'bad response') r.response = '503'
      if (problem !== 'no receipt') a.markSent(r,'invoice')
    }, f.options),code('RECONCILIATION_REQUIRED'))
    assert.equal(f.ledger().receipts[0].status,'uncertain')
    assert.throws(() => assertDeliveryEligible(order,f.options),code('RECONCILIATION_REQUIRED'))
  })
}
test('process exit during SMTP saves uncertainty and leaves a lock for reconciliation', t => {
  const f = fixture(t)
  const { spawnSync } = require('node:child_process')
  const child = spawnSync(process.execPath, ['-e',
    'const [guard,order,dir] = process.argv.slice(1); require(guard).withDeliveryGuard(JSON.parse(order),async a => { a.markSending(); process.exit(42) },{dataDirectory:dir})',
    require.resolve('../dist/domain/delivery-guard'),JSON.stringify(order),f.p.dataDir], { cwd:f.root,env:f.env })
  assert.equal(child.status,42)
  assert.equal(f.ledger().receipts[0].status,'uncertain')
  assert(fs.existsSync(f.file('lock')))
  assert.throws(() => assertDeliveryEligible(order,f.options),code('RECONCILIATION_REQUIRED'))
})
