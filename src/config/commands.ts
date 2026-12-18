import { languages, currencies } from './producer'

export const ERROR_CODES = [
  'INVALID_INPUT', 'ALREADY_DELIVERED', 'DELIVERY_BUSY', 'RECONCILIATION_REQUIRED',
  'ASSET_MISSING', 'ASSET_AMBIGUOUS', 'ASSET_INVALID', 'AUTH_REQUIRED',
  'AUTH_TEMPORARILY_UNAVAILABLE', 'AUTH_ACCOUNT_MISMATCH', 'LICENSE_RENDER_FAILED',
  'APPROVAL_REQUIRED', 'APPROVAL_STALE', 'DRAFT_NOT_FOUND', 'DRIVE_PERMISSION_FAILED',
  'SMTP_FAILED', 'HISTORY_REPAIR_REQUIRED', 'BEATSTARS_ACCESS_DENIED',
] as const
export type ErrorCode = typeof ERROR_CODES[number]

type Option =
  | { kind: 'switch' }
  | { kind: 'text' | 'integer' | 'amount'; label: string; required: boolean }
  | { kind: 'choice'; choices: readonly string[]; required: false }

const toggle = { kind: 'switch' } as const
const text = (label: string) => ({ kind: 'text', label, required: true } as const)
const optional = (label: string) => ({ kind: 'text', label, required: false } as const)
const identity = { 'order-id': text('ID'), beat: text('NAME'), type: text('TIER'), email: text('EMAIL') }
const order = { ...identity, name: text('CUSTOMER'), price: { kind: 'amount', label: 'PRICE', required: true }, message: optional('TEXT') } as const
const reconnect = { 'use-existing': toggle, account: optional('EMAIL'), 'client-id': optional('ID'), 'app-name': optional('NAME') }
const draft = { draft: text('ID') }
export const COMMANDS = {
  init: { name: text('PRODUCER'), instagram: optional('HANDLE'), 'drive-app': optional('NAME'),
    currency: { kind:'choice', choices:currencies, required:false },
    language: { kind:'choice', choices:languages, required:false } },
  demo: { open: toggle },
  doctor: { live: toggle },
  'auth status': { live: toggle },
  'auth drive-reconnect plan': reconnect,
  'auth drive-reconnect reconnect': { ...reconnect, confirm: toggle },
  'auth beatstars-setup': {},
  'auth beatstars-login': {},
  'catalog list': { source: { kind: 'choice', choices: ['local','beatstars'], required: false } },
  'delivery preflight': identity,
  'delivery plan': order,
  'delivery prepare': { ...order, wav: optional('PATH'), stems: optional('PATH'), 'license-pdf': optional('PATH') },
  'delivery approve': { ...draft, digest: text('PREFIX'), confirm: toggle },
  'delivery send': { ...draft, 'dry-run': toggle },
  'delivery status': draft,
  'cache prune': { 'max-age-days': { kind: 'integer', label: 'N', required: false }, 'dry-run': toggle },
} as const satisfies Record<string,Record<string,Option>>
export type Command = keyof typeof COMMANDS
export function options(command: Command): Readonly<Record<string,Option>> {
  return { ...COMMANDS[command], json: toggle }
}
function usage(command: Command) {
  const flags = Object.entries(options(command)).map(([name, spec]) => {
    if (spec.kind === 'switch') return `[--${name}]`
    const arg = '--' + name + ' ' + (spec.kind === 'choice' ? spec.choices.join('|') : spec.label)
    return spec.required ? arg : '[' + arg + ']'
  })
  return ['  ' + command, ...flags].join(' ')
}
export const help = [
  'Usage: beat-send <command> [options]',
  ...(Object.keys(COMMANDS) as Command[]).map(usage),
  'Drive reconnect requires --account, --client-id and --app-name together or --use-existing with optional --app-name.',
  'Drive --confirm requires reconnect --use-existing. Google consent is still required.',
  'Prepare a private preview, review the recipient and files, then approve the digest before sending.',
].join('\n')
