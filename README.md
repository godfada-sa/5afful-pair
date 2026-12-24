# 5AFFUL pairing site

Links a WhatsApp number to the bot and hands back a session ID. A person can
link **one number** or **two numbers** in the same visit, and leaves with a
ready-to-upload `index.js` that already has the ID(s) inside it.

```
npm install
npm start                 # http://localhost:3000
npm test                  # unit + API tests (node --test)
node tests/e2e.js         # end-to-end over real HTTP, including a real download
node tests/wiring.js      # every element the page script touches exists in the HTML
```

Deployed at `https://fiveafful-pair.onrender.com` (Render, `autoDeploy` from
`main`). `PORT` and `HOST` are read from the environment; the default is
`0.0.0.0:3000`.

## What the bot uses

```
GET /api/session/{ID}
```

The session route is unchanged: `200` with the creds
object itself for the whole 5-minute life of the ID, `404` after that. See
`PAIR-SITE.md` for the contract in full.

The dashboard and the plugin store add these:

```
POST /api/bot/link|sync|unlink     dashboard relay, "Authorization: Bearer <key the bot made>"
GET  /api/dash/status              is signing in with a number switched on?
POST /api/dash/code|verify         number -> code on WhatsApp -> cookie
GET  /api/store                    every plugin with the SHA-256 of its files
GET  /store/{id}/index.js          and /store/{id}/safful-plugin.json
```

**Add a plugin:** put `index.js` and `safful-plugin.json` in `store/<id>/` and
deploy. Raise `version` to offer an update. A command name must not be one the
bot already has.

**Change a 3D scene:** edit `scenes/scenes.js`, then `npm install && npm run build`
inside `scenes/`. The result, `public/scene3d.js`, is what the site serves.

## What the page uses

```
POST /api/pair                     { method: "code"|"qr", number, number2?, devices?: 1|2 }
                                   -> { job, batch, devices }
GET  /api/job/{job}                single-number state (kept for older pages)
GET  /api/batch/{batch}            state, slot, slots[], sessionIds[], idSecondsLeft, bundle
POST /api/batch/{batch}/retry      start only the number that failed
GET  /api/bundle/{batch}/index.js  the bot's index.js with SESSION_IDS filled in
POST /api/cancel/{job|batch}       { ok: true }
GET  /healthz                      { ok: true }
```

### Two numbers

The numbers are paired **sequentially**: slot 0 starts immediately, slot 1
starts the moment slot 0 links. One person, one phone at a time — a pairing code
that sits unused for four minutes is a code that expires.

The session IDs are issued **at the end**, together, so both start a full TTL at
the same moment. Each slot's ID is *refreshed* rather than re-minted
(`Vault.refresh`), so the ID that was messaged to the person on WhatsApp is the
same one the bundle carries.

### How long a session ID lives

Five minutes by default. Set `SESSION_TTL_MINUTES` in the host's environment to
change it — `10` is the usual choice when the phone is slow or the bot needs a
restart in between. The site reads the value from one place: `/health` reports it,
the page's expiry hint and the WhatsApp copy use it, and the vault wipes the creds
when it runs out. Anything from `1` to `120` is accepted; anything else falls back
to `5`.

A longer window means the creds sit in memory, and stay fetchable by anyone who
has the ID, for that much longer. It does not make an ID reusable by two bots:
the bot marks the ID it used and refuses it afterwards.

A failed number is retried alone (`/retry`), and the number that already linked
keeps its login.

### The download

`GET /api/bundle/{batch}/index.js` answers `200` with

```
Content-Type: text/javascript; charset=utf-8
Content-Disposition: attachment; filename="index.js"
Cache-Control: no-store
```

once every slot is linked, and `404` before that. The body is the bot's own
bootstrap (`lib/template/index.js.tpl`, a verbatim copy of `5AFFUL-V6/index.js`
with two marker lines) with the `SESSION_IDS` block filled in — one ID per line,
main bot first — and the logins themselves, base64, in the `SAFFUL_CREDS` block.
`renderIndex()` refuses to build anything unless the template contains each
marker exactly once and every ID matches
`5AFFUL-[A-HJ-NP-Z2-9]{4}-…`, so a broken template can never ship a file that
silently loses the IDs.

The two blocks do different jobs:

- `SAFFUL_CREDS` is the login. `node index.js` writes it to `session/creds.json`
  before installing anything, so a panel that cannot reach this site — a dead
  host, a blocked outbound, a cold free tier — still comes up linked. An existing
  `session/creds.json` is never overwritten, and a second run of the same file
  says the panel is already linked.
- `SESSION_IDS` is the fallback, and the account list. Every ID is written to
  `session_id.txt`: that file is how the bot learns there is a second number and
  gives it its own account. Writing a spent ID back into it is harmless, because
  the login in the same file marks that ID used (`data/session-id.json`), so
  nothing goes to this site for it on a later start. The second line is written
  with its account name in front (`device-2=…`), so the account the bot creates is
  the same folder the second login was written into.

The file therefore carries a live WhatsApp login. Keep it to the panel it was
made for: do not paste it into a public repo, a gist or a support thread, and do
not leave it in a folder that gets published.

The template also sets, before the bot starts:

```
SAFFUL_PRESERVE_DM_NOTIFICATIONS=true
SAFFUL_PRESENCE_REASSERT_MS=60000
```

so a fresh panel keeps the phone's message notifications working without the
person editing anything.

## Layout

| path | what it is |
|---|---|
| `server.js` | routes, rate limits, static files |
| `lib/vault.js` | session IDs: `put`, `read`, `status`, `refresh`, TTL, `canonical()` |
| `lib/pairing.js` | one pairing job: code or QR, then linked / failed |
| `lib/batch.js` | one visit: 1–2 numbers, sequential slots, IDs at the end |
| `lib/index-template.js` | `renderIndex({ ids, creds })` |
| `lib/template/index.js.tpl` | the bootstrap that gets downloaded |
| `lib/connector.js` | the real WhatsApp side (Baileys) |
| `public/` | the page |

`lib/template/index.js.tpl` is regenerated from `5AFFUL-V6/index.js` whenever
that file changes; the one-off script lives outside this repo
(`%TEMP%/opencode/make-tpl.js`) and asserts every anchor it rewrites is unique.
Whatever regenerates it must keep the two marker lines — `__5AFFUL_SESSION_IDS__`
inside `SESSION_IDS` and `__5AFFUL_CREDS__` inside `SAFFUL_CREDS` — plus
`portSessionIds()` and `portCreds()`. If they are dropped, `renderIndex()` fails
loudly with "must contain … exactly once" instead of shipping a file without the
login.

## Limits

`PAIR_LIMIT` 8 per 10 min per address, `SESSION_LIMIT` 20 per min,
`MAX_JOBS` 40 (jobs + batches). Every JSON answer is `no-store`.

## When linking fails on the host

A job that ends in `failed` before it ever shows a code or a QR is a refused
WhatsApp handshake, not a bug in the page. Since 1.1.2 the failure text carries
WhatsApp's own code and sentence, so it says what happened instead of "check the
internet":

| code | what it means | what to do |
|---|---|---|
| `401` / `403` | WhatsApp refused the link outright | the number already has 4 linked devices, or the attempt was blocked — remove one and retry |
| `405` | WhatsApp rejected the client version | since 1.1.3 this is handled: the version is read from `web.whatsapp.com/sw.js` and retried once. If it still fails, set `PAIR_WA_VERSION=2,3000,<client_revision>` on the host — get the number from `sw.js` (see below) |
| `428` / `503` | the handshake was cut before the code | the host's address is not accepted by WhatsApp — this is what datacenter IPs (Render, Railway, Fly) hit |
| no code at all | the socket never opened | the host cannot reach `web.whatsapp.com` at all |

To read the current `client_revision` yourself:

```bash
curl -s https://web.whatsapp.com/sw.js | grep -o '"client_revision":[0-9]*'
```

The connection version is `[2, 3000, <that number>]`. `GET /api/diag` also shows
the version this host resolved and which source answered.

The same build links fine from an ordinary connection, so when a host is the
problem there are two ways out:

1. **Run the site where the bot runs.** `npm install && npm start` in this
   folder, then point the bot at it:
   `PAIR_SITE_URL=http://localhost:3000` in `config.env`.
2. **Keep the host, add a proxy.** Set `PAIR_PROXY` (or `HTTPS_PROXY`) to
   `http://user:pass@host:port` in the host's environment. The socket and the
   version lookup then go out through that proxy, so WhatsApp sees the proxy's
   address instead of the datacenter's.

Both are environment changes — no code change is needed for either.

## The admin page

Set `ADMIN_PASSWORD` on the host to a password of 12 characters or more, then open `/admin`.
Bots from version 1.5.0 send a signal every 10 minutes: a random number, their version and,
unless the owner switched it off, the owner's WhatsApp username and profile name. A bot
counts as online for 25 minutes after its last signal. The list of bots is only in memory, so it
starts again when the site restarts. The signal can be faked, so take the numbers
as a good estimate.

What the admin sets (updates, messages, paused commands, plugins, blocked entries) and the counts per
day can be kept in a free Upstash Redis database: create one at upstash.com and put its REST address
and token on the host as `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. It holds a short hash
for every bot ever seen (to know a new one), the names of blocked entries, and numbers. No other names.

Bots 1.6.0 and later get at most three things in the answer to their signal: the version to update to,
a message for the owner, and the paused commands with a reason. The update itself always comes from the
official GitHub repo, and only when auto-update is on. There is no way to run a command on a bot from here.

The Instagram tab holds RapidAPI keys ("Social Download All In One") that every bot from 1.7.1 on can use. A bot sends
the link of a post and gets back the addresses of its pictures and videos, which it checks and fetches itself. The
keys never leave the site (`lib/media.js`), links are not logged or kept with the bot that asked, and one bot can ask
for 60 posts a day. The keys are kept in the same database. Without one, set them as `RAPIDAPI_KEYS` on the host, with
commas between them.

## Signing in with a phone number

Set `DASH_SECRET` on the host to a random text of 32 characters or more. It signs the
number key inside every login (`lib/numberkey.js`). Without it the dashboard offers only
the link. Keep it secret and never change it: a new one makes every bot link again.
