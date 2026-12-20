# Plants & Watering

Plants are the heart of Pflanzn. Each one has a name, an optional species, photos, tags, a
description and a timeline of everything that happened to it.

![Plants list: photo cards with watering status and buttons to water, add a photo and identify](../images/pflanzn-plants.png)

## The home page

The home page answers one question: **what needs water today?** It lists every plant whose
schedule is due, each with its own *Water* button, and *Water all* waters the whole list in one go.
The clock button beside *Water* (*Tomorrow*) is for soil that is still moist: the plant moves to
*Coming up* as due tomorrow (see [Still moist?](#still-moist-ask-tomorrow)). Below the list,
**Fertilizer due** lists the plants whose [fertilizing schedule](#fertilizing-schedule) is due,
each with a *Fertilize* button.
Beside each plant is how overdue it is and, when the plant has one, its usual
[amount](#how-much-water): one to three drops (*A little*, *Moderate*, *Plenty*). Next to it, *Coming up* shows the plants due next. Below are the collection figures and the most
recently photographed plants, and then three blocks:

- **Lately**: what happened in the last two weeks across all plants. A "Water all" or a rainy day is
  one line; members also see who did it.
- **Care rhythm**: the last twelve weeks, one square per day, darker the more care it got. Point
  at a day, or tap it on a phone, to see what happened; the arrow keys move from day to day.
- **Your areas**: your tags as tiles, with how many plants each has and how many need water.

Next to *Coming up*, **Reminders** lists the reminders of the next two weeks (see
[Timeline, calendar and notes](#timeline-calendar-and-notes)), each with its plant and time.

## Watering schedule

Give a plant a watering interval ("water every N days") and Pflanzn works out when it is due from
the last watering. The badge on the plant tells you where it stands:

| Badge | Meaning |
| --- | --- |
| Overdue | The due date has passed. |
| Water today | Due today. |
| Due tomorrow | Due tomorrow. |
| Due in N days | Not due yet. |

Due plants also appear under the automatic **`#needs_water`** filter on the plants list. It combines
with any tag, so `#office` + `#needs_water` shows the office plants that are due, and
*Water shown plants* waters exactly those, at the time you pick.

Plants without an interval never count as due. When you generate a plant's description with AI, it
also fills in a watering interval and an amount, as long as the plant doesn't have them yet (see
[Identification & AI](ai.md#species-descriptions)).

### How much water

Not every plant wants the same: a cactus gets a sip, a fern a soak. The **Amount** field under the
interval says how much a plant usually gets each time:

| Amount | Meaning |
| --- | --- |
| A little | A small sip, the soil stays barely moist (succulents, cacti). |
| Moderate | Until the top soil is moist. |
| Plenty | Soak it until water runs out of the pot. |

The home page shows the amount next to every plant that is due ("plenty of water"), and so does the
daily [notification](../notifications.md). Every watering you log keeps the amount it was given:
*Water now* records the plant's usual amount, and *Watered earlier or a different amount?* lets you
pick another one for this time. The feed then reads "Plant was watered a little".

### Winter interval

Most houseplants drink much less in winter. Once a plant has an interval, **In winter every N days**
gives it a second one for the winter months (November to February unless an admin
[changed them](../manage.md#winter-months)). In those months the due date, the badge, the home page,
the daily notification and the MCP tools all use the winter interval; leave it empty and the plant
keeps one interval all year.

### Still moist? Ask tomorrow

Not every due plant needs water: the soil can still be moist. When a plant is due, **Soil still
moist? Ask tomorrow** under *Water now* (or the clock button on the home page) postpones it to
tomorrow without logging a watering. The plant page shows *Postponed: soil still moist* with an
*Undo*, and the next watering ends the postponement.

### Soil sensors

A soil moisture sensor in the pot knows better than a calendar. Once readings come in (see
below), **Soil sensor** on a plant's page picks the sensor in its pot and **Water below N %** sets
the threshold. From then on a reading of the last 24 hours decides:

- drier than the threshold: the plant is due now (*Soil is dry*), even if the interval says later;
- moister: it is not due (*Soil still moist*), even if the interval says it is overdue;
- no reading for a day (empty battery, sensor out of range): the interval decides again.

A plant with a sensor and a threshold needs no interval at all. A dry reading taken before you
watered doesn't count; the plant waits for the next one. *Ask tomorrow* still postpones it.

The page shows the latest reading against the threshold, the temperature, a low battery and
the last seven days as a line. The home page and the plant's status line show the moisture
next to the due badge, and the daily notification, the plant sitter page and the MCP tools
go by the sensor too.

#### Sending readings

Set `SENSOR_TOKEN` to a long random value (`openssl rand -hex 32`). Then anything that can make
an HTTP request sends readings to `POST /api/sensors/readings` with the token as a bearer token:

```bash
curl -X POST https://pflanzn.example.com/api/sensors/readings \
  -H "Authorization: Bearer $SENSOR_TOKEN" -H "Content-Type: application/json" \
  -d '{"sensor": "sensor.fern_moisture", "moisture": 34, "temperature": 21.5, "battery": 87}'
```

`sensor` is any id up to 120 characters; it shows up in the sensor list on the plant page after
its first reading. `moisture` (0–100 %) is what the schedule uses; `temperature` (°C),
`conductivity` (µS/cm), `battery` (%) and `at` (when it was measured, ISO 8601, default now)
are optional. Send several at once as `{"readings": [...]}` (up to 500). Readings are kept for a
year.

With [Home Assistant](https://www.home-assistant.io/), one `rest_command` and one automation pass
every change of your moisture sensors on (Mi Flora, ESPHome, Zigbee, …):

```yaml
# configuration.yaml
rest_command:
  pflanzn_reading:
    url: "https://pflanzn.example.com/api/sensors/readings"
    method: post
    headers:
      authorization: !secret pflanzn_sensor_auth   # secrets.yaml: pflanzn_sensor_auth: "Bearer <SENSOR_TOKEN>"
    content_type: "application/json"
    payload: '{"sensor": "{{ sensor }}", "moisture": {{ moisture }}}'

automation:
  - alias: "Pflanzn: soil moisture"
    mode: queued
    triggers:
      - trigger: state
        entity_id:
          - sensor.fern_moisture
          - sensor.ficus_moisture
    conditions:
      - condition: template
        value_template: "{{ trigger.to_state.state | is_number }}"
    actions:
      - action: rest_command.pflanzn_reading
        data:
          sensor: "{{ trigger.entity_id }}"
          moisture: "{{ trigger.to_state.state }}"
```

Without `SENSOR_TOKEN` the endpoint answers 404 and the *Soil sensor* section stays hidden.

## Fertilizing schedule

**Fertilize every N days** puts a plant on a fertilizing schedule, counted from the last time it
was fertilized (a plant that never was is due right away). A due plant gets a green *Fertilize
today* badge, shows up under *Fertilizer due* on the home page and under the automatic
**`#needs_fertilizer`** filter on the plants list, and is named in the daily
[notification](../notifications.md).

Fertilizing pauses in the winter months, when most plants rest: the schedule then reads *Fertilizer
paused for winter*. Tick **Also in winter** for plants that keep growing, like those under a grow
light.

## Toxicity

**Toxicity** records whether a plant is toxic to **pets** and to **people** when eaten or chewed:
*Toxic*, *Safe* or *Not known*. A toxic plant gets a red-outlined badge on its page (*Toxic to
pets*), and the automatic **`#toxic`** filter on the plants list shows every such plant, handy
before a cat or a toddler moves in. Generating the description with AI fills in what is not set
yet; check it for your plant, since species and varieties differ.

## Repotting, pruning, pests

Care besides watering and fertilizing goes in with **More → Log repotting, pruning, pests…**: pick
what was done, add a note if you like ("14 cm pot", "spider mites under the leaves", "neem oil")
and the day, today unless you pick an earlier one.

| Kind | For |
| --- | --- |
| Repotted | A new pot or fresh soil. |
| Pruned | Cut back, shaped, dead leaves removed. |
| Pests found | Spider mites, thrips, fungus gnats … |
| Treated | Against pests or disease, with what. |
| Propagated | Cuttings, division, offsets. |
| Other care | Anything else worth remembering. |

Each entry shows in the plant's activity feed (filter *Care*), with a delete button for mistakes,
and in *Lately* on the home page. Under the watering status the plant page names the latest ones:
"Repotted 8 months ago · Pruned 3 weeks ago". [Care advice](ai.md#care-advice) takes them into
account, so the AI knows the plant was repotted last spring or treated for thrips last week.

## Logging care

On a plant's page:

- **Water now** logs a watering for this moment, with the plant's usual amount. *Watered earlier or
  a different amount?* logs one in the past, or with another [amount](#how-much-water).
- The **watering schedule** fields set or clear the interval ("Water every N days"), the amount and
  a [winter interval](#winter-interval).
- The **fertilizing schedule** sets how often it gets fertilizer (see [below](#fertilizing-schedule)).
- **Toxicity** notes whether the plant is [toxic to pets or people](#toxicity).
- **Environment**: *Outdoor plant*, *Reaches rain* and the *Weather zone* decide whether
  [rain and snow count as watering](#rain-counts-as-watering).
- **Fertilize** logs fertilizing.
- **More → Log repotting, pruning, pests…** logs the rest of a plant's care, see
  [Repotting, pruning, pests](#repotting-pruning-pests).
- **Add photo** adds a photo to the plant's photo timeline. JPG, PNG, WebP and HEIC are accepted;
  every upload is stored in three sizes.
- **More** holds the rest: identification, AI care advice and description, archiving, deleting.

On the plants list, each card has the same quick buttons for watering, adding a photo and
identifying.

You can also **drag photos** from your computer onto the plants list. A dashed frame shows where
they go: drop them on a plant's card (or row) and they are added to that plant; drop them anywhere
else and *Add Plant* opens with them, ready to identify. All photos dropped at once go to the new
plant.

![Plant page: watering status, Water now, Fertilize, Add photo and More, the photo timeline and the activity feed](../images/pflanzn-plant.png)

## Timeline, calendar and notes

The **activity feed** on the plant page lists waterings, fertilizing, photos, notes and care
advice, newest first. It shows the latest six and loads older ones on demand. Waterings tend to
crowd out the rest, so the chips above the feed narrow it down: pick *Notes* to see only notes,
then add more kinds, or *All* to see everything again. Plants outside that get rain have a separate
*Rain* chip, so the rain waterings can be hidden while your own stay. The browser remembers your
choice.

The note button above the feed adds a note, for observations, repotting, pests or anything else.
Give it a **Remind me** date and time and the note is also a **reminder**: it shows under
*Reminders* above the feed and as a dashed day in the calendar, and if
[notifications](../notifications.md) are set up, it is sent when it is due. Click today or a later
day in the calendar and choose *Add reminder* to start one for that day. An assistant connected
over [MCP](../mcp.md) can set reminders too.

AI care advice has its own block above the feed: the newest is open, the earlier ones are under
*Earlier advice*; the feed lists them too, folded. The **calendar** shows all of it by day, each
kind of activity in its own colour. Click a day to see what happened then, with the time of each
entry; members can delete a wrong entry there (a watering logged twice, a photo on the wrong plant).

## Tags, views and search

Tags group plants however you like, by room, by light or by owner. Add and remove them at the top
of a plant's page; Manage → Tags renames and deletes them.

The plants list:

- **Filters** by tag (the chips at the top, `#needs_water`, `#needs_fertilizer`, `#toxic` and
  `#archive` included) and **searches**
  by name, or by species after a click on the switch next to the search box.
- **Sorts** by last watered, next watering, latest photo or id, either way round.
- **Shows** a photo grid, a compact list or, with [floor plans](locations.md#floor-plans) on, the
  plan. The expand button widens the page on a large screen. Manage → Customize sets which view,
  sort and width a device starts with; what you pick on the page is remembered on that device.
- **Water shown plants** waters every plant the current filter shows, at a time you pick.

View, filter and sort are remembered per device.

## Plant sitter

Going away? **Manage → Plant sitter** creates a link for whoever waters your plants: their name, the
last day the link works (at most 120 days ahead) and, if you like, a message ("the watering can is
under the sink"). *Create link and copy it* puts the link on your clipboard; *Share* on a phone
hands it to a messenger.

The link opens a page of its own, made for a phone, without an account and without the rest of
Pflanzn. It greets the sitter, shows your message and lists every plant with a watering schedule:
the ones due today first, each with a photo (so the fern can be told from the other fern), where it
stands (room or *Outside*), how much water and a *Toxic to pets* note where it applies. For each
plant the sitter can tap:

- **Watered**, or *Watered all* for every due plant at once. The watering is logged with the
  plant's usual amount and shows in its feed as "watered by Anna (plant sitter)".
- **Soil still moist**: the plant comes back tomorrow, like [Ask tomorrow](#still-moist-ask-tomorrow).
- **Note**: a message on the plant's timeline, "From Anna (plant sitter): yellow leaves".

That is all a sitter link can do; it can't see archived plants, notes or anything else. The list
under Manage shows when each link was last opened; deleting a link stops it at once, and it stops
by itself after its last day. See [Access](../access.md#plant-sitter-links) for how the link is
protected.

## Archive

A plant that died or was given away can be **archived** with a reason instead of deleted. It drops
out of the normal lists and the watering schedule but keeps its whole history. It stays reachable
under the `#archive` filter and can be restored at any time.

## Rain counts as watering

Outdoor plants marked *reaches rain* are watered automatically when Open-Meteo reports more rain
than your threshold (`WEATHER_RAINFALL_THRESHOLD_MM`). The watering shows up in the feed as
"watered due to rain". This needs `WEATHER_ENABLED=true` and a weather zone: create one with its
coordinates under Manage → Weather, then pick it in the plant's *Weather zone* field. See
[Configuration](../configuration.md#weather).

**Snow counts too**: it melts into the soil. The threshold applies to all precipitation in mm of
water, and 7 cm of snow make about 10 mm. Such a watering reads "watered due to snow (3 cm)", and
Manage → Weather lists rain and snow apart.

Each weather check also looks at the **next 24 hours**: Manage → Weather shows the lowest and highest
temperature ahead and marks *frost* (0 °C or below) and *heat* (from 30 °C). With
[notifications](../notifications.md) set up, every weather zone with outdoor plants gets a warning
naming them, once a day and never at night.

## Statistics

Manage → Statistics shows the collection at a glance:

- **Totals** for plants, waterings, fertilizing, photos and identifications. Waterings,
  fertilizing and photos also show the last 30 days against the 30 before.
- **Watering right now**: how many plants are overdue, due today, due tomorrow, fine for now, or
  have no schedule. *Overdue* and *Due today* open the plants list filtered to them.
- **Care over the past year**: one square per day, darker (in the light theme) the more was
  watered, fertilized or photographed. Hover a day for the details.
- **Waterings per week** for the last twelve weeks, split into waterings by hand and by rain.
- **Plants per tag** and **top species**, each opening the filtered plants list.
- **Most cared for** in the last 90 days, counting only what someone did by hand, and the plants
  **longest without water**.

The calendar and the weekly chart have a *Show as table* view with the same numbers; the other
charts print their numbers next to the bars.

## On your phone

Pflanzn is a PWA: install it from the browser to get an app icon and a full-screen window. On a phone
the navigation moves to a bottom bar with the camera in the middle, and a plant's actions sit right
under its photo. Plants, locations and photos you have already opened stay readable without a
connection.

![Plants list on a phone: two columns with a bottom navigation](../images/pflanzn-mobile-plants.png){ width="320" }
