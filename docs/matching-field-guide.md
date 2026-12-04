# Meeting Matching: A Field Guide

This guide explains how the portal decides who meets whom at an event.
It covers the three matching engines:

| Engine                      | What it makes                                                | Where you run it                                     |
| --------------------------- | ------------------------------------------------------------ | ---------------------------------------------------- |
| **Sponsor meetings** (S2D)  | One-on-one meetings between a sponsor company and a delegate | **Sponsor Meetings** page, **Run Scheduling Engine** |
| **Delegate meetings** (D2D) | One-on-one meetings between two delegates                    | **Delegate Meetings** page, **Run D2D Matching**     |
| **Roundtables** (D2D)       | Small group tables of delegates                              | **Roundtables** page, **Run Roundtable Grouping**    |

The guide has three parts:

1. [What makes a good match](#part-1-what-makes-a-good-match). A plain-language primer.
2. [How the engines work](#part-2-how-the-engines-work). The steps, the limits, and the settings you can change.
3. [Troubleshooting](#part-3-troubleshooting). Why a meeting didn't happen, what you'll see, and how to fix it.

> **Run them in order.** Sponsor meetings first, then delegate meetings, then roundtables.
> Each engine works around the meetings the earlier ones made.
> You can run them out of order, but the portal will warn you, and you'll probably need to re-run the later ones.

---

## Part 1: What makes a good match

### Sponsor meetings

A good sponsor meeting is one **both sides want**, at a time **both are free**, at the **sponsor's booth**.

The things that matter most, in order:

1. **Both sides asked for it.** When a sponsor requests a delegate _and_ that delegate picked the sponsor, it's a "mutual" match. These are booked first.
2. **How much they want it.** Sponsors rate each request from 1 to 5. A 4 or 5 is "high interest" and gets booked early. A delegate's pick always counts as a 4.
3. **What the sponsor paid for.** Each sponsor company has a meeting maximum from its sponsorship package. The portal never books past it.
4. **Fairness between sponsors.** Every sponsor gets a share of its meetings before anyone gets all of them. A sponsor can't use up the best delegates in one go.
5. **Fairness for delegates.** A delegate can only have so many sponsor meetings. No delegate gets overloaded.
6. **Variety.** A sponsor meets at most 2 delegates from the same company.
7. **A free time at the booth.** Each sponsor meets only at its own booth. There has to be an open time there when the delegate is also free.

**Where this comes from:**

| Factor                                                                    | Source                                                                                     |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Sponsor requests and interest levels (1–5)                                | Sponsors, in the portal. Admins can also add or edit them on **Sponsor Meeting Requests**. |
| Delegate picks ("people to meet")                                         | The delegate's Networking Profile, in Salesforce                                           |
| Meeting maximum, booth number, package (Diamond or not), meetings at once | The sponsor's Opportunity in Salesforce                                                    |
| Available times, booths, room per time                                    | Cvent                                                                                      |
| Who is registered                                                         | Cvent. Only people with the status **Accepted** can be in a meeting.                       |

### Delegate meetings

A good delegate meeting pairs **two people who answered their Networking Profile alike**.

1. **Shared answers.** The more they have in common, the higher their match score (0 to 100).
2. **The questions that matter most.** Admins rank the profile questions. Higher questions count for more.
3. **Different companies.** Two people from the same company are never paired.
4. **Room in their day.** Each delegate has a meeting limit, counting sponsor meetings too.
5. **A free time for both.**

Only the multiple-choice answers are used. Free-text answers, blanks, "Other" and "Undisclosed" never count.

**Where this comes from:**

| Factor                                 | Source                                |
| -------------------------------------- | ------------------------------------- |
| Profile answers                        | The Networking Profile, in Salesforce |
| Which questions count, and their order | **Matching Settings** page            |
| Meeting limits and minimum score       | **Matching Settings** page            |
| Available times                        | Cvent                                 |

### Roundtables

Roundtables are for **delegates who have no meetings at all**. They make sure no one is left with an empty schedule.

A good table is a group of people who **share interests**, from **different companies**, with tables **spread evenly**.

1. **Shared answers with the rest of the table.** Same scoring as delegate meetings, averaged across the table.
2. **No colleagues at one table.** Two people from the same company never sit together.
3. **Even tables.** Tables fill up a seat at a time, so they stay about the same size.
4. **Tables that differ from each other.** Each table starts with someone different, so the tables don't all look alike.

The portal groups people first. You add each table's theme afterwards.

**Where this comes from:**

| Factor                                                               | Source                                |
| -------------------------------------------------------------------- | ------------------------------------- |
| Profile answers                                                      | The Networking Profile, in Salesforce |
| Seats per table, alternates per table, minimum score, question order | **Matching Settings** page            |
| The tables themselves (one per time and location)                    | Cvent                                 |

---

## Part 2: How the engines work

### Before any engine runs: the Cvent setup

All three engines read their available times from Cvent.
Each time in Cvent belongs to an **appointment type**.
On **Event Settings**, each appointment type is mapped to a meeting kind:

| Meeting kind         | Used by                                                    |
| -------------------- | ---------------------------------------------------------- |
| Sponsor to delegate  | Sponsor meetings                                           |
| Delegate to delegate | Delegate meetings                                          |
| Delegate group       | Roundtables                                                |
| Ignore               | Nothing. Use this for types the portal should never touch. |

A type left as **Not mapped** is also unused, and the run report reminds you about it.

Other things the portal takes from Cvent:

- **Days.** The earliest date with times is Day 1, the next is Day 2. Sponsor and delegate meetings only use Days 1 and 2.
- **Room per time.** Cvent's "max appointments at the same time" for that location, minus anything already booked there.
- **Existing appointments.** Anything already in Cvent, pushed by the portal or made by hand, counts as busy time. The engines schedule around it.
- **Registration status.** Anyone not **Accepted** in Cvent is left out.

### Every run replaces, but keeps what's pushed

When you run an engine, it throws away that engine's meetings that **have not been pushed to Cvent yet** and makes fresh ones.
Meetings already **pushed to Cvent are kept**. They count as busy time and toward everyone's limits.
Running one engine never deletes another engine's meetings.

---

### Engine 1: Sponsor meetings

#### Step 1. Checks before the run

The run stops, and changes nothing, if:

- No sponsors or no delegates were loaded.
- No appointment type is mapped to "Sponsor to delegate", or Cvent returned no times for it.
- The event's booth mapping can't be read.

If some sponsors have a booth or package problem, you'll get a warning first. Those sponsors will get no meetings.

#### Step 2. Gather the requests

The engine collects:

- Every sponsor request from the portal, with its 1–5 interest level.
- Every delegate's "people to meet" picks from their Networking Profile, each treated as a request at level 4.

A sponsor's reps are treated as **one company**. Requests from any rep count for the whole company, and the company shares one meeting budget.

#### Step 3. Work out each sponsor's limits

**Meeting maximum.** Taken from the sponsor's Opportunity in Salesforce, in this order:

1. `Cvent_Maximum_Meetings__c`, if it's filled in.
2. Otherwise `Meetings__c` (purchased) plus `Cvent_Bonus_Meetings__c` (bonus), if either is filled in.
3. Otherwise a default: **8 for Diamond** packages, **5 for everything else**.

A value of **0** is not blank. A sponsor with 0 gets no meetings.
Meetings the sponsor already has in Cvent count toward its maximum.

**Meetings at once.** How many meetings a sponsor can hold at the same time. It's the smaller of:

- `Cvent_Number_Diaries__c` on the Opportunity (blank counts as 1), and
- the number of the sponsor's reps who are registered in Cvent and can host.

It's never less than 1. Each extra meeting at the same time needs another rep who is free then.

**Booth.** `Booth_No__c` on the Opportunity is matched to a Cvent location named "Booth" plus that number (so "3" matches "Booth 3").
If the names don't line up, an admin can pick the right location on the **Sponsor Booths** page.
The sponsor's meetings can only go in that location's times.

**Diamond.** A sponsor is Diamond when its `Sponsorship_Package__c` contains the word "diamond". Diamond sponsors can spill over onto Day 2 when Day 1 is full. Everyone else is Day 1 only.

#### Step 4. Book meetings in five passes

The engine goes through the requests five times. Each pass books a certain kind of request, and lets sponsors and delegates have a bit more.
Limits add up as you go: a sponsor's meetings from pass 1 still count in pass 2.

| Pass | What it books                              | Sponsor can have up to | Delegate can have up to |
| ---- | ------------------------------------------ | ---------------------- | ----------------------- |
| 1    | Mutual requests (both sides asked)         | 37.5% of its maximum   | 2 sponsor meetings      |
| 2    | Sponsor requests rated 4 or 5              | 50%                    | 3                       |
| 3    | Delegate picks (always level 4)            | 75%                    | 4                       |
| 4    | Mutual requests again, to fill gaps        | 100%                   | 5                       |
| 5    | Every remaining sponsor request, any level | 100%                   | 7                       |

Example: a sponsor with a maximum of 8 can have 3 meetings after pass 1, then 4, 6, 8 and 8.
Shares round up, and every sponsor with a maximum above 0 gets at least 1 in pass 1.

Within a pass, higher interest goes first. On a tie, mutual requests go first.

For each request, the engine:

1. Skips it if the sponsor has a booth or package problem.
2. Skips it if either side has hit its limit for this pass.
3. Skips it if the sponsor already meets 2 delegates from that delegate's company.
4. Looks for the first open time at the sponsor's booth where both are free and there's room. Diamond sponsors try Day 2 if Day 1 has nothing.
5. Books it, or records why it couldn't.

#### Step 5. Clean up against Cvent

The engine drops any new meeting that would clash with a meeting already pushed to Cvent, or with an unpushed delegate meeting or roundtable seat.
Then it saves the rest and shows the **Scheduling Results** report.

#### Sponsor meeting limits at a glance

| Limit                                    | Value                                        | Who can change it                                  |
| ---------------------------------------- | -------------------------------------------- | -------------------------------------------------- |
| Sponsor meeting maximum                  | From Salesforce, or 8 / 5 by package         | Salesforce (Opportunity)                           |
| Meetings at once                         | From Salesforce, capped by reps who can host | Salesforce (Opportunity), Cvent (rep registration) |
| Booth                                    | From Salesforce, matched to a Cvent location | Salesforce, or **Sponsor Booths** page             |
| Sponsor meetings per delegate            | 7 in total                                   | Developer                                          |
| Delegates from one company per sponsor   | 2                                            | Developer                                          |
| Pass shares and delegate limits per pass | See the table above                          | Developer                                          |
| Interest level given to a delegate pick  | 4                                            | Developer                                          |
| Days used                                | Day 1, plus Day 2 for Diamond                | Developer                                          |

---

### Engine 2: Delegate meetings (D2D)

#### Step 1. Checks before the run

The run stops, and changes nothing, if no delegates were loaded or no times are mapped to "Delegate to delegate".

#### Step 2. Decide who can be matched

A delegate is left out if they are:

- **Not registered** (not Accepted) in Cvent.
- **Conference-only** (`CventEvents_Conference_Only__c` in Salesforce).
- **Missing a completed Networking Profile** (`CventEvents_NP_Profile_Complete__c` is not ticked).
- **Already seated at a roundtable.**

#### Step 3. Score every possible pair

Every eligible pair from different companies gets a score from 0 to 100.

- Each question that's switched on has a weight from its place in the list. With 5 questions on, the top one weighs 5 and the bottom one weighs 1.
- **Pick-many questions** (interests, focus topics, systems): scored by how many choices they share, out of the shorter list.
- **Pick-one questions** (the initiative they'd fund): full points only for the same answer.
- **Banded questions** (company size, revenue, transformation stage, budget): the same band gets full points, the band next to it gets half.
- A pair who share nothing at all score 0 and are never booked.

"Same company" means the same Salesforce Account, or the same company name ignoring capitals and spaces.

The questions available, in their default order:

| #   | Question                                      | On by default |
| --- | --------------------------------------------- | ------------- |
| 1   | Areas of interest for one-to-ones             | Yes           |
| 2   | Topics closest to your current focus          | Yes           |
| 3   | Systems and platforms you use today           | Yes           |
| 4   | Company size (employees and revenue together) | Yes           |
| 5   | One initiative you'd fund in 24 months        | Yes           |
| 6   | Transformation stage                          | No            |
| 7   | Personal budget responsibility                | No            |

#### Step 4. Book the best pairs first

Pairs are booked from highest score down. On a tie, the pair who answered more questions goes first.
Each pair gets the **earliest** "Delegate to delegate" time, Day 1 first, where both are free and there's room.

A pair is skipped when either delegate is out of room. A delegate's limit counts sponsor and delegate meetings together:

| Setting                                                | Default | Allowed |
| ------------------------------------------------------ | ------- | ------- |
| Meetings for a delegate with no sponsor meetings       | 4       | 0–20    |
| Meetings in total for a delegate with sponsor meetings | 5       | 0–20    |

For example, with the defaults, a delegate with 3 sponsor meetings can get 2 delegate meetings.

**Day 1 rule:** a delegate whose only delegate meetings are on Day 2 won't get another one. So anyone with more than one has at least one on Day 1.

The host in Cvent is whichever delegate has the lower Salesforce id. It has no meaning beyond Cvent needing a host.

#### Step 5. Flag weak pairs

A pair scoring below the **Minimum Match Score** (default 20) is still booked, but listed under **Weak matches** in the report so you can review it.

---

### Engine 3: Roundtables

#### Step 1. Checks before the run

The run stops, and changes nothing, if no delegates were loaded or no times are mapped to "Delegate group".

**Each "Delegate group" time, at each location, is one table.** Ten locations at 2pm means ten tables at 2pm.

#### Step 2. Decide who can be seated

A delegate is left out if they are:

- **Not registered** in Cvent.
- **Conference-only.**
- **Already in any meeting**, sponsor or delegate, in the portal or made in Cvent.
- **Already seated at a table that's been pushed to Cvent.**

A completed Networking Profile is _not_ required here. Delegates with fuller profiles are still preferred.

#### Step 3. Group them

1. **Pick a first person for each table.** The first table gets the most complete profile. Each next table gets someone as _different_ as possible from the other tables' first people, so tables differ.
2. **Fill tables a seat at a time.** The emptiest tables pick next. Each takes the person left who fits it best, by average score with the people already there. Nobody joins a table with a colleague from their company.
3. **Pick alternates.** Each table gets its next-best fits as alternates, taking turns so no one is an alternate twice. Alternates are suggestions only and never go to Cvent.
4. **Everyone else is unassigned.**

| Setting              | Default | Allowed |
| -------------------- | ------- | ------- |
| Seats per Table      | 5       | 1–50    |
| Alternates per Table | 2       | 0–10    |
| Minimum Match Score  | 20      | 0–100   |

The question priority list works the same way as for delegate meetings, but is set separately.

#### Step 4. Flag tables that need a look

- **Short:** fewer people than seats.
- **Weak:** the table's average score is below the minimum.

#### Step 5. You finish each table

Open each table to add its **theme title**. Cvent needs it as the meeting name, so a table can't be pushed without one.
Each table starts with a standard description explaining the "host" is a Cvent requirement only. You can edit it or use **Reset to default**.
You can move people between tables and swap alternates in. The portal blocks a move that would seat colleagues together, double-book someone, or overfill the table.

---

### Where to change things

| You want to change…                                                                | Go to                                                       |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Which Cvent times are used for what                                                | **Event Settings**, appointment type mapping                |
| A sponsor's booth location                                                         | **Sponsor Booths** page (or the booth number in Salesforce) |
| A sponsor's maximum, bonus, Diamond status, meetings at once                       | The sponsor's Opportunity in Salesforce                     |
| Sponsor requests and interest levels                                               | **Sponsor Meeting Requests** page                           |
| A delegate's "people to meet", profile answers, profile complete, conference-only  | Salesforce                                                  |
| Registration status                                                                | Cvent                                                       |
| Number of times, rooms, room per time                                              | Cvent                                                       |
| Delegate meeting limits, minimum scores, seats, alternates, question order         | **Matching Settings** page                                  |
| Pass rules, the 7-meeting delegate limit, the 2-per-company rule, the 8/5 defaults | A developer                                                 |
| A single meeting or seat                                                           | The sponsor's, delegate's or table's own page               |

---

## Part 3: Troubleshooting

Find the message you see, then follow the fix.
"Re-run" means run that engine again. Remember that re-running replaces any of its meetings not yet pushed to Cvent.

### The run stopped before doing anything

These mean nothing was changed. It's safe to fix the problem and try again.

| You see                                                                                           | What it means                                                            | What to do                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "No sponsors or delegates were found for this event…" / "No delegates were found for this event…" | The portal couldn't load attendees, usually because Cvent didn't answer. | Wait a few minutes and try again. If it keeps happening, contact a developer.                                                                                       |
| "No Cvent appointment type is mapped to sponsor to delegate meetings…"                            | Event Settings has no type set to "Sponsor to delegate".                 | On **Event Settings**, set the sponsor appointment type to "Sponsor to delegate".                                                                                   |
| "No Sponsor to Delegate slots were found…"                                                        | The type is mapped, but Cvent returned no times for it.                  | Check the type has available times in Cvent. Check the mapping still points at the right type (it can go stale if the type was recreated in Cvent). Then try again. |
| "No Delegate to Delegate slots were found…"                                                       | Same, for delegate meetings.                                             | Map the D2D appointment type on **Event Settings** and check it has times in Cvent.                                                                                 |
| "No Delegate Group slots were found…"                                                             | Same, for roundtables.                                                   | Map the roundtable appointment type to "Delegate group" on **Event Settings** and check it has times in Cvent.                                                      |
| "The portal couldn't read this event's booth mapping…"                                            | A temporary database problem.                                            | Wait a few minutes and try again. If it keeps happening, contact a developer.                                                                                       |

### Warnings at the top of a report

The run went ahead, but you should read these.

| You see                                                                         | What it means                                                                             | What to do                                                                                         |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| "D2D meetings or roundtables are already scheduled. Scheduling runs S2D first…" | You re-ran sponsor meetings after the later steps. Sponsor meetings worked around them.   | Re-run delegate meetings, then roundtables, so they use what's left.                               |
| "No sponsor meetings are scheduled yet…"                                        | You ran delegate meetings first. Everyone got the lower meeting limit.                    | Run sponsor meetings, then re-run delegate meetings.                                               |
| "Roundtables are already grouped…"                                              | Seated delegates were left out of delegate meetings.                                      | Re-run roundtables afterwards if needed.                                                           |
| "No D2D meetings are scheduled yet…" (roundtables)                              | Someone seated now might get a delegate meeting later.                                    | Run delegate meetings first, then re-run roundtables.                                              |
| "…Cvent appointment types aren't mapped to a meeting kind…"                     | Some Cvent types have no setting, so their times weren't used.                            | On **Event Settings**, choose a kind for each, or set it to **Ignore** if it isn't for the portal. |
| "These sponsors got no meetings because of their booth or package…"             | Listed sponsors were skipped entirely.                                                    | See [booth and package problems](#booth-and-package-problems) below.                               |
| "Cvent's appointment list couldn't be read…"                                    | Meetings made directly in Cvent weren't counted as busy, so there may be double-bookings. | Re-run once Cvent is reachable.                                                                    |

### Sponsor meetings: "Unscheduled Requests" reasons

The **Scheduling Results** report lists every request that didn't become a meeting, with a reason.

| Reason shown                               | What it means                                                                                                                  | What to do                                                                                                                                                                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cap reached**                            | The sponsor hit its meeting maximum, or the delegate hit their sponsor-meeting limit. This is the package working as intended. | If the sponsor should get more, raise `Cvent_Maximum_Meetings__c` or the bonus on the Opportunity in Salesforce, then re-run. Delegate limits are set by a developer. To force one meeting, add it by hand on the sponsor's page. |
| **No availability**                        | There was no time at the booth where both were free and there was room. The event, or this booth, is full.                     | Add more times for the sponsor appointment type in Cvent, or raise the booth's "max at same time" in Cvent. Or check whether the delegate is booked solid. Then re-run.                                                           |
| **No sponsor timeslots at booth in Cvent** | The sponsor's booth location has no sponsor meeting times in Cvent at all.                                                     | In Cvent, add that booth location to the sponsor appointment type's available times. Then re-run.                                                                                                                                 |
| **Company diversity limit**                | The sponsor already meets 2 delegates from this delegate's company.                                                            | Usually leave it. To override, add the meeting by hand on the sponsor's page.                                                                                                                                                     |
| **No matching pass**                       | The request didn't fit any pass. Usually a delegate-to-sponsor request rated below 4, or a sponsor-to-sponsor request.         | Raise the interest level to 4 or 5 on **Sponsor Meeting Requests**, or remove it if it's not wanted. Delegate pairings belong on Delegate Meetings.                                                                               |
| **Already meets in Cvent**                 | These two already have a meeting in Cvent.                                                                                     | Nothing to do.                                                                                                                                                                                                                    |
| **Conflicts with pushed meeting**          | The engine found a time, but it clashed with a meeting already pushed to Cvent.                                                | Re-run, or book it by hand at another time on the sponsor's page.                                                                                                                                                                 |
| **Not registered in Cvent**                | The delegate, or every rep at the sponsor, isn't Accepted in Cvent (cancelled, or invited but never registered).               | Check their registration in Cvent. If they should attend, get them registered and re-run.                                                                                                                                         |
| **Not in attendee list**                   | The request points at someone who isn't attending this event.                                                                  | Delete the request on **Sponsor Meeting Requests**.                                                                                                                                                                               |
| **Self request**                           | A request where both sides are the same person or company.                                                                     | Delete the request.                                                                                                                                                                                                               |
| A booth or package reason (see below)      | The sponsor got no meetings at all.                                                                                            | See the next table.                                                                                                                                                                                                               |

#### Booth and package problems

These appear in the Scheduling Results warning, on the **Sponsor Booths** page ("No meetings until fixed"), and as the reason on every request for that sponsor.

| Problem                               | What it means                                                                                                              | What to do                                                                                                                                    |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **No booth**                          | `Booth_No__c` is blank on the sponsor's Opportunity.                                                                       | Fill in the booth number in Salesforce.                                                                                                       |
| **Booth not found in Cvent**          | No Cvent location is named "Booth" plus that number, or the manual mapping points at a location that no longer exists.     | On **Sponsor Booths**, choose the right Cvent location for that booth number. Or fix the location name in Cvent, or the number in Salesforce. |
| **Booth shared with another company** | Two sponsors point at the same location.                                                                                   | Fix one of the booth numbers in Salesforce, or correct the mapping on **Sponsor Booths**.                                                     |
| **Reps on more than one Opportunity** | The sponsor's reps are linked to two or more Opportunities for this event, so the portal can't tell which package applies. | Fix the reps' Opportunity links in Salesforce so they all use one.                                                                            |
| **No meetings in package**            | The meeting fields add up to 0.                                                                                            | Correct `Cvent_Maximum_Meetings__c`, `Meetings__c` or the bonus in Salesforce.                                                                |

The **Sponsor Booths** page also shows softer warnings. These don't block meetings but explain odd results:

| Warning                                                              | What to do                                                                                          |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| "[Location] has no sponsor timeslots in Cvent…"                      | Add that location to the sponsor appointment type's times in Cvent.                                 |
| "Meetings at once is X, but [booth] takes only Y per slot in Cvent." | Raise the location's "max at same time" in Cvent, or lower `Cvent_Number_Diaries__c` in Salesforce. |
| "Meetings at once is X, but only Y reps can host in Cvent."          | Register more of the sponsor's reps in Cvent, or lower `Cvent_Number_Diaries__c`.                   |
| "Cvent maximum is X, but purchased plus bonus is Y."                 | The maximum wins. Check which number is right and fix the other in Salesforce.                      |

#### "My sponsor got fewer meetings than its maximum"

Work through these in order:

1. **Did it get any?** If zero, check **Sponsor Booths** for a problem on that company.
2. **Did it ask for enough people?** A sponsor can't get more meetings than it has requests (plus delegate picks). Check the request count on **Sponsor Meetings**.
3. **What do the unscheduled reasons say?** Mostly "No availability" means the booth or event is full. Add Cvent times. Mostly "Cap reached" on the _delegate_ side means the delegates it wants are popular and already at their limit.
4. **Is it Day 1 only?** Non-Diamond sponsors can't use Day 2. If Day 1 is full at the booth, they stop.

### Delegate meetings: reasons a delegate got none

The **D2D Matching Results** report shows who was left out before matching, and who was eligible but got no meeting.

| You see                                                      | What it means                                                                   | What to do                                                                                                                                                                                            |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Left out: **without a completed Networking Profile**         | `CventEvents_NP_Profile_Complete__c` isn't ticked.                              | Ask the delegate to finish their profile, or check the Salesforce field. Re-run.                                                                                                                      |
| Left out: **conference-only**                                | Marked conference-only in Salesforce.                                           | If wrong, untick `CventEvents_Conference_Only__c` and re-run.                                                                                                                                         |
| Left out: **seated at a roundtable**                         | They already have a table seat.                                                 | Expected. Take them off the table first if they should get one-on-ones, then re-run.                                                                                                                  |
| Left out: **not registered in Cvent**                        | Not Accepted in Cvent.                                                          | Check their registration in Cvent.                                                                                                                                                                    |
| Unmatched: **No acceptable partner**                         | Everyone else is from their company or shares no answers with them.             | Check their profile answers in Salesforce. Turning on more questions on **Matching Settings** can help. Or book a meeting by hand.                                                                    |
| Unmatched: **No free slot with a partner**                   | They had good partners, but no time worked for both, or the partners were full. | Add more delegate-to-delegate times in Cvent, raise the meeting limits on **Matching Settings**, or book by hand.                                                                                     |
| A delegate with room isn't listed at all, but got no meeting | They're already at their limit from sponsor meetings.                           | Expected. Raise "Meetings in Total for a Delegate With Sponsor Meetings" on **Matching Settings** if you want more.                                                                                   |
| **Weak matches**                                             | Booked, but scored below the minimum.                                           | Review each pair. Move or remove any that don't make sense. If almost all are weak, check the question order on **Matching Settings**. If too many good-looking pairs are flagged, lower the minimum. |

### Roundtables: tables and seats

The **Roundtable Grouping Results** report shows each table, who was left out, and who is unassigned.

| You see                                                           | What it means                                                                                     | What to do                                                                                                                     |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Left out: **with meetings**                                       | They have at least one sponsor or delegate meeting.                                               | Expected. Roundtables are only for people with no meetings.                                                                    |
| Left out: **conference-only** / **not registered in Cvent**       | Same as for delegate meetings.                                                                    | Same fixes.                                                                                                                    |
| **Short** table                                                   | Not enough eligible people to fill it, or everyone left is a colleague of someone already seated. | Fine if acceptable. Otherwise lower "Seats per Table", or remove some table times in Cvent so people spread over fewer tables. |
| **Weak** table                                                    | The table's average score is below the minimum.                                                   | Review it and move people. If many are weak, check the question order on **Matching Settings**.                                |
| **Unassigned** delegates                                          | All tables are full, or the only open tables have their colleague.                                | Add more "Delegate group" times or locations in Cvent, or raise "Seats per Table". Then re-run. Or move them by hand.          |
| No tables at all                                                  | No times mapped to "Delegate group", or Cvent returned none.                                      | See the stopped-run table above.                                                                                               |
| "[Name] can't sit here. [Colleague] at this table is also from…"  | A manual move would seat two colleagues together.                                                 | Pick a different table.                                                                                                        |
| "[Name] already has a meeting at this table's time."              | A manual move would double-book them.                                                             | Pick a table at another time.                                                                                                  |
| "This table already seats N. Move someone off it first."          | The table is full.                                                                                | Move someone off first, or swap with an alternate.                                                                             |
| "[Name] now has a meeting, so roundtables aren't meant for them." | They got a meeting after being seated.                                                            | Move them off the table, or leave them if intended.                                                                            |

### Pushing to Cvent: why a scheduled meeting didn't land

A meeting in the portal isn't in Cvent until it's pushed. After **Push All to Cvent**, the **Cvent Sync Results** report lists failures with a reason.

| Reason shown                                                                         | What to do                                                                                                                           |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Not registered in Cvent**                                                          | A participant isn't Accepted in Cvent. Reassign or delete the meeting.                                                               |
| **Host busy**                                                                        | No rep (or, for a roundtable, the seated host) is free at that time. Move the meeting, or move the host off the table.               |
| **Host not in Cvent**                                                                | The host has no Cvent record for this event. Register them in Cvent, then push again.                                                |
| **Slot full**                                                                        | Cvent says the time or location is full. Move the meeting to another time.                                                           |
| **Timeslot missing**                                                                 | The time no longer exists in Cvent. Move the meeting to a current time.                                                              |
| **No location**                                                                      | The meeting has no location. Assign one on the meeting's page.                                                                       |
| **No theme title**                                                                   | A roundtable needs a theme title. Add one on the table's page.                                                                       |
| **No one seated**                                                                    | A roundtable has no seated delegates. Seat someone, or Unpush the table.                                                             |
| **Can't change type**                                                                | Cvent can't change a meeting's appointment type. Remove the meeting and recreate it, or **Unpush All Synced** and push again.        |
| **May already be in Cvent**                                                          | An earlier push may have created it without the portal knowing. Check Cvent before trying again. If it's there, contact a developer. |
| **Rate limited**, **Cvent server error**, **Network error**                          | Temporary. Wait a minute and push again.                                                                                             |
| **Cvent auth failed**                                                                | The portal's Cvent connection isn't working. Contact a developer.                                                                    |
| **Rejected by Cvent**, **Cvent conflict**, **Not found in Cvent**, **Unknown error** | Read the detail shown under the reason. If it doesn't make sense, send it to a developer.                                            |

> Unpushing or removing a pushed meeting cancels it in Cvent. Whether Cvent emails the participants about it depends on a server setting, so ask a developer if you're not sure. Check with the event team before cancelling many meetings at once.

### When to contact a developer

- A stopped-run or sync message keeps coming back after waiting and retrying.
- **Cvent auth failed**, or **May already be in Cvent** when the meeting really is in Cvent.
- You want to change a rule that isn't on a settings page: the five sponsor passes, the 7-meeting delegate limit, the 2-per-company rule, the 8 / 5 package defaults, or Day 2 for non-Diamond sponsors.
- You want a new Networking Profile question to count in matching.
- Numbers in a report clearly don't match what's in Salesforce or Cvent.

When you do, include the event code, the page you were on, and a screenshot of the report or message.

---

## For developers: where this lives

| Topic                                | Code                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------ |
| Sponsor engine and passes            | `lib/scheduling/engine.ts`, `lib/scheduling/helpers.ts`                  |
| Sponsor run, checks and clean-up     | `app/admin/meetings/actions.ts` (`runSchedulerForEvent`)                 |
| Unscheduled reasons                  | `lib/scheduling/report.ts`                                               |
| Meeting maximum and meetings at once | `lib/attendees/caps.ts`                                                  |
| Booths                               | `lib/scheduling/booths.ts`, `lib/scheduling/boothRows.ts`                |
| Appointment type mapping             | `lib/events/meetingKinds.ts`                                             |
| Delegate engine                      | `lib/matching/d2d.ts`, run in `app/admin/delegate-meetings/actions.ts`   |
| Roundtable engine                    | `lib/matching/roundtables.ts`, run in `app/admin/roundtables/actions.ts` |
| Scoring and questions                | `lib/matching/score.ts`, `lib/matching/questions.ts`                     |
| Matching settings and defaults       | `lib/matching/settings.ts`                                               |
| Same-company rule                    | `lib/matching/company.ts`                                                |
| Push failure reasons                 | `lib/cvent/syncReport.ts`, `app/admin/meetings/SyncReportPanel.tsx`      |
