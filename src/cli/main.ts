import { initialize } from '../application/init'
import { runDemo } from '../application/demo'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { paths } from '../config/paths'
import { help } from '../config/commands'
import { parseLicenseType } from '../config/licenses'
import { invalid, fail } from '../domain/errors'
import { readCatalog } from '../domain/catalog'
import { producerKeychain } from '../auth/keychain'
import { health } from '../auth/health'
import { driveReconnect } from '../auth/drive-oauth'
import { BeatStarsAuth } from '../auth/beatstars'
import { BeatStars } from '../adapters/beatstars'
import { deliveryService } from '../application/delivery-service'
import { pruneCache } from '../application/cache'
import { parseArgs, type Flags, type Parsed } from './parser'
import { formatOutput, reportFailure } from './output'

async function prompt(label: string, hidden = false) {
  if (!process.stdin.isTTY) fail('APPROVAL_REQUIRED', 'Interactive terminal required.')
  const output = hidden ? new Writable({ write: (_chunk, _encoding, done) => done() }) : process.stderr
  const rl = createInterface({ input: process.stdin, output, terminal: true })
  process.stderr.write(label + ' ')
  try { return await rl.question('') }
  finally { rl.close(); if (hidden) process.stderr.write('\n') }
}

function identity(f: Flags<'delivery preflight'>) {
  return { sourceOrderId: f['order-id'], customerEmail: f.email, beatName: f.beat, licenseType: parseLicenseType(f.type) }
}
function order(f: Flags<'delivery plan'>) {
  return { ...identity(f), price: Number(f.price), customerName: f.name, customMessage: f.message }
}

async function execute({ command, flags: f, switches: s }: Parsed) {
  const p = paths()
  const dryRun = s.has('dry-run')
  switch (command) {
    case 'help': return help
    case 'init': return initialize(p, f)
    case 'demo': return runDemo(s.has('open'))
    case 'doctor':
    case 'auth status': return health(p, s.has('live'))
    case 'auth drive-reconnect plan':
    case 'auth drive-reconnect reconnect':
      return driveReconnect(command.endsWith(' plan') ? 'plan' : 'reconnect',
        s.has('use-existing') ? { useExisting: true, appName: f['app-name'] }
          : { clientId: f['client-id']!, account: f.account!, appName: f['app-name']! }, p, {
          approve: async plan => {
            console.error(formatOutput(plan, false))
            if (s.has('use-existing') && s.has('confirm')) return true
            return await prompt('Type AUTHORIZE to replace the reviewed Drive connection.') === 'AUTHORIZE'
          },
        })
    case 'auth beatstars-setup': {
      const keychain = producerKeychain(p)
      if (keychain.presence().credentials && await prompt('Type REPLACE to update BeatStars credentials.') !== 'REPLACE')
        fail('APPROVAL_REQUIRED', 'Setup cancelled.')
      const username = (await prompt('BeatStars username')).trim()
      if (!username) invalid('Username required.')
      keychain.saveCredentials(username, await prompt('BeatStars password', true))
      return { saved: true }
    }
    case 'auth beatstars-login': {
      const keychain = producerKeychain(p)
      const { username, password } = keychain.credentials()
      await new BeatStarsAuth(p, keychain).authenticateWithPassword(username, password,
        () => prompt('MFA code', true))
      return { authenticated: true }
    }
    case 'catalog list':
      return { beats: f.source === 'beatstars' ? await new BeatStars(p).getUploadedTracks() :
        readCatalog(p.catalogPath).beats.map(({ name, id, folderId }) => ({ name, id, folderKnown: !!folderId })) }
    case 'delivery preflight': return deliveryService(p).preflight(identity(f))
    case 'delivery plan': return deliveryService(p).planDelivery(order(f))
    case 'delivery prepare': return deliveryService(p).prepareDelivery({ ...order(f), wav: f.wav, stems: f.stems, licensePdf: f['license-pdf'] })
    case 'delivery approve': return deliveryService(p).approveDelivery(f.draft, f.digest, s.has('confirm'))
    case 'delivery send': return deliveryService(p).sendApprovedDelivery(f.draft, { dryRun })
    case 'delivery status': return deliveryService(p).status(f.draft)
    case 'cache prune': return pruneCache({ cacheDir: p.cacheDir, dryRun, maxAgeDays: f['max-age-days'] === undefined ? undefined : Number(f['max-age-days']) })
    default: return command satisfies never
  }
}
export async function main(args: string[]) {
  const json = args.includes('--json')
  try {
    const output = await execute(parseArgs(args))
    console.log(typeof output === 'string' ? output : formatOutput(output, json))
    return 0
  } catch (error) { return reportFailure(error, json) }
}
if (require.main === module) void main(process.argv.slice(2)).then(code => { process.exitCode = code })
