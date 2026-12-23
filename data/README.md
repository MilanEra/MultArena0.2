# MultArena Data

## Current approach

Start with a small, practical data set and extend it when the calendar needs more information. Do not pre-build a world football encyclopedia.

## Structure

```text
data/
  manifest.json
  football/
    competitions.json
    clubs.json
    events.json
```

- `manifest.json` lists sports currently available in the data layer and points to their files.
- `football/competitions.json` contains the selected men's senior club competitions.
- `football/clubs.json` contains the 96 clubs from the supplied list, grouped into their five national leagues.
- `football/events.json` is intentionally empty until actual match/event schedules are supplied or sourced and verified.

## Football scope for this stage

- Men's senior club football only.
- National leagues: Premier League (England), Serie A (Italy), La Liga (Spain), Ligue 1 (France), Bundesliga (Germany).
- Domestic cups: FA Cup, EFL Cup, Coppa Italia, Copa del Rey, Coupe de France, DFB-Pokal.
- UEFA club competitions: Champions League, Europa League, Conference League.
- No women's competitions.
- No national teams, youth teams or junior teams yet.
- Cities, stadiums, organizations, player profiles and detailed geography are not separate data entities at this stage. Add them only when real calendar records require them.

The user's label “League Europe” has been interpreted as UEFA Europa League and retained as `sourceLabel` for traceability.

## Club list

Imported 96 club names from the supplied file:

| League | Clubs |
|---|---:|
| Bundesliga | 18 |
| Premier League | 20 |
| La Liga | 20 |
| Ligue 1 | 18 |
| Serie A | 20 |
| **Total** | **96** |

Only club names and country groupings were imported. The attached table also contained standings and player-related values; those were not copied because they are dynamic, were not requested for the initial calendar catalog, and are not needed to identify clubs.

Names are preserved as supplied. Abbreviated names such as “Gladbach”, “Nottingham”, “Dep. A Coruña” and “Racing Sant” have not been silently expanded. They can be canonicalized later when team identity/logo/source data is added.

## Event record direction

When actual fixtures are added, each event should reference IDs rather than duplicate club and competition details. A minimal match record can look like this:

```json
{
  "id": "unique-match-id",
  "eventType": "match",
  "competitionId": "eng-premier-league",
  "homeClubId": "eng-arsenal",
  "awayClubId": "eng-chelsea",
  "startAt": "2027-01-15T20:00:00Z",
  "timeZone": "Europe/London",
  "status": "scheduled",
  "venueName": null,
  "cityName": null,
  "sourceUrl": null,
  "lastVerifiedAt": null
}
```

The example is illustrative only; it is not a real fixture. Timed events must use an unambiguous ISO 8601 timestamp and an IANA timezone. Venue and city can remain plain optional text fields until there is a practical reason to create shared catalogs.

## Validation

Run from the project root:

```bash
npm run check
npm test
```
