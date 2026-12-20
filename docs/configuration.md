# Configuration

Everything is set through environment variables in `.env`, read by the **backend** at runtime. The
frontend fetches its settings from `GET /api/config`, so the prebuilt images work in every setup
without a rebuild. A change needs a restart of the backend, not a new image. The full annotated list
is in [`.env.example`](https://github.com/0x3e4/pflanzn/blob/main/.env.example).

## General

| Variable | Default | What it controls |
| --- | --- | --- |
| `SECRET_KEY` | — | Signs sessions and tokens. Set a long random value. |
| `TZ` | `UTC` | Time zone for dates and the watering schedule. |
| `LOCALE` | `en-US` | Date and number format in the app. |
| `DOMAIN` | — | The public URL, for example `https://plants.example.com`. Links, OAuth and MCP are built from it. |

## Authentication

| Variable | Default | What it controls |
| --- | --- | --- |
| `AUTH_MODE` | `no` | `no` (open), `local` (accounts in Pflanzn) or `oidc` (your identity provider). See [Access & Visibility](access.md). |
| `SHOW_PROTECTED_VIEW` | `true` | With accounts: `true` shows anonymous visitors the login screen, `false` lets them read. |
| `ADMIN_USER`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | — | The first admin account, created on start when there is none. |
| `OIDC_NAME` | — | Name on the sign-in button. |
| `OIDC_PROVIDER_URL` | — | Issuer URL of your identity provider. |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | — | The client at your identity provider. |
| `OIDC_REQUIRE_VERIFIED_EMAIL` | `true` | Refuse logins unless the provider says the email is verified. authentik 2025.10 and later sends `false` by default: map a verified claim there, or set this to `false` if users cannot change their own email. |

## Database and cache

| Variable | Default | What it controls |
| --- | --- | --- |
| `DB_HOST`, `DB_PORT` | `pflanzn-mariadb-1`, `3306` | MariaDB server. |
| `DB_USER`, `DB_PASSWORD`, `DB_NAME` | `pflanzn`, —, `plants_db` | Database account and name. |
| `DB_ROOT_PASSWORD` | — | Used by the MariaDB container on first start. |
| `REDIS_URL` | `redis://pflanzn-redis-1:6379/0` | Sessions and OAuth state. |

## Features

| Variable | Default | What it controls |
| --- | --- | --- |
| `ENABLE_LOCATIONS` | `false` | The [locations](guide/locations.md) section. |
| `AUDIT_ENABLED` | `true` | The audit log under Manage → Audit. |
| `MAX_UPLOAD_MB` | `30` | Largest accepted upload. Match `client_max_body_size` in your reverse proxy. |
| `ENABLE_API_DOCS` | `false` | Swagger UI at `/api/docs`, ReDoc and `/openapi.json`. They map the whole API, so leave them off in production. |
| `SENSOR_TOKEN` | empty | Bearer token for [soil sensor readings](guide/plants.md#soil-sensors) at `POST /api/sensors/readings` (Home Assistant, ESPHome, a script). Empty: no readings are accepted. Use a long random value, e.g. `openssl rand -hex 32`. |

Floor plans are switched on by an admin in the app (Manage → Floor plans), not here.

## AI and identification

| Variable | Default | What it controls |
| --- | --- | --- |
| `AI_ENABLED` | `true` | Master switch: `false` turns off AI texts, identification and MCP. |
| `LLM_ENABLED` | `true` | AI care advice and descriptions. Needs a provider key. |
| `LLM_LANGUAGE` | `german` | Language of the AI texts. |
| `CARE_WEB_SEARCH` | `true` | Claude and OpenAI may search the web for care advice (extra cost per request). |
| `PLANTNET_API_KEY` | — | Species identification through Pl@ntNet. |
| `PLANTNET_LANGUAGE` | `en` | Language of the Pl@ntNet species links. |
| `PLANTNET_DAILY_LIMIT` | `500` | Identifications per day your Pl@ntNet key allows (500 on the free plan). Only for the display in Manage → Integrations; what is left comes from Pl@ntNet itself. |

The provider keys are listed under [Identification & AI](guide/ai.md#providers). The MCP
variables are explained in the [MCP guide](mcp.md#enabling-the-server).

## Notifications

| Variable | Default | What it controls |
| --- | --- | --- |
| `APPRISE_URL` | — | The [Apprise](notifications.md) server that sends reminders and the watering digest. Empty: notifications off. |
| `APPRISE_KEY` | — | A configuration stored in Apprise; messages go to `/notify/{key}`. |
| `APPRISE_TAG` | — | With `APPRISE_KEY`: only the URLs with this tag. |
| `APPRISE_URLS` | — | Instead of a key: the notification URLs, comma or space separated. |

What is sent, and when, is set under Manage → Integrations. See [Notifications](notifications.md).

## Weather

| Variable | Default | What it controls |
| --- | --- | --- |
| `WEATHER_ENABLED` | `true` | The weather check: rain and snow water outdoor plants automatically, and frost or heat in the next 24 hours sends a [warning](notifications.md). Uses Open-Meteo, no key needed. |
| `WEATHER_CHECK_INTERVAL_HOURS` | `1` | How often the weather check runs. |
| `WEATHER_RAINFALL_THRESHOLD_MM` | `10.0` | Precipitation above this (rain and melted snow, in mm of water) counts as watering for plants marked *reaches rain*. |
| `OPENWEATHERMAP_API_KEY` | — | Optional: shows the current weather. |

## Frontend container

These are set on the **frontend** container, not the backend.

| Variable | Default | What it controls |
| --- | --- | --- |
| `BACKEND_UPSTREAM` | `http://pflanzn-backend:8000` | Where `/api`, `/mcp` and `/.well-known/oauth-*` are forwarded, see [Reverse proxy](getting-started.md#reverse-proxy). |
| `DOCS_UPSTREAM` | `http://pflanzn-docs:80` | Where `/docs/` is forwarded, see [Documentation site](getting-started.md#documentation-site). |
| `TRUSTED_PROXIES` | private networks | Addresses or CIDRs whose `X-Forwarded-For` gives the client IP. Set it to your proxy; `none` turns it off. |
| `MAX_UPLOAD_MB` | `30` | Largest upload passed on to the backend; keep it equal to the backend's. |
| `UPSTREAM_RESOLVER` | `127.0.0.11` | DNS server nginx uses to find backend and docs (Docker's own by default). |
| `FRAME_ANCESTORS` | `'none'` | Who may show Pflanzn in a frame (the CSP `frame-ancestors` value), e.g. `'self' https://homeassistant.example.com` for a dashboard. By default nobody. |

> [!NOTE]
> Older `VITE_*` names (`VITE_DOMAIN`, `VITE_AUTH_MODE`, …) still work as fallbacks, but they are
> misleading: the backend reads these variables at runtime, Vite never sees them. New deployments
> should use the names without the prefix.
