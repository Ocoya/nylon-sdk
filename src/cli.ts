#!/usr/bin/env node
/*
  The `nylon` CLI: the SDK from a terminal, a CI job or an agent's shell.
  Every command prints the API's JSON on stdout. A failure prints
  `{ "error": { code, message, details } }` on stderr and exits 1.
*/

import { Nylon, NylonError, type CreatePostRequest, type Network, type PostStatus } from './index'

const VERSION = '0.1.1'

const HELP = `nylon ${VERSION}: one API for publishing to every social network

Usage: nylon <command> [options]

Commands:
  profiles [--network x,linkedin] [--q text]   Connected profiles (ids for posting)
  networks [network]                            Limits and options per network
  post --profile <id,id> --text <text>          Publish now, or schedule with --at
       [--media <url>]... [--at <iso>] [--title <t>] [--networks <json>] [--dry-run]
  validate --profile <id,id> --text <text>      Same as post --dry-run: checks, publishes nothing
  posts [--status scheduled] [--limit 25]       Recent posts
  get <postId>                                  One post and its per-network results
  cancel <postId>                               Stop a scheduled post
  retry <postId>                                Republish the targets that failed
  connect <network> [--redirect-url <url>]      A URL a person opens to connect an account

Options:
  --api-key <key>   Or set NYLON_API_KEY
  --api-url <url>   Or set NYLON_API_URL (default https://api.nylon.dev)
  --body <json>     For post/validate: the whole request body as JSON
  --help, --version

Keys: https://www.app.nylon.dev/api   Docs: https://docs.nylon.dev/sdk
`

type Flags = Record<string, string[]>

const parse = (argv: string[]) => {
  const positional: string[] = []
  const flags: Flags = {}

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (!arg.startsWith('--')) { positional.push(arg); continue }

    const [name, inline] = arg.slice(2).split(/=(.*)/s, 2) as [string, string | undefined]
    const next = argv[i + 1]
    const value = inline ?? (next !== undefined && !next.startsWith('--') ? (i++, next) : 'true')
    ;(flags[name] ??= []).push(value)
  }

  return { positional, flags }
}

const one = (flags: Flags, name: string) => flags[name]?.at(-1)
const list = (flags: Flags, name: string) => (flags[name] ?? []).flatMap((value) => value.split(',')).map((value) => value.trim()).filter(Boolean)

const json = (flags: Flags, name: string) => {
  const raw = one(flags, name)
  if (raw === undefined) return undefined
  try {
    return JSON.parse(raw) as unknown
  }
  catch {
    throw new NylonError(`--${name} is not valid JSON.`, { code: 'invalid_request' })
  }
}

const print = (value: unknown) => process.stdout.write(`${JSON.stringify(value ?? { ok: true }, null, 2)}\n`)

const required = (value: string | undefined, what: string) => {
  if (!value) throw new NylonError(`Missing ${what}. Run \`nylon --help\`.`, { code: 'invalid_request' })
  return value
}

const postBody = (flags: Flags): CreatePostRequest => {
  const body = (json(flags, 'body') ?? {}) as Record<string, unknown>
  const profiles = list(flags, 'profile')
  if (profiles.length) body.profile_ids = profiles
  if (one(flags, 'text') !== undefined) body.text = one(flags, 'text')
  if (flags.media) body.media = list(flags, 'media')
  if (one(flags, 'at')) body.scheduled_at = one(flags, 'at')
  if (one(flags, 'title')) body.title = one(flags, 'title')
  if (one(flags, 'link')) body.link = one(flags, 'link')
  const networks = json(flags, 'networks')
  if (networks) body.networks = networks
  if (!Array.isArray(body.profile_ids) || !body.profile_ids.length) required(undefined, '--profile (ids from `nylon profiles`)')
  return body as CreatePostRequest
}

const run = async (argv: string[]) => {
  const { positional, flags } = parse(argv)
  const [command, arg] = positional

  if (flags.version) return void process.stdout.write(`${VERSION}\n`)
  if (!command || flags.help || command === 'help') return void process.stdout.write(HELP)

  const nylon = new Nylon({ apiKey: one(flags, 'api-key'), baseUrl: one(flags, 'api-url') })

  switch (command) {
    case 'profiles':
      return print(await nylon.profiles.list({
        network: flags.network ? list(flags, 'network') as Network[] : undefined,
        q: one(flags, 'q'),
        limit: one(flags, 'limit') ? Number(one(flags, 'limit')) : undefined,
      }))
    case 'networks': {
      const networks = await nylon.networks.list()
      if (!arg) return print(networks)
      const match = networks.find((network) => network.network === arg)
      if (!match) throw new NylonError(`Unknown network "${arg}". Run \`nylon networks\` for the list.`, { code: 'not_found' })
      return print(match)
    }
    case 'validate':
      return print(await nylon.posts.validate(postBody(flags)))
    case 'post':
      return print(flags['dry-run'] ? await nylon.posts.validate(postBody(flags)) : await nylon.posts.create(postBody(flags)))
    case 'posts':
      return print(await nylon.posts.list({
        status: one(flags, 'status') as PostStatus | undefined,
        limit: one(flags, 'limit') ? Number(one(flags, 'limit')) : undefined,
      }))
    case 'get':
      return print(await nylon.posts.get(required(arg, 'a post id')))
    case 'cancel':
      return print(await nylon.posts.cancel(required(arg, 'a post id')))
    case 'retry':
      return print(await nylon.posts.retry(required(arg, 'a post id')))
    case 'connect':
      return print(await nylon.connections.create({ network: required(arg, 'a network'), redirect_url: one(flags, 'redirect-url') }))
    default:
      throw new NylonError(`Unknown command "${command}". Run \`nylon --help\`.`, { code: 'invalid_request' })
  }
}

run(process.argv.slice(2)).catch((error: unknown) => {
  const body = error instanceof NylonError
    ? { error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}), ...(error.requestId ? { request_id: error.requestId } : {}) } }
    : { error: { code: 'internal_error', message: error instanceof Error ? error.message : String(error) } }
  process.stderr.write(`${JSON.stringify(body, null, 2)}\n`)
  process.exit(1)
})
