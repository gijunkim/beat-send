const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const crypto = require('node:crypto')
const { fixture, read, write, code } = require('./fixtures.cjs')
const { Keychain } = require('../dist/auth/keychain')
const { BeatStarsAuth } = require('../dist/auth/beatstars')
const { BeatStars } = require('../dist/adapters/beatstars')
const { DriveOAuth, driveReconnect, driveScope, inspectDrive, classifyDriveOAuthError } = require('../dist/auth/drive-oauth')
for (const key of ['GOOGLE_DRIVE_USER','GOOGLE_OAUTH_CLIENT_ID','GOOGLE_OAUTH_CLIENT_SECRET','BEATSTARS_CLIENT_ID','BEATSTARS_CLIENT_SECRET']) delete process.env[key]

test('Keychain keeps secrets off argv, only -U updates, metadata-only presence and legacy fallback', () => {
  const store = new Map([['beatstars-access-token','a'],['beatstars-refresh-token','r']])
  const calls = []
  let deny = false
  const chain = new Keychain((cmd,args,input) => {
    assert.equal(cmd,'/usr/bin/security')
    calls.push(args)
    const key = args[args.indexOf('-a')+1]
    if (args[0] === 'find-generic-password') {
      if (!store.has(key)) throw Error('absent')
      return args.includes('-w') ? store.get(key) : 'found'
    }
    assert.deepEqual(args,['-i'])
    const match = /^add-generic-password -U -s beat-send -a ([a-z-]+) -X ([a-f0-9]+)\n$/.exec(input)
    assert(match)
    if (deny) throw Error('secret')
    store.set(match[1],Buffer.from(match[2],'hex').toString())
    return ''
  })
  assert(chain.presence().legacyRefresh)
  assert(calls.every(args => !args.includes('-w')))
  assert.equal(chain.getTokens().refreshToken,'r')
  const payload = { accessToken:"'$(false) x", refreshToken:'new', updatedAt:1, expiresAt:2 }
  chain.saveTokens(payload)
  assert.deepEqual(chain.getTokens(),payload)
  chain.saveCredentials('a user', 'x; $(false) "q"')
  assert.equal(chain.credentials().password,'x; $(false) "q"')
  const before = calls.length
  assert.throws(() => chain.saveTokens({ ...payload,accessToken:'a'.repeat(4096) }),code('AUTH_REQUIRED'))
  assert.equal(calls.length,before)
  deny = true
  assert.throws(() => chain.saveTokens({ ...payload,expiresAt:4 }),code('AUTH_REQUIRED'))
  assert.deepEqual(chain.getTokens(),payload)
  assert(!calls.some(args => args[0].includes('delete')))
})
test('BeatStars refresh is single-flight, preserves refresh token and records expiry', async t => {
  const f = fixture(t)
  fs.writeFileSync(f.p.envPath,'BEATSTARS_CLIENT_ID=test\nBEATSTARS_CLIENT_SECRET=fake', { mode:0o600 })
  let tokens = { accessToken:'old',refreshToken:'again',expiresAt:Date.now()+20000 }
  let calls = 0
  const stars = new BeatStarsAuth(f.p,{ getTokens:() => tokens, saveTokens:value => { tokens = value } }, async (url,init) => {
    calls++
    assert.equal(init.body.get('grant_type'),'refresh_token')
    return Response.json({ access_token:'new',expires_in:3600 })
  })
  const result = await Promise.all(Array.from({ length:10 },() => stars.getAccessToken()))
  assert(result.every(value => value === 'new'))
  assert.equal(await stars.getAccessToken(),'new')
  assert.equal(calls,1)
  assert(tokens.expiresAt > Date.now()+3000000)
  assert.equal(tokens.refreshToken,'again')
})
test('BeatStars sends explicit client and content headers on OAuth and Studio requests', async t => {
  const f = fixture(t)
  fs.writeFileSync(f.p.envPath,'BEATSTARS_CLIENT_ID=test\nBEATSTARS_CLIENT_SECRET=fake', { mode:0o600 })
  const store = { getTokens:() => ({ refreshToken:'r' }), saveTokens:() => {} }
  const calls = []
  const request = async (url,init) => {
    calls.push(init)
    if (url.endsWith('/token')) return Response.json({ access_token:'fresh' })
    return Response.json({ data:{ member:{ inventory:{ tracks:{ content:[],totalElements:0 } } } } })
  }
  const stars = new BeatStars(f.p,new BeatStarsAuth(f.p,store,request),request)
  assert.deepEqual(await stars.getUploadedTracks(),[])
  assert.equal(calls.length,2)
  for (const { headers,redirect } of calls) {
    assert.match(headers['User-Agent'],/^BeatSend\//)
    assert.equal(headers.Accept,'application/json')
    assert.equal(redirect,'error')
  }
  const [oauth,studio] = calls
  assert(oauth.body instanceof URLSearchParams)
  assert.equal(oauth.headers['Content-Type'],'application/x-www-form-urlencoded')
  assert.equal(oauth.headers.Authorization,undefined)
  assert.equal(studio.headers['Content-Type'],'application/json')
  assert.equal(studio.headers.Authorization,'Bearer fresh')
})
test('BeatStars gateway refusals never trigger MFA or overwrite credentials', async t => {
  const f = fixture(t)
  fs.writeFileSync(f.p.envPath,'BEATSTARS_CLIENT_ID=test\nBEATSTARS_CLIENT_SECRET=fake', { mode:0o600 })
  const store = { getTokens:() => ({ refreshToken:'r' }), saveTokens:assert.fail }
  for (const [status,body,expected] of [
    [403,null,'BEATSTARS_ACCESS_DENIED'],
    [403,'<html>private</html>','BEATSTARS_ACCESS_DENIED'],
    [403,'{"message":"private"}','BEATSTARS_ACCESS_DENIED'],
    [403,'{"error":"invalid_grant"}','AUTH_REQUIRED'],
    [429,null,'AUTH_TEMPORARILY_UNAVAILABLE'],
    [502,null,'AUTH_TEMPORARILY_UNAVAILABLE'],
  ]) {
    let calls = 0
    const stars = new BeatStarsAuth(f.p,store,async () => {
      calls++
      return new Response(body,{ status })
    })
    const check = e => e.code === expected && !e.message.includes('private')
    await assert.rejects(stars.getAccessToken(),check)
    await assert.rejects(stars.authenticateWithPassword('u','p',assert.fail),check)
    assert.equal(calls,2)
  }
})
test('refresh rejection never logs in, MFA is an explicit password flow only', async t => {
  const f = fixture(t)
  fs.writeFileSync(f.p.envPath,'BEATSTARS_CLIENT_ID=test\nBEATSTARS_CLIENT_SECRET=fake', { mode:0o600 })
  const grants = []
  let saved
  const stars = new BeatStarsAuth(f.p,{ getTokens:() => ({ refreshToken:'r' }), saveTokens:v => { saved = v } }, async (url,init) => {
    if (url.endsWith('/graphql')) {
      grants.push('MFA')
      assert.equal(JSON.parse(init.body).variables.verifyMfaRequest.pin,'123456')
      return Response.json({ data:{ verifyMfa:true } })
    }
    grants.push(init.body.get('grant_type'))
    if (grants.length < 4) return Response.json({ error:'MFA_VERIFICATION_ACTION' },{ status:grants.length === 1 ? 400 : 403 })
    return Response.json({ access_token:'a',refresh_token:'r' })
  })
  await assert.rejects(stars.getAccessToken(),code('AUTH_REQUIRED'))
  assert.deepEqual(grants,['refresh_token'])
  await stars.authenticateWithPassword('u','p',async () => '123456')
  assert.deepEqual(grants,['refresh_token','password','MFA','password'])
  assert.equal(saved.accessToken,'a')
})
const review = { account:'owner@example.invalid', clientId:'123-test.apps.googleusercontent.com', appName:'Test Studio' }
const saved = { refresh_token:'saved-private', client_id:review.clientId, client_secret:'secret-private',
  account_email:review.account, scope:driveScope, refresh_token_expires_in:604800 }
test('Drive caches client, refreshes in the five-minute window and saves only complete private credentials', async t => {
  const f = fixture(t)
  const file = f.p.credentialPath
  let count = 0
  write(file,{ ...saved,access_token:'valid',expiry_date:Date.now()+900000 })
  const broker = new DriveOAuth(f.p,() => ({
    setCredentials: credentials => assert.equal(credentials.refresh_token,saved.refresh_token),
    async refreshAccessToken() {
      count++
      return { credentials:{ access_token:'new-private',expiry_date:Date.now()+3600000 } }
    },
  }))
  assert.equal(await broker.accessToken(),'valid')
  assert.equal(count,0)
  write(file,{ ...read(file),expiry_date:Date.now()+290000 })
  await Promise.all([broker.accessToken(),broker.accessToken(),broker.accessToken()])
  assert.equal(await broker.accessToken(),'new-private')
  assert.equal(count,1)
  const data = read(file)
  for (const key of Object.keys(saved)) assert.equal(data[key],saved[key])
  assert.equal(fs.statSync(file).mode & 0o777,0o600)
  const meta = inspectDrive(file)
  assert(meta.testing && meta.hasRefreshToken)
  assert.match(meta.advice,/In Production/)
  assert(!JSON.stringify(meta).includes('private'))
  for (const n of [691200,691201]) {
    write(file,{ ...saved,refresh_token_expires_in:n })
    assert.equal(inspectDrive(file).testing,n === 691200)
  }
})
test('Drive error classification ignores raw service descriptions and failed refresh leaves saved state intact', async t => {
  const f = fixture(t)
  write(f.p.credentialPath,saved)
  for (const value of ['invalid_grant','deleted_client','insufficient_scope','quota_exceeded','network_error'])
    assert.equal(classifyDriveOAuthError({ response:{ data:{ error:value } } }),value)
  assert.equal(classifyDriveOAuthError({ code:'ECONNRESET' }),'network_error')
  assert.equal(classifyDriveOAuthError(Error('invalid_grant: raw')),'unknown')
  const broker = new DriveOAuth(f.p,() => ({ setCredentials() {}, refreshAccessToken: async () => {
    throw { response:{ data:{ error:'invalid_grant',error_description:'raw' } } }
  } }))
  await assert.rejects(broker.accessToken(),e => e.code === 'AUTH_REQUIRED' && !e.message.includes('raw'))
  assert.deepEqual(read(f.p.credentialPath),saved)
})
function reconnectFixture(t, problem) {
  const f = fixture(t)
  fs.writeFileSync(f.p.envPath,`GOOGLE_OAUTH_CLIENT_ID=${review.clientId}\nGOOGLE_OAUTH_CLIENT_SECRET=fake\nGOOGLE_DRIVE_USER=${review.account}`, { mode:0o600 })
  write(f.p.credentialPath,saved)
  let challenge, exchanged = false
  const deps = {
    approve: async () => problem !== 'denied',
    consent: async url => {
      const params = new URL(url).searchParams
      assert.equal(params.get('scope'),driveScope)
      assert.equal(params.get('code_challenge_method'),'S256')
      challenge = params.get('code_challenge')
      const callback = new URL(params.get('redirect_uri'))
      callback.searchParams.set('state',problem === 'state' ? 'bad' : params.get('state'))
      callback.searchParams.set('code','synthetic')
      return callback
    },
    request: async (url,init) => {
      if (url.endsWith('/token')) {
        exchanged = true
        assert.equal(crypto.createHash('sha256').update(init.body.get('code_verifier')).digest('base64url'),challenge)
        return Response.json({ access_token:'new',refresh_token:'new-refresh',scope:problem === 'scope' ? driveScope+' other' : driveScope })
      }
      assert(url.endsWith('/drive/v3/about?fields=user(emailAddress)'))
      if (problem === 'changed') write(f.p.credentialPath,{ changed:true })
      return Response.json({ user:{ emailAddress:problem === 'account' ? 'other@test.invalid' : review.account } })
    },
  }
  return { ...f,deps,exchanged:() => exchanged }
}
test('Drive reconnect plan has no credential dependencies and PKCE reconnect privately backs up existing credentials', async t => {
  const f = reconnectFixture(t)
  const plan = await driveReconnect('plan',review,{ credentialPath:'unused' },{})
  assert.equal(plan.scope,driveScope)
  const result = await driveReconnect('reconnect',review,f.p,f.deps)
  assert.deepEqual(read(result.backupPath),saved)
  for (const file of [result.backupPath,f.p.credentialPath]) assert.equal(fs.statSync(file).mode & 0o777,0o600)
  assert.equal(read(f.p.credentialPath).refresh_token,'new-refresh')
  assert(read(f.p.credentialPath).client_secret === 'fake')
})
for (const input of [review,{ useExisting:true }]) for (const reason of ['denied','state','scope','account','changed']) {
  test(`${input.useExisting ? "existing" : "explicit"} reconnect refuses ${reason} without replacing credentials`, async t => {
    const f = reconnectFixture(t,reason)
    await assert.rejects(driveReconnect('reconnect',input,f.p,f.deps))
    if (['denied','state'].includes(reason)) assert(!f.exchanged())
    assert.deepEqual(read(f.p.credentialPath),reason === 'changed' ? { changed:true } : saved)
  })
}

test('Studio client fallback is private, per field, and skipped for complete settings', async t => {
  const f = fixture(t)
  const file = f.p.beatstarsClientPath
  fs.writeFileSync(file, JSON.stringify({ clientId:'local-id', clientSecret:'local-key' }), { mode:0o600 })
  const store = { getTokens:() => ({ refreshToken:'r' }), saveTokens() {} }
  let calls = 0
  const exchange = () => new BeatStarsAuth(f.p,store,async (_, { body }) => {
    calls++
    assert(body.get('client_id') === (calls === 1 ? 'local-id' : 'env-id'))
    assert(body.get('client_secret') === (calls === 3 ? 'env-key' : 'local-key'))
    return Response.json({ access_token:'ok' })
  }).getAccessToken()
  await exchange()
  fs.writeFileSync(f.p.envPath,'BEATSTARS_CLIENT_ID=env-id', { mode:0o600 })
  await exchange()
  fs.chmodSync(file,0o644)
  await assert.rejects(exchange(),code('AUTH_REQUIRED'))
  fs.chmodSync(file,0o600)
  fs.writeFileSync(file,'invalid-local-key')
  await assert.rejects(exchange(),e => e.code === 'AUTH_REQUIRED' && !e.message.includes('local-key'))
  fs.appendFileSync(f.p.envPath,'\nBEATSTARS_CLIENT_SECRET=env-key')
  await exchange()
  assert.equal(calls,3)
})

const existing = { useExisting:true }
for (const input of [review,existing]) {
  const mode = input.useExisting ? 'existing' : 'explicit'
  test(mode+' reconnect uses saved identity and secret without settings', async t => {
    const f = reconnectFixture(t)
    fs.unlinkSync(f.p.envPath)
    const expected = await driveReconnect('plan',input,f.p,{})
    assert.equal(expected.appName,input.appName ?? 'BeatSend')
    assert.equal(expected.account,review.account)
    assert.equal(expected.clientId,review.clientId)
    assert.equal(expected.credentialPath,f.p.credentialPath)
    for (const value of [saved.client_secret,saved.refresh_token]) assert(!JSON.stringify(expected).includes(value))
    f.deps.approve = async plan => { assert.deepEqual(plan,expected); return true }
    const request = f.deps.request
    f.deps.request = (url,init) => {
      if (url.endsWith('/token')) {
        assert(init.body.get('client_secret') === saved.client_secret)
        assert.equal(init.body.get('client_id'),review.clientId)
      }
      return request(url,init)
    }
    assert((await driveReconnect('reconnect',input,f.p,f.deps)).connected)
    assert.deepEqual(read(f.p.credentialPath).client_secret,saved.client_secret)
  })
  test(mode+' reconnect rejects conflicting settings before consent', async t => {
    const f = reconnectFixture(t)
    for (const setting of ['GOOGLE_DRIVE_USER=other@example.invalid','GOOGLE_OAUTH_CLIENT_ID=other.apps.googleusercontent.com']) {
      fs.writeFileSync(f.p.envPath,setting, { mode:0o600 })
      if (input.useExisting) await assert.rejects(driveReconnect('plan',input,f.p,{}),code('AUTH_ACCOUNT_MISMATCH'))
      await assert.rejects(driveReconnect('reconnect',input,f.p,f.deps),code('AUTH_ACCOUNT_MISMATCH'))
    }
    assert(!f.exchanged())
    assert.deepEqual(read(f.p.credentialPath),saved)
  })
}
test('reviewed identity stays binding even when only one configuration source exists', async t => {
  const f = reconnectFixture(t)
  fs.unlinkSync(f.p.envPath)
  for (const mismatch of [{ account:'other@example.invalid' },{ clientId:'other.apps.googleusercontent.com' }])
    await assert.rejects(driveReconnect('reconnect',{ ...review,...mismatch },f.p,f.deps),code('AUTH_ACCOUNT_MISMATCH'))
  f.deps.approve = async () => {
    write(f.p.credentialPath,{ ...saved,account_email:'other@example.invalid' })
    return true
  }
  await assert.rejects(driveReconnect('reconnect',existing,f.p,f.deps),code('AUTH_ACCOUNT_MISMATCH'))
  assert(!f.exchanged())
})
test('existing Drive plans reject invalid identities and unsafe app labels', async t => {
  const f = fixture(t)
  for (const bad of [{ client_id:['123-test.apps.googleusercontent.com'] },{ client_id:'not-google' },
    { account_email:'a@b.invalid\nother' },{ account_email:42 }]) {
    write(f.p.credentialPath,{ ...saved,...bad })
    await assert.rejects(driveReconnect('plan',existing,f.p,{}),e => ['AUTH_ACCOUNT_MISMATCH','INVALID_INPUT'].includes(e.code))
  }
  write(f.p.credentialPath,saved)
  await assert.rejects(driveReconnect('plan',{ ...existing,appName:'name\nother' },f.p,{}),code('INVALID_INPUT'))
})
