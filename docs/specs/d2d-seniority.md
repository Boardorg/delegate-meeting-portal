# Spec: Seniority in delegate matching

Status: **Draft** (when approved: **Approved by <name>, <YYYY-MM-DD>**)
Author: Peter Wiley
Branch: `feat/d2d-seniority`
Process: [agent pipeline](../agent-pipeline.md)

The rules in [`AGENTS.md`](../../AGENTS.md) apply. Don't repeat them here.

## Problem

D2D matching compares Networking Profile answers only. Job titles don't count.
The event team asked for "title + seniority level" to be part of matching.
In the NALES preview run on 2026-12-29, all 27 pairs scored 87 or more, but some were far apart in level.
Examples are a Manager with a Vice President, and a Director with a Training Coordinator.

## Decisions

This replaces the part of decision 5 in [d2d-and-roundtable-matching](d2d-and-roundtable-matching.md) that says no other Salesforce data is used.

1. **Each delegate's level is worked out from their job title.** From lowest to highest, the levels are Individual contributor, Manager, Senior Manager, Director, Senior Director, VP, SVP/EVP and CXO.
2. **Fixed keyword rules decide the level.** They are checked from the highest level down, so a title with two levels gets the higher one. "SVP, Director of Organizational Development" is SVP/EVP. The same title always gets the same level, and no delegate data goes to a new service.
3. **Unclear titles get no level and show as "Needs review".** Examples are "Head of", "Lead", "Managing Director", "General Manager" and an "Officer" who isn't a "Chief". The portal doesn't guess.
4. **Starting choices for the event team to confirm.** AVP is VP. Associate Director is Director. Executive Director is Senior Director. Business Partner is Individual contributor.
5. **Similar levels match better.** The same level gets full points, one level apart gets half, and anything further apart gets none. This is how company size already works.
6. **It is a preference, not a rule.** Two delegates far apart in level can still be paired when they share enough else. A delegate with no level gets no seniority points, the same as an unanswered question.
7. **It is one more item in the Matching Settings priority lists, and it starts turned off.** Matches don't change until an admin turns it on. D2D and roundtables have separate lists, so it can be on for one and off for the other.
8. **It doesn't count toward profile completeness.** A title isn't a profile answer, so it never affects how ties are broken.
9. **The admin Delegates page shows each delegate's title and level**, so the event team can check the levels before they are used.

## Scope

### Data

No database changes. The question lists are already stored as `jsonb`, and a list saved before this change gets seniority added at the end, turned off.

### Logic

- `lib/attendees/seniority.ts` (new): the levels and `seniorityFromTitle`. Pure.
- `types/index.ts`: `AttendeeProfile` gains an optional `seniority`.
- `lib/attendees/loader.ts`: sets it for delegates, so mock and Salesforce data both get it.
- `lib/matching/questions.ts` and `lib/matching/settings.ts`: the new `seniority` item, off by default.

### UI

- `/admin/delegates`: Title and Seniority columns. Both sort, and search also matches the title.
- `/admin/matching-settings`: the new item appears in both priority lists with no change to the form.

## Out of scope

- A hard limit, such as never pairing people more than two levels apart.
- Matching on job function, such as HR with HR.
- Correcting one person's level by hand.
- A seniority column in the CSV downloads. There are two versions of those, and that choice is still open.

## Acceptance criteria

Each one must be covered by a unit test unless it is marked manual.

1. Real NALES titles get the expected level, including short forms such as "SVP", "AVP", "Sr." and "Mgr.".
2. A title with two levels gets the higher one.
3. An unclear or blank title gets no level.
4. Words for someone else's level don't count. "Executive Assistant to the CEO" is not a CXO.
5. The same level scores full points, one level apart scores half, and further apart or unknown scores none.
6. With the default settings seniority is off, and two delegates' levels don't change their score.
7. A saved question list from before this change gets seniority added, turned off.
8. A level doesn't count toward profile completeness.
9. With seniority on, the engine prefers a pair at the same level over an otherwise equal pair far apart.
10. The Delegates list shows title and level, sorts levels by rank, and searches titles.
11. **Manual.** Turning seniority on and running D2D changes the pairs, and reasons say "Same seniority" or "Similar seniority".

## Manual check

Never push meetings to Cvent during this check.
A D2D run replaces the unpushed D2D meetings in the preview database.

1. Open **Delegates**. Sort by Seniority and check the levels, starting with "Needs review".
2. Run D2D with seniority off and save the results.
3. In **Matching Settings**, turn on "Seniority (from job title)" for D2D, move it near the top and save.
4. Run D2D again and compare the pairs.

## Rollout

1. There are no migrations.
2. Once the event team has confirmed the levels, an admin turns seniority on for the event and sets its place in the list.
