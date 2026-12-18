import { COMMANDS, options, type Command } from '../config/commands'
import { invalid } from '../domain/errors'

type Spec<C extends Command> = typeof COMMANDS[C]
export type Flags<C extends Command> = {
  [K in keyof Spec<C> as Spec<C>[K] extends { required: true } ? K : never]: string
} & {
  [K in keyof Spec<C> as Spec<C>[K] extends { required: false } ? K : never]?: string
}
export type Parsed = {
  [C in Command]: { command: C; flags: Flags<C>; switches: Set<string> }
}[Command] | { command: 'help'; flags: {}; switches: Set<string> }
export function parseArgs(args: string[]): Parsed {
  const flags: Record<string,string> = Object.create(null)
  const switches = new Set<string>()
  if (!args.length || (args.length === 1 && ['--help','help','-h'].includes(args[0]))) return { command: 'help', flags, switches }
  let pos = 0
  while (pos < args.length && !args[pos].startsWith('-')) pos++
  const command = args.slice(0,pos).join(' ') as Command
  if (!Object.hasOwn(COMMANDS, command)) invalid('Unknown command. Use --help.')
  const spec = options(command)
  while (pos < args.length) {
    const arg = args[pos++]
    const key = arg.slice(2)
    const option = Object.hasOwn(spec, key) && spec[key]
    if (!arg.startsWith('--') || !option || switches.has(key) || key in flags) invalid('Unknown, duplicate or unexpected argument. Use --help.')
    if (option.kind === 'switch') { switches.add(key); continue }
    const value = args[pos++]
    if (!value?.trim() || value.startsWith('-')) invalid(`Missing value for --${key}.`)
    if (option.kind === 'amount' && !/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) invalid('Enter a price such as 49.99 or 50000.')
    if (option.kind === 'integer' && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) invalid('Expected a non-negative integer.')
    if (option.kind === 'choice' && !option.choices.includes(value)) invalid(`Expected ${option.choices.join(' | ')}.`)
    flags[key] = value
  }
  for (const [name, option] of Object.entries(spec)) if (option.kind !== 'switch' && option.required && !(name in flags)) invalid(`Missing --${name}.`)
  if (command === 'auth drive-reconnect plan' || command === 'auth drive-reconnect reconnect') {
    if (switches.has('use-existing')) {
      if (flags.account || flags['client-id']) invalid('Omit --account and --client-id with --use-existing.')
    } else {
      if (switches.has('confirm')) invalid('Drive --confirm requires --use-existing.')
      if (!flags.account || !flags['client-id'] || !flags['app-name'])
        invalid('Supply --account, --client-id and --app-name or use --use-existing.')
    }
  }
  return { command, flags, switches } as Parsed
}
