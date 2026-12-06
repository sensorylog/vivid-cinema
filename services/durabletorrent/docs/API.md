# API and setup

HTTP API, public read-only access, admin token, free-only safeguards, cf deployment and self-test.

## UI and HTTP API

`GET /` serves **DurableTorrent**, a single-page UI built around a live piece map:

- Drag a `.torrent` file or a magnet link onto the drop zone.
- Inspect a `.torrent` or resolve a magnet's metadata first, then choose exactly which files to download.
- Paste a magnet link; extra trackers can be supplied if the magnet has none.
- Watch verified pieces fill the map in amber, along with peers, speed, time left, trackers, bytes and storage.
- Use the **Free-only safeguards** toggle (on by default) to keep one task and the R2 bucket inside conservative free-tier caps.
- The main panel estimates how large a file can be for a given keep time; at download time a notice shows the latest free-tier pickup date and files are deleted automatically then.
- Add HTTP(S) trackers to a running task.
- Download the completed output or its manifest.
- Staging is merged into the output and deleted automatically; a manual "Clean staging" action is available for older tasks.
- Browse/delete individual R2 objects, or use "Delete all" to remove every task and object.
- In free mode, see a GB-month quota bar, the latest pickup time, and an estimate of how much another file could be downloaded for a chosen keep time; otherwise see a rough cost estimate.
- Optional admin token stored in `localStorage`; readers can browse without it.
- Open `/?task=<infoHash>` to return to a transfer by its info hash.

The visual direction follows Anthropic's open-source
[`frontend-design` skill](https://github.com/anthropics/skills/tree/main/skills/frontend-design):
a cool graph-paper field, a serif wordmark and readout numerals, one dark
instrument panel for the piece map, and no card-kit chrome. Everything is
inline; there are no external fonts or build-time UI assets. See
[`docs/DESIGN.md`](docs/DESIGN.md) for the token system and wireframe.

### API

Create from a `.torrent` (raw body):

```bash
curl -X POST --data-binary @example.torrent \
  "https://YOUR-WORKER.workers.dev/api/torrents?files=0,2&trackers=https://tracker.example/announce"
```

Create from a magnet (needs an HTTP(S) tracker):

```bash
curl -X POST https://YOUR-WORKER.workers.dev/api/magnets \
  -H 'content-type: application/json' \
  -d '{
    "magnet": "magnet:?xt=urn:btih:<hash>&tr=https://tracker.example/announce",
    "trackers": ["https://backup.example/announce"]
  }'
```

Other endpoints:

```text
POST   /api/torrents/inspect          parse a .torrent and return its file list
POST   /api/magnets/inspect           resolve magnet metadata and return its file list
GET    /api/torrents/:infoHash        status + usage + estimatedCost
GET    /api/torrents/:infoHash?bits=1 status + hex verified bitfield
POST   /api/torrents/:infoHash/start
POST   /api/torrents/:infoHash/pause
POST   /api/torrents/:infoHash/tick   run one scheduler cycle (debug)
POST   /api/torrents/:infoHash/trackers  { "urls": ["https://..."] }
POST   /api/torrents/:infoHash/cleanup   delete staging for a completed transfer
POST   /api/torrents/:infoHash/expire    delete the output and manifest now
GET    /api/torrents/:infoHash/download
GET    /api/torrents/:infoHash/stream    range-stream a single video/audio file
GET    /api/torrents/:infoHash/manifest
DELETE /api/torrents/:infoHash        delete the session and its R2 objects
DELETE /api/all                       delete every task and every R2 object
GET    /api/files?all=1&prefix=       list R2 objects (max 10,000 per call)
GET    /api/files/object?key=...      stream one R2 object
DELETE /api/files/object?key=...      delete one R2 object
GET    /api/cost                      R2 object count, bytes, storage estimate
GET    /health
GET    /api                            API description
```

### Read-only public access

Reads are public:

- the UI at `/`
- `GET /api`, `GET /api/torrents/:id`, `GET /api/torrents/:id?bits=1`
- `GET /api/torrents/:id/download`, `GET /api/torrents/:id/stream`, `GET /api/torrents/:id/manifest`
- `GET /api/files`, `GET /api/files/object`, `GET /api/cost`

Every mutation requires an admin token:

```text
Authorization: Bearer <API_TOKEN>
```

That covers all `POST` routes (create torrent, magnet, start, pause, tick,
trackers, cleanup, inspect) and all `DELETE` routes (task, R2 object, delete all).
`GET /api` reports the current mode in `auth.mutations` (`admin-token` or `open`).

The UI's **Admin token for changes** box stores the token in `localStorage` and
attaches the header. Read-only visitors see the piece map, status, files and
downloads, but the start/pause/delete/tracker controls are disabled. If
`API_TOKEN` is not configured, mutations are open.

### Inline playback

The UI shows a `<video>` or `<audio>` player when the selection is **exactly
one complete, non-padding media file**. The player uses
`GET /api/torrents/:id/stream`, which supports one HTTP `Range` request at a
time.

- Reads are public, like downloads.
- The player appears only after at least one piece is verified. Calling
  `/stream` before that returns `409` instead of holding the request open.
- Playback starts while the task is downloading: the stream reads verified
  staging pieces and waits for the next piece to arrive.
- The first chunk is prefetched before headers are sent. If the requested range
  is not downloaded yet, the endpoint returns `409` rather than a `206` whose
  body later errors.
- Later gaps wait up to 30 seconds. Seeking far ahead can still time out.
- R2 reads are gated by the Durable Object's verified bitmap, so missing
  staging pieces do not cause repeated 404 probes.
- For media selections, pieces are downloaded in ascending order so the player
  can buffer from the beginning.
- After completion, the stream falls back to the final R2 output object; staging
  cleanup does not interrupt an active player.
- `Range` returns `206`; no range returns `200`.
- Multi-file selections, byte-range selections, and selections that trim a file
  are not playable because the output is a concatenated/partial object.
- No transcoding/HLS: codec support depends on the browser. A direct stream
  link is shown as a fallback.
- Expired output returns `410`, and the player is hidden.

### Free-only safeguards

The UI toggle is on by default, and the Worker also defaults `freeOnly` to true
when the flag is absent. It applies conservative caps:

| Resource                          | Free-only cap                                                   |
| --------------------------------- | --------------------------------------------------------------- |
| Output per task                   | bounded by the 9 GiB bucket budget (about 4.5 GiB with staging) |
| Selected pieces per task          | 4,096                                                           |
| Total pieces in the torrent       | 20,000                                                          |
| Piece length                      | 2 MiB                                                           |
| Peers per wave                    | 4                                                               |
| Verified bytes per wave           | 4 MiB                                                           |
| R2 bucket usage before a new task | 9 GiB safety budget                                             |
| Automatic retention               | 1–720 hours, default 720; free allowance caps it                |

The 9 GiB bucket budget is a peak-storage guard, not a Cloudflare billing
tier. 9 GiB is about 9.66 GB, deliberately just under the 10 GB free
allowance; 10 GiB would be 10.74 GB. It also leaves room for the torrent file,
manifest, concurrent tasks, and the staging/output overlap.

**R2 is billed in GB-month, not by instantaneous GB or by the hour.** Cloudflare
calculates a GB-month from the average of the **daily peak** storage over the
billing period. This PoC therefore uses a conservative daily-peak estimate:

```text
gbMonth for one object = sizeGB × billableDays / 30
billableDays = max(1, ceil(ageHours / 24))
```

Any part of a day counts as a full day. A 200 GB object kept for one hour is
therefore estimated at `200 × 1 / 30 = 6.67 GB-month`, not `200 / 720`. It leaves
about 3.33 GB-month of the 10 GB-month free allowance; keeping it a second day
would exceed the free allowance.

Retention is automatic. The UI shows a quota notice when a transfer is created:

> Free tier: take the file before **date**. It will be deleted automatically at
> that time.

For a queued/downloading task it shows an estimate based on the selected output
size and current bucket usage. The Durable Object computes the exact deadline
when finalization completes:

- `freeTotalDays = 1 + floor(remainingGbMonth × 30 / outputGB)`
- `expires_at = completion + min(720h, freeTotalDays × 24h)`

The main panel also has a **R2 free allowance estimate** calculator: enter a
file size in GB and a keep time in days; it shows the GB-month used, the maximum
size for that duration, and the maximum days for that size. The size input
increments in 10 GB steps.

`expires_at` is stored on the task. A completed-task alarm deletes the output and
manifest at that time and keeps the small `.torrent` + task metadata. The UI then
shows “Files expired and were deleted.” This bounds a short-lived large object
instead of relying on a background billing system.

The UI shows a quota bar instead of the itemised cost table:

- projected GB-month at the requested keep time, against the 10 GB-month free
  allowance;
- room for another download kept for that many days;
- how many days the free allowance lasts at the current size;
- how long the current bucket can stay at this pace.

This is a safety policy, not a billing guarantee. Cloudflare's free allowances
are account-wide and include Workers requests, Durable Object requests/duration,
SQLite rows, and R2 Class A/B operations; there is no global ledger in this PoC.
The R2 storage check and expiry are the concrete quotas enforced per task.

There is **no fixed per-task output cap** in free-only mode. R2 is billed by
GB-month, so a task's size is bounded by the 9 GiB bucket safety budget (which
reserves two copies for staging and the final output) and by the retention
calculation. With an empty bucket this allows about 4.5 GiB of output. Staging
and the final output coexist briefly, so a much larger task still needs
`freeOnly=0` and is **not** guaranteed to stay inside the free allowance with
this staging design. Turn the toggle off (or send `freeOnly=0`) to bypass the
per-task caps; doing so requires the admin token.

---

## Setup with Wrangler

Requirements: Node.js 22 or newer and a Cloudflare account. Workers Paid is recommended for realistic torrent parsing and piece verification; the Free plan's 10 ms CPU limit may be too restrictive.

```bash
cd services/durabletorrent
npm install
npx wrangler login
npm run typecheck
```

Create the R2 bucket configured in `wrangler.toml`:

```bash
npx wrangler r2 bucket create vivid-durabletorrent-blobs
```

Set the API secret before deploying. Every `/api/*` endpoint requires this token; only `/health` is public.

```bash
npx wrangler secret put API_TOKEN
npx wrangler dev
npx wrangler deploy
```

The deployed Worker is named `vivid-durabletorrent`, its Durable Object class is `TorrentSession`, and its R2 binding is `BLOBS`. The Worker does not deploy automatically from this repository.

After deployment, configure the Vivid Cinema Cloudflare Pages project with these server-side secrets:

- `VIVID_DURABLE_TORRENT_URL`: the HTTPS Worker origin
- `VIVID_DURABLE_TORRENT_TOKEN`: the same value entered for `API_TOKEN`

Optional full-engine fallback: configure `VIVID_DOWNLOAD_BRIDGE_URL` and `VIVID_DOWNLOAD_BRIDGE_TOKEN` for the existing Node WebTorrent bridge. The browser never receives either service token.

Do not expose these tokens in frontend variables or source code. Review Cloudflare plan limits, R2 usage, retention and egress costs before enabling public downloads.

For deployment without a local command line, use the manual GitHub Actions workflow **Deploy Vivid DurableTorrent Worker** after the PR is merged. Add repository secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and `VIVID_DURABLE_TORRENT_API_TOKEN`, then dispatch the workflow with its explicit confirmation enabled. It creates the R2 bucket if needed and deploys the Worker. It does not run automatically on push or merge. Pages secrets still need to be added in the Cloudflare Pages dashboard.

---

## Upstream validation note

The upstream DurableTorrent project reports a SHA-256-verified real-swarm test using an 8,388,607-byte subset of a Debian installer ISO. That test was performed by the upstream author, not by Vivid Cinema. Vivid still requires its own end-to-end test after the Worker and Pages secrets are provisioned.
