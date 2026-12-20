# MCP Server

Pflanzn ships a built-in **Model Context Protocol (MCP)** server, so an AI assistant like Claude
(claude.ai, Claude Desktop, the Claude Code CLI) or any other MCP client can work with your plant
collection in plain language. Instead of opening the app to check what is due, you ask your assistant
"*which plants need water today?*", and it reads Pflanzn directly. If you allow it, it also logs
the watering for you.

The server is mounted at **`/mcp`** on the same host as the rest of Pflanzn (`/api/mcp`, its
address before 2.1, keeps working for existing connections). It has 23 tools:
eleven that read (plants, photos, tags, the care log, the watering plan, reminders, species facts,
rooms, collection figures, garden locations) and twelve that write (log waterings, fertilizing and
other care, postpone a watering, add notes and care advice, create and edit plants and rooms, set
tags, archive). **No tool deletes anything.**

Authentication is **OAuth 2.1**, with no static API key. Pflanzn runs its own authorization server
with Dynamic Client Registration, Authorization Code and PKCE. By default you sign in with your
normal Pflanzn login. You can also send the sign-in to another provider, or use an external
OAuth/OIDC server like authentik. Every connection is tied to a real Pflanzn account, and every write
lands in the audit log.

You'll find the server URL for your instance, with a copy button, under **Manage → MCP**. That page
also checks that OAuth discovery reaches the backend and lists the connected apps, which you can
revoke there.

![Manage → MCP: the server URL with a copy button, the OAuth discovery check and the connected apps](images/pflanzn-mcp.png)

## Enabling the server

MCP is off by default. Two switches turn it on, both backend environment variables. Changing them
needs a backend restart but no image rebuild.

| Variable | Default | What it controls |
| --- | --- | --- |
| `MCP_ENABLED` | `false` | Turns the server on. |
| `AI_ENABLED` | `true` | Master switch for every AI feature. `false` turns MCP off too. |
| `DOMAIN` | — | The public URL of your instance. OAuth metadata and redirects are built from it; without it, the request's own URL is used. |
| `MCP_OAUTH_ISSUER` | — | Use an external OAuth/OIDC server instead of the built-in one. See [How sign-in works](#how-sign-in-works). |
| `MCP_OAUTH_AUDIENCE` | — | Required with `MCP_OAUTH_ISSUER`: the client ID the tokens are issued for. |
| `MCP_LOGIN_PROVIDER` | — | Sign in to the built-in server with another provider instead of the app login: `oidc` or `github`. |
| `MCP_LOGIN_NAME` | — | Name on the sign-in button, for example `authentik`. |
| `MCP_LOGIN_OIDC_URL` | — | `oidc` only: the issuer URL, discovered via `/.well-known/openid-configuration`. |
| `MCP_LOGIN_CLIENT_ID` | — | Client ID at that provider. |
| `MCP_LOGIN_CLIENT_SECRET` | — | Client secret at that provider. |

### Reverse proxy

The MCP endpoint and the two well-known documents MCP clients use to find the authorization server
(`/mcp`, `/.well-known/oauth-*`) have to reach the backend. The frontend container forwards them,
together with `/api`, so a proxy that sends everything to the frontend needs nothing extra. If your
proxy sends `/api` straight to the backend instead, add these two:

```nginx
location ~ ^/(api(/|$)|mcp/?$|\.well-known/oauth-) {
    proxy_pass http://localhost:8000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Forward `/mcp` as it is. Rewriting it to `/api/mcp` breaks the sign-in, because the OAuth metadata
names the path the client used and clients check that it matches. If the documents end up at the
app instead, Manage → MCP shows a warning. The full proxy setup is under
[Getting Started](getting-started.md#reverse-proxy).

## How sign-in works

There are three modes. Pflanzn picks one from your configuration.

**Built-in (default).** Pflanzn is the authorization server. Your MCP client registers itself, you
are sent to Pflanzn's consent page, and you approve with your normal login. Access tokens last one
hour and refresh tokens 30 days. Clients that register but never get approved are removed after a
day. Registration is rate-limited (20 per hour per IP, 200 per hour in total).

**Built-in with a separate login.** Same as above, but the consent page signs you in with
`MCP_LOGIN_PROVIDER` instead of the app login. That is useful when the app uses local accounts but
you want MCP behind your identity provider, or the other way round. Register an app at the provider
with this callback:

```text
https://<your-host>/api/oauth/login/callback
```

For **GitHub**, create an OAuth App under *Settings → Developer settings → OAuth Apps* with that
callback, then set `MCP_LOGIN_PROVIDER=github`, `MCP_LOGIN_CLIENT_ID` and `MCP_LOGIN_CLIENT_SECRET`.
For any **OIDC** provider (authentik, Keycloak, Zitadel, Auth0, Google), register a client with the
callback and the `openid email profile` scopes, then set `MCP_LOGIN_PROVIDER=oidc`,
`MCP_LOGIN_OIDC_URL` and the client credentials. Accounts are matched to Pflanzn users by verified email.

**External OAuth server.** With `MCP_OAUTH_ISSUER` set, Pflanzn doesn't issue tokens. It checks
tokens from that server, which your MCP client gets directly. Set `MCP_OAUTH_AUDIENCE` to the
client ID the tokens are issued for. The token's email must belong to a Pflanzn account, and with
`OIDC_REQUIRE_VERIFIED_EMAIL` it must be verified. A token carrying `pflanzn:read` or
`pflanzn:write` scopes is limited to them. A plain OIDC token gets read and write access.

> [!WARNING]
> **Without sign-in (`AUTH_MODE=no`)**
> When the app itself runs without accounts and no external server is set, the MCP endpoint is open
> too: every caller can read **and** write, without a token. Manage → MCP warns about it. Only run
> it like that on a private network.

## Connecting a client

### Claude (claude.ai and Claude Desktop)

Open **Settings → Connectors → Add custom connector**, give it the name `Pflanzn` and the URL
`https://<your-host>/mcp`. Keep *Sign in now* under Authentication, and under OAuth client choose
**Register automatically**: Pflanzn registers Claude as a client by itself (Dynamic Client
Registration). *Use Claude's published identity* (CIMD) is not supported yet. Click *Add*: a browser
window opens Pflanzn's consent page. Sign in, decide whether Claude may make changes, and click
*Allow*.

### Claude Code

```bash
claude mcp add --transport http pflanzn https://<your-host>/mcp
```

On the first call Claude Code opens the browser for the same consent page. In Claude Code you can
also run `/mcp` to see the connection and sign in again.

### Other clients

Any client that speaks Streamable HTTP and MCP authorization works the same way: point it at
`https://<your-host>/mcp`. For a client without OAuth support, the `mcp-remote` bridge
runs the flow for it (it needs Node.js):

```json
{
  "mcpServers": {
    "pflanzn": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://<your-host>/mcp"]
    }
  }
}
```

The server answers with plain JSON responses and keeps no session, so there is no SSE stream to keep
open.

## Read and write

Reading is always granted. Writing is a choice you make on the consent page: the box *Make changes*
gives the client the `pflanzn:write` scope. Leave it unticked and the client only ever sees the read
tools. To change it later, revoke the app under Manage → MCP and connect it again.

The assistant picks the tools on its own from your question. You never name one yourself.

| Tool | Access | What it does |
| --- | --- | --- |
| `list_plants` | read | Plants with tags, outdoor flags, watering schedule (with the winter interval and the one that applies now) and amount, fertilizing schedule, last watering and fertilizing, and the room each stands in. Filters by name, tag, indoor/outdoor, room, "needs water" and "needs fertilizer". |
| `get_plant` | read | One plant in full: description, tags, watering and fertilizing schedule, toxicity to pets and people, when it was last repotted and its recent care events, watering amount, recent waterings (with the amount given, or the rain or snow that counted), fertilizing, notes, upcoming reminders, latest care advice, photo ids, and its room with light, temperature, humidity and airing. |
| `get_plant_photo` | read | A photo of a plant, so the assistant can look at it. |
| `list_tags` | read | All tags with the number of plants using each. |
| `get_overview` | read | Collection figures, the season, the plants that need water now (with their amount) and fertilizer, reminders of the next 7 days, the plants longest without water, and the latest weather check: rain, snow, the temperature range of the next 24 hours and its frost or heat warning. |
| `get_watering_plan` | read | When each plant with a watering schedule is due in the next N days (default 7), overdue ones first, with its amount, room, the interval of the season and its soil moisture (when a [sensor](guide/plants.md#soil-sensors) reported in the last day), plus the plants due for fertilizer. |
| `list_reminders` | read | Reminders from today until N days ahead (default 14), for all plants or one, and whether each was sent. |
| `get_species_info` | read | What Pl@ntNet and GBIF know about a plant's species: family, genus, common names, traits and pests, links. |
| `get_recent_activity` | read | The care log of the last N days, for all plants or one: waterings, fertilizing, repotting, pruning, pests and treatments, notes, care advice, photos. |
| `list_rooms` | read | The [rooms](guide/locations.md#rooms) on your floor plans with light, temperature, humidity, how often windows are opened, and the plants in each. |
| `list_locations` | read | Garden locations with coordinates and descriptions (when locations are enabled). |
| `water_plants` | **write** | Log a watering for one or more plants, now or at a given time. `amount` (`little`, `moderate`, `plenty`) when you say how much; otherwise each plant's usual amount. |
| `postpone_watering` | **write** | "Soil still moist": push one or more plants' next watering back by N days (default 1, `0` undoes it) without logging one. |
| `fertilize_plants` | **write** | Log fertilizing for one or more plants. |
| `log_care_event` | **write** | Log [other care](guide/plants.md#repotting-pruning-pests) for one or more plants: `repotted`, `pruned`, `pests`, `treated`, `propagated` or `other`, with an optional note and time. |
| `add_plant_note` | **write** | Add a note to a plant's timeline; with `remind_at` it is also a reminder (a date alone means 09:00). |
| `update_note` | **write** | Change a note's text, set or move its reminder, or remove the reminder (`remind_at: null`). Notes are never deleted. |
| `add_care_advice` | **write** | Save care advice the assistant wrote, into the plant's care advice history. |
| `create_plant` | **write** | Add a plant with species, description, tags, watering interval, winter interval and amount, fertilizing interval, whether to fertilize in winter, and its soil sensor with the moisture threshold. Photos are added in the app. |
| `update_plant` | **write** | Change name, species, description, outdoor/rain flags, watering interval, winter interval or amount, fertilizing interval or winter fertilizing, toxicity to pets or people, soil sensor (`sensor_id`) or moisture threshold (`moisture_min`). |
| `update_room` | **write** | Change a room's name, light, temperature, humidity or airing, e.g. a hygrometer reading. A measured value sets the category. Rooms are drawn in the app. |
| `set_plant_tags` | **write** | Replace a plant's tags. Missing tags are created. |
| `set_plant_archived` | **write** | Archive a plant with a reason, or restore it. Its history stays. |

Every write is recorded in the audit log with the account, the tool and the plants or room it touched.

Room details only show up while floor plans are switched on, because they describe the inside of
your home just like the plans do.

## Care advice from your assistant

The MCP tools never call Pflanzn's own AI provider. Your assistant reads what it needs (`get_plant`,
`get_plant_photo`, `get_recent_activity`), writes the advice with its own reasoning, and saves it
with `add_care_advice`. It then shows up on the plant page under *Care advice*, next to the
advice Pflanzn generated itself. This works without `LLM_PROVIDER` or any API key on the server.
`get_plant` includes the room the plant stands in, so dry air or a draughty, often aired room can
go into the advice.

## Example prompts

- *Which plants need water today?*
- *I just watered the monstera and both ficus, log that.*
- *Show me the latest photo of the peace lily. Does it look healthy?*
- *What did I do in the garden last week?*
- *Add a new plant: Calathea orbifolia, tag it living room, water every 5 days.*
- *Look at the rubber plant's history and photo, write care advice and save it.*
- *Archive the basil, it didn't survive the winter.*
- *The hygrometer in the bathroom says 37 %, note that.*
- *Which plants in the living room need water?*
- *Is the bedroom too dark for any of the plants in it?*
- *What do I have to water this week?*
- *The monstera's soil is still moist, ask me again in two days.*
- *Water the ferns every 10 days in winter and fertilize them every 2 weeks.*
- *Which plants are due for fertilizer?*
- *I repotted the monstera into a 21 cm pot today.*
- *Found spider mites on the calathea, sprayed it with neem oil. Log both.*
- *When did I last repot the ficus?*
- *Remind me on Saturday to repot the fern.*
- *Which reminders are coming up? Move the fertilizer one to next Monday.*
- *Tell me about the species of my rubber plant.*

> [!TIP]
> **Keep it behind TLS**
> OAuth only protects the tokens if the connection is encrypted. Run Pflanzn behind HTTPS, and if
> you don't need MCP from outside, restrict `/mcp` at the reverse proxy.
