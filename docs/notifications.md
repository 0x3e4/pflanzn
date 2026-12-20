# Notifications

Pflanzn can tell you when a **reminder** is due, once a day which **plants need water**, and when
**frost or heat** is ahead for your outdoor plants. It
doesn't talk to Telegram, ntfy, Matrix, Discord or mail itself: it hands each message to an
[Apprise](https://github.com/caronc/apprise-api) server, which knows about
[more than a hundred services](https://github.com/caronc/apprise/wiki).

## Setting it up

The compose example has an `apprise` service (the latest `caronc/apprise` image, reachable for the
backend as `pflanzn-apprise`). If you already run Apprise, leave that service out and point
Pflanzn at yours instead. Either way, set in `.env`:

| Variable | What it does |
| --- | --- |
| `APPRISE_URL` | The Apprise server, e.g. `http://pflanzn-apprise:8000` for the bundled one. Empty: notifications are off. |
| `APPRISE_KEY` | A configuration stored in Apprise under this key; Pflanzn posts to `/notify/{key}`. |
| `APPRISE_TAG` | Optional, with `APPRISE_KEY`: only the URLs with this tag. |
| `APPRISE_URLS` | Instead of a key: the notification URLs themselves, comma or space separated (e.g. `ntfy://ntfy.sh/my-plants`). |

Then restart the backend.

**With a key** you keep the targets in Apprise: open its web UI (the compose example publishes it
on `127.0.0.1:8001`), create a configuration under a key such as `pflanzn` and add your URLs there.
**With `APPRISE_URLS`** there is nothing to set up in Apprise; the URLs travel with every message.
They carry tokens, so the admin page shows only their kind ("ntfy, tgram"), never the URLs.

## What gets sent

Admins choose under **Manage → Integrations**:

- **Reminders, when they are due.** A reminder is a note with a *Remind me* date and time (see
  [Timeline, calendar and notes](guide/plants.md#timeline-calendar-and-notes)). It is sent once,
  within a minute of its time, with a link to the plant. Reminders more than two days late (the
  backend was down, or notifications were off) are skipped rather than sent long after the fact.
- **Plants that need water, every day at** a time you pick (08:00 by default, in `TZ`). One message
  lists every plant whose watering schedule says *today* or *overdue*, most overdue first, with its
  [amount](guide/plants.md#how-much-water) ("Fern (today, plenty of water)"). Up to ten plants each
  get a link to their page right below, so one tap opens it; a longer list only links the whole
  *needs water* list, to keep the message short. Links need `DOMAIN`. Plants without a schedule,
  and archived ones, never count. In the winter months the [winter interval](guide/plants.md#winter-interval)
  counts, and a plant [postponed](guide/plants.md#still-moist-ask-tomorrow) because its soil was still
  moist waits until the day it was postponed to. The same message names the plants due for
  [fertilizer](guide/plants.md#fertilizing-schedule) ("Fertilizer due: Monstera, Ficus"); on a day
  when only fertilizer is due, that is the whole message. Nothing is sent when nothing is due.
- **Frost or heat ahead for outdoor plants.** The [weather check](guide/plants.md#rain-counts-as-watering)
  looks 24 hours ahead. When it expects 0 °C or below, or 30 °C or more, each weather zone with
  outdoor plants gets a warning: "Frost ahead: down to −3 °C (27 °F) in Graz", the outdoor plants
  there, and what to do. At most one frost and one heat warning per zone and day, only between 07:00
  and 22:00. Needs `WEATHER_ENABLED=true`.
- **Frost warnings** choose how often frost is worth a message:
    - *When a cold spell starts* (the default): one warning on the first frosty day, then quiet for
      as long as frost keeps coming back. Only after three days without frost in the forecast does
      the next frost count as a new spell. In winter, or where it freezes for weeks, that is one
      message instead of one a day.
    - *Every frosty day*: a warning each day frost is ahead.
    - *Never*: no frost warnings; heat warnings still come.
- **Language**: every message in English or German. *Automatic* follows `LOCALE` (`de-AT` →
  German). It is one setting for everyone, since all messages go to the same Apprise target.

*Send a test* sends the digest as it would look right now, or a short test message when nothing is
due. If it fails, the error says why (Apprise unreachable, or the HTTP status it answered).

With several backend workers, each message still goes out once: a reminder is claimed in the
database before it is sent, and the daily digest and the weather warnings are claimed in Redis.
