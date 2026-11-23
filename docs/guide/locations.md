# Locations & Floor Plans

## Locations

Locations are places outside your home that you want to remember: a field, a forest clearing, a
meadow, a public spot where elderflower grows. Each one has GPS coordinates, a type, photos, tags,
notes and harvest times. Locations need `ENABLE_LOCATIONS=true`.

**On the map.** The locations list shows every spot on an interactive map, and each location page
has its own map. *Use my location* fills in the coordinates from your phone's position.

**Harvest times.** Note what can be harvested at a location and when, for example a crop or herb
with its date. Harvest times show up in the location's calendar, next to its photos and notes.

**Identify crop.** Take a photo at the spot and Pl@ntNet names what grows there; pick a result to
set it as the location's crop or herb.

**Description.** Write your own, or let the AI write one with seasonal advice on what to look for
at that spot (see [Identification & AI](ai.md)).

**Visibility.** Every location has a status that decides who sees it, independent of your plants:

| Status | Visible to |
| --- | --- |
| `private` (default) | Logged-in users only |
| `shared` | Logged-in users and share-link viewers |
| `public` | Everyone who may read the collection |

A hidden location hides its photos, tags, notes and harvest times too. The details are under
[Access & Visibility](../access.md#locations).

## Floor plans

A floor plan is a picture of your home with your plants placed on it. You see at a glance where
each plant is and which ones need water, which helps when someone else waters for you.

- An admin turns floor plans on under **Manage → Floor plans** (*Enable floor plans for everyone*).
- Upload a plan, an image of your flat or a sketch, and place plants on it. On a phone, pinch to
  zoom and tap to place.
- A plant's page links to its spot on the plan.

### Rooms

Draw your rooms on a plan to note what the plants in them live with. Under **Edit → Rooms**, tap
**Draw room**, tap the plan at each corner of the room and finish it (or tap the first corner
again). L-shaped rooms work too. Then give the room a name and what you know about it:

| Detail | Choices |
| --- | --- |
| Light | Direct sun, bright and indirect, partial shade, shade |
| Temperature | Cool (under 16 °C / 61 °F), normal, warm (over 23 °C / 73 °F), or a measured value |
| Humidity | Dry (under 40 %), normal, humid (over 60 %), or a measured value in % |
| Windows opened | Rarely, sometimes, often |

Everything is optional. Temperatures are typed and shown in °C or °F as set under
Manage → Customize → *Units*. A measured value sets the category: a hygrometer showing 37 % makes the
room *dry*, which suits cacti and succulents but gives ferns or Calatheas brown leaf tips.

Each room is shaded in a light colour of its own (pick another one in the room's form if you
like). Tap a room's label to see what it's like, which plants are in it and to water the ones
that are due. A plant belongs to the room its spot lies in, so moving it on the plan moves it to
the other room; where rooms overlap, the smaller one counts. The plant's page and its sheet on
the plan name its room. **Redraw** in the room's form changes the outline without losing the
details.

**Rooms are hashtags too.** On the plants list every room is a hashtag of the plants standing in
it: *Bedroom* shows up as `#bedroom`. If you already have a tag of that name (case, spaces, `_` and
`-` don't matter, so `#living_room` matches *Living room*), the two are one hashtag: it lists the
plants with the tag and the plants in the room. A coloured dot per room marks these hashtags; when
two plans both have a *Bedroom*, the hashtag covers both and shows both rooms' colours. Nothing is
added to the plants' tags, and like the plans, room hashtags are only shown to members. On a
plant's page the room is a hashtag link to that list.

Floor plans show the inside of someone's home, so they are for logged-in members only. They never
appear on share links or to anonymous visitors, and the offline cache never stores them.
