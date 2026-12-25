# Changelog

## 1.7.2

- ADDED: the `index.js` people download checks the signature of the bot before it installs it. Files that somebody else changed on GitHub are refused. Put this live only after a signed bot release is on GitHub.

## 1.7.1

- REMOVED on `/admin`: the Instagram tab with the RapidAPI keys. Bots do not need it.

## 1.7.0

- ADDED on `/admin`: Instagram. RapidAPI keys added here are used by every bot on 1.7.1 or later, for posts the public page does not show. The keys stay on the site: a bot sends the link of a post and gets the addresses of its pictures and videos.

## 1.6.0

- ADDED on `/admin`: Message owner, on every bot (1.6.0 and later). Only that owner gets it. It waits 3 days for a bot that is offline.
- ADDED: Try again, for a bot that could not take the newest version, and the reason why (bots 1.6.8 and later).
- FIXED: a bot that was sent one version by hand and never took it was left out of later updates.

## 1.5.4

- The admin password box can be saved and filled in by the browser, and says what goes in it.

## 1.5.3

- The dashboard stays signed in on the same browser (up to 400 days, renewed while it is used), also when the site restarts. It ends with Sign out, or for every browser with `.dashboard off`. Needs `DASH_SECRET`; without it nothing changes.
- Bots on 1.6.3 or later reconnect to the dashboard by themselves after the site restarts.

## 1.5.2

- The picture shown when the site link is shared on WhatsApp is now the 5AFFUL logo.

## 1.5.1

- The line about running bots on the pairing page is shorter.
- A message to bot owners says when no bot online can get it.

## 1.5.0 — the admin can act

- ADDED on `/admin`, for bots 1.6.0 and later (`lib/control.js`): send the newest version from GitHub
  to a few bots, half or all, with a stop button (it also stops by itself when bots fail), or to one bot.
- ADDED messages to bot owners, a notice on this site, pausing a broken command, hiding or
  recommending a plugin, blocking a fake entry, a list of bots and commands with trouble,
  the most used commands and the number of bots per day.
- ADDED `lib/keep.js`: with a free Upstash database the choices and the history survive a restart.
  Without one everything works and starts empty.
- A bot is only ever told a version number, a message for its owner and names of paused commands.

## 1.4.0 — the admin page

- ADDED `/admin`: which bots are online, with the owner's WhatsApp name, version and
  how long, a chart of the last 24 hours, search, and a 3D scene with one light for
  every bot. It needs `ADMIN_PASSWORD` (12 characters or more) on the host; without it
  the page is switched off and nothing is kept.
- ADDED `POST /api/bot/ping`, sent by bots 1.5.0 and later (`lib/online.js`). Everything
  is in memory: a restart starts empty, and a silent bot is forgotten after a day.
- The pairing page says what a running bot tells this site, and how to stop it.

## 1.3.3 — codes after a restart

- FIXED: a site that was shutting down told waiting bots not to listen, so their
  codes could stay away for an hour. They now come back at once.
- A code request waits up to 7 minutes for a bot that is still reconnecting.
- The sign-in page says up front that older bots must be linked once more.

## 1.3.2 — hidden key field

- ADDED a hidden field type for the Settings tab, used for the Gemini key (bot 1.3.0).
  What is typed goes to the bot once; the bot never sends a key back.

## 1.3.1 — paste the dashboard link

- ADDED a box under "With a link" on `/dashboard`, for a link that is on another
  device. It takes the whole link or the bot's whole message.
- FIXED the reason a link did not work could disappear right after it was shown.

## 1.3.0 — sign in to the dashboard with a phone number

- ADDED "With my number" on `/dashboard`: type the bot's number, the bot sends its
  owner a 6-digit code on WhatsApp, type the code. The link still works.
- ADDED a signed number key inside every login made here (`lib/numberkey.js`), so
  this site knows which bot runs on a number without storing anything. It needs
  `DASH_SECRET` on the host; without it only the link is offered. Bots that were
  linked before must be linked once more to use their number.
- The answer is the same for every number, a code works only in the browser that
  asked for it, for ten minutes and five tries, and requests are limited.
- ADDED a 3D phone and lock on the sign-in page.
- ADDED a Settings tab on the dashboard, with a search box. The bot sends the list of
  settings, so new ones need no change here.

## 1.2.0 — dashboard, plugin store and 3D scenes

- ADDED `/dashboard`: manage a bot from the browser. The bot sends its owner a
  one-time link; this site only relays clicks and answers and keeps them in
  memory (`lib/dashboard.js`). A restart of the site signs everybody out.
- ADDED `/store`: the plugins in `store/`, with a SHA-256 of each file that the
  bot checks (`lib/store.js`). Six plugins to start with.
- ADDED real 3D objects (three.js, served from this site, 155 KB compressed).
  Source in `scenes/`; they stop when off screen and stay still for people who
  asked for less motion.
- CHANGED the menu: Pair, Plugin store, Dashboard. The links that went nowhere
  are gone.
- CHANGED the logo: the Safful mark in the header, the tab icon and the 3D scenes.
- FIXED the "Generate pairing code" button sat on top of the note above it.
- CHANGED text files are sent compressed. Baileys 7.2.4.

## 1.1.6 — two numbers: both logins reach their own folder, and the IDs stay in the file

- FIXED a two-device file started only the first number. The downloaded
  `index.js` wrote the main login and stopped reading: the second line of
  `SAFFUL_CREDS` was ignored, and 1.1.5 had also stopped writing the IDs to
  `session_id.txt`. That file is how the bot learns a second number exists
  (`core/autoaccounts.js` needs a second ID there to create the account), so the
  second device had neither a login nor an account and never came up.
- The file now writes every login: device 1 to `session/creds.json`, a second
  number to `accounts/device-2/session/creds.json` — the folder the bot keeps
  that device's session and data in — and it logs each one by number.
- Every ID goes to `session_id.txt` again, and the second line is written as
  `device-2=5AFFUL-…` so the account the bot creates is the same folder the login
  went into (a bare second ID would have been called `account2`).
- A written login also marks its ID used in `data/session-id.json`, the same file
  `core/sessionid.js` reads. Without that, putting the ID back in the file would
  send every start to this site for a login the panel already has — the 404 loop
  1.1.5 was fixing, in reverse.
- An existing `session/creds.json` (or `accounts/device-2/...`) is still never
  overwritten: a panel that is already linked keeps its login, and a restart
  changes nothing.

## 1.1.5 — the downloaded file carries the login, so a panel starts without this site

- `GET /api/bundle/{batch}/index.js` now embeds the logins themselves (base64
  JSON, one line per device) in a `SAFFUL_CREDS` block next to `SESSION_IDS`.
  `node index.js` writes `session/creds.json` from it before it installs or
  starts anything, so a panel that cannot reach this site still comes up linked.
  The reason is concrete: the host the panel pointed at answered `404`, the ID in
  the file was already spent, and the bot printed "the pairing site does not know
  this session ID" on a login that had worked minutes earlier.
- The ID is only written to `session_id.txt` when there is no login to write.
  A session ID is single-use, so writing it down after the panel is linked only
  buys one more round trip to the site on every start. A file with a login now
  starts fully offline.
- An existing `session/creds.json` is never overwritten; a second run of the same
  file logs that the panel is already linked and leaves it alone.
- `lib/vault.js` grew `peek(id)`: the bundle needs the creds without counting a
  download the page would then report to the user.
- The README says plainly that the downloaded file now contains a live login and
  must stay with the panel it was made for.

## 1.1.4 — the session ID lifetime is a setting, not a constant

- `SESSION_TTL_MINUTES` sets how long a session ID stays readable (default `5`,
  accepted range `1`–`120`). Ten is the usual choice when the phone is slow or the
  bot has to restart in between. Nothing else has to change.
- One number drives everything: `/health` reports `sessionMinutes`, the page's
  expiry hint and the WhatsApp copy of the ID read the same value, and the vault
  wipes the creds when it runs out. The hint in the page is no longer the literal
  text "5 minutes".
- The downloaded `index.js` header no longer promises a specific number of minutes.

## 1.1.3 — 405 is a version refusal, and it is now fixed instead of reported

- `code 405: Connection Failure` is WhatsApp rejecting the WhatsApp Web build number the
  client announces, not a network fault. The socket now resolves that number from
  `web.whatsapp.com/sw.js` (`client_revision`) on every first attempt, which is the number
  WhatsApp is currently serving, instead of the library's bundled one (1043857760 in
  baileys 7.0.0-rc14 — several revisions behind, and refused).
- A 405 gets one retry with a freshly looked-up version. If the fresh number is refused
  too, the attempt stops there and says so: the message names the version it sent and
  points at `PAIR_WA_VERSION=2,3000,<client_revision>` rather than telling the operator to
  change hosts.
- `PAIR_WA_VERSION` pins the version explicitly for a host whose egress cannot fetch
  `sw.js` at all. `GET /api/diag` shows the resolved version and where it came from.
- `FLOOR_VERSION` moved to `2,3000,1056930458` (the `client_revision` `sw.js` served on
  2026-12-02) so a fully offline host still announces a build WhatsApp accepts.

## 1.1.2 — linking says why it failed, and a host that cannot reach WhatsApp can be checked

- A pairing attempt that dies before it ever shows a code now reports WhatsApp's own
  close code and sentence instead of "check the internet connection". That message is
  what tells the difference between a refused link (401/403) and a host whose address
  WhatsApp will not answer (428/405/503).
- The retry ladder no longer repeats one guess: the first attempt asks for the current
  WhatsApp Web version, the second asks the library, the third uses the built-in one.
- `dns.setDefaultResultOrder('ipv4first')` — a container with no IPv6 route used to fail
  the socket on the IPv6 address in milliseconds, which looked like a refusal.
- `PAIR_PROXY` / `HTTPS_PROXY` is honoured for the socket, the media fetches and the
  version lookup, so a datacenter host can link through a proxy without a code change.
- `GET /api/diag` answers, in one request, whether this host can reach WhatsApp: the A
  and AAAA records, a TCP connect to 443 on each, the egress address and the site version.
  Cached for 30 seconds.
- `GET /health` now carries `version`, so a deploy is visible without guessing.
- The island no longer says "Linking failed" on its own: it shows the first clause of the
  real reason, and the full sentence stays underneath.
- `lib/template/index.js.tpl` is read as LF, so a Windows checkout hands out the same
  `index.js` a Linux host does (and the bundle tests pass on Windows again).
- The page and its assets are the 5AFFUL set (`safful-*.css` / `safful-*.js`), replacing
  the `tf2-*` files.

## 1.1.1 — index.js without the comment wall, one marker for the second device

- The downloaded `index.js` opens on code: no comment block above the `SESSION_IDS` line.
- One marker line for the second device, so the file is byte-identical for one ID and two.

## 1.1.0 — pair one or two numbers and hand back a ready index.js

- One or two numbers in a single visit, sequential, with the linked one kept when the
  second fails and retried on its own.
- `GET /api/bundle/<batch>/index.js` renders the bot's own bootstrap with the IDs inside.
- Session IDs last 5 minutes and can be read repeatedly until then.
