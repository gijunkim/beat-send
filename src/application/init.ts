import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { files, type Paths } from '../config/paths'
import { LICENSE_TIERS } from '../config/licenses'
import { settings } from '../auth/environment'
import { validateProducer } from '../config/producer'
import { json, writePrivate } from '../domain/storage'
import { invalid, fail } from '../domain/errors'

interface Setup { name: string; currency?: string; language?: string; instagram?: string; 'drive-app'?: string }

export function initialize(p: Paths, input: Setup) {
  const profile = validateProducer({
    name: input.name.trim(), currency: input.currency ?? 'USD', language: input.language ?? 'en',
    instagram: input.instagram?.replace(/^@/,''), terms: {},
    keychainService: 'beatsend-' + randomUUID(), driveAppName: input['drive-app'] ?? 'BeatSend',
  })
  if (p.dataDir !== path.join(p.home,'records') || p.templatesDir !== path.join(p.home,'licenses') ||
      p.envPath !== path.join(p.home,'credentials','.env.local'))
    invalid('Use only BEATSEND_HOME for first-time setup. Unset individual directory overrides.')
  // mkdir without recursive creation is the exclusive claim. Never reset existing records.
  fs.mkdirSync(path.dirname(p.home), { recursive:true, mode:0o700 })
  try { fs.mkdirSync(p.home, { mode:0o700 }) }
  catch { return fail('RECONCILIATION_REQUIRED','Home already exists or is unavailable. Check doctor. Setup cannot replace an existing library.') }
  for (const dir of [p.dataDir, p.templatesDir, path.dirname(p.envPath)]) fs.mkdirSync(dir,{ mode:0o700 })
  const counters = Object.fromEntries(Object.values(LICENSE_TIERS).map(t => [t.invoicePrefix,0]))
  writePrivate(p.catalogPath,json({ beats:[] }))
  writePrivate(path.join(p.dataDir,files.ledger),json({ schemaVersion:1, receipts:[], reconciliations:[] }))
  writePrivate(path.join(p.dataDir,files.history),json({ deliveries:[] }))
  writePrivate(path.join(p.dataDir,files.counter),json({ counters }))
  const placeholders = Object.values(settings).map(key => key + '=').join('\n')
  writePrivate(p.envPath,`# Private provider settings. See docs/AUTH_SETUP.md\n${placeholders}\n`)
  writePrivate(p.profilePath,json(profile))
  return { producer: profile.name, currency: profile.currency, language: profile.language,
    profilePath:p.profilePath, settingsPath:p.envPath, emailSubmitted:false }
}
