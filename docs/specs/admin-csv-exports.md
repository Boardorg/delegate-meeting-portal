# Spec: Admin CSV downloads

Status: **Approved by Mark Woodard, 2026-12-04**
Author: Mark Woodard
Branch: `feat/admin-csv-exports`
Process: [agent pipeline](../agent-pipeline.md)

The rules in [`AGENTS.md`](../../AGENTS.md) apply. Don't repeat them here.

## Problem

Admins can see requests, scheduled meetings, D2D meetings and roundtables in `/admin`, but they can't take that data out.
To share it or work with it in a spreadsheet, they would have to page through each table and copy it by hand.
There is no export code anywhere in the repo today. [admin-delegates-list](admin-delegates-list.md) listed CSV export as out of scope.

## Decisions

1. **Every download is the whole list for the active event.** The table's search, sort and page are ignored. Rows come in the table's default order.
2. **The CSV mirrors what the table shows.** Each piece of visible information gets its own column.
    - Chips become their own text columns. A flag chip such as "Not registered in Cvent" becomes a column holding `Yes` or a blank cell.
    - The sync chip becomes a "Cvent Sync" column holding `Synced`, `Modified` or `Not pushed`, the same labels `SyncChip` shows.
    - A cell that shows two numbers, such as "3 / 8", becomes two columns.
    - "—" becomes an empty cell. Actions columns are left out.
    - Dates and times use the same formatters and event timezone as the page (`fmtWeekday`, `fmtTime` and `fmtDateTime` in `lib/format.ts`).
    - The requests download's Created and Updated cells use the event's timezone too. The page shows them in each admin's browser timezone, which a server can't know, so the file uses the event's timezone like every other date and time column. `fmtDateTime` gains an optional timezone. The page's call doesn't change.
    - Counts are written as numbers, including 0, so a spreadsheet can sum and filter them. A count of 0 is not left blank, even where the page hides the chip.
3. **Columns are declared, not hard-coded in the writer.** Each export is an array of `{ header, value(row) }` in `lib/admin/exports/`. To add a column later, you add one entry to the array. No route or UI change is needed.
4. **One generic CSV writer, with no new dependency.** `lib/admin/csv.ts` exports a pure `toCsv(rows, columns)`.
    - It follows RFC 4180. Lines end with CRLF. A field is quoted when it contains a comma, a quote, CR or LF. Quotes inside a field are doubled.
    - The output starts with a UTF-8 byte-order mark, so Excel reads accented names correctly.
    - It guards against formula injection. A text cell that starts with `=`, `+`, `-`, `@`, tab or CR gets a leading `'`. Names and companies come from Salesforce and are untrusted. Numbers are written as they are.
    - `null` and `undefined` become empty cells. `true` becomes `Yes` and `false` becomes an empty cell.
5. **The list functions are split so pages and downloads share them.** Each `list*Page` becomes "build every row" plus "search, sort and page". A download calls only the first part, so it can't drift from the table. JSDoc and comments move word for word.
    - `listRequestsPage` in `app/admin/requests/actions.ts` gets `listRequestRows(eventCode)`.
    - `listSponsorsPage` in `app/admin/meetings/actions.ts` gets `listSponsorRows(eventCode)`.
    - `listDelegatesPage` in `app/admin/delegate-meetings/actions.ts` gets `listDelegateRows(eventCode)`.
    - Each page function keeps its signature and behavior.
6. **Scheduled sponsor meetings share one row builder.** The row building inside `getMeetingDetail` (`app/admin/meetings/[sponsorId]/actions.ts`) is pulled out so it can build one sponsor's rows or every sponsor's rows from a single load of attendees, schedule data and Cvent appointments.
    - The company page's download returns that company's rows.
    - "All scheduled" returns every sponsor company's rows, sorted by company and then start time, with a `Sponsor Company` column first.
    - Both include appointments that exist only in Cvent (Source `Cvent`) and the Cvent Sync column, so an admin can see what has and hasn't been pushed.
7. **D2D meetings.**
    - "All scheduled" on `/admin/delegate-meetings` holds D2D meetings only. Sponsor meetings are already under `/admin/meetings`. Each D2D meeting appears once, not once per delegate. That includes D2D appointments that exist only in Cvent.
    - The delegate page `/admin/delegate-meetings/[delegateId]` gets a download that mirrors its table, which shows both D2D and S2D meetings. A `Type` column (`D2D` or `S2D`) is added so the two can be told apart.
8. **Roundtables.**
    - The roundtables download mirrors the roundtables table.
    - The unassigned delegates download has Name, Company and Email. `DelegateBrief` in `app/admin/roundtables/actions.ts` gains `email`, taken from `Attendee.email`.
    - The Roundtables page doesn't show emails, so it drops them before passing its data to the client table. Emails only leave the server through the download.
9. **One admin-only route serves every download.** It is `app/admin/export/[kind]/route.ts`, GET only. The event is the active event from the admin cookie, as on the pages.
    - Kinds: `requests`, `sponsors`, `sponsor-meetings` (optional `?sponsorId=`), `delegates`, `d2d-meetings`, `delegate-meetings` (requires `?delegateId=`), `roundtables`, `roundtables-unassigned`.
    - It checks the admin role itself, because route handlers don't run inside `app/admin/layout.tsx`. The layout's check moves into `isAdminViewer()` in `lib/admin/globalState.ts`. The layout and the route both use it, including the `NEXT_PUBLIC_DISABLE_LOGIN_AUTHENTICATION` bypass.
    - A non-admin gets 403. An unknown kind, no active event, a missing `delegateId`, or an unknown sponsor or delegate gets 404. These are returned as plain-text responses, not thrown.
    - If any Cvent read a download depends on fails, the download returns 503 with the plain-text message "Couldn't read appointments from Cvent. Try again in a minute." No partial file is sent, because a file is easy to share as if it were complete.
      - The reads are the appointment list (both `getEventAppointments` and `getAppointmentsByEvent`), the attendee lookup behind `loadAttendees`, and the event schedule behind `loadEventScheduleData`, including its timezone.
      - This covers every kind, `requests` included, since requests need attendee names and the event's timezone.
      - The loaders report what they couldn't read without changing what the pages get. The pages keep their current behavior, with one exception. The sponsor company page catches a failed `getAppointmentsByEvent` and loads with the portal's meetings, as the other admin pages already do, instead of erroring.
    - Response headers: `Content-Type: text/csv; charset=utf-8`, `Cache-Control: no-store`, and `Content-Disposition: attachment; filename="<event>-<kind>[-<name>]-<YYYY-MM-DD>.csv"`. The name is the company or delegate name, lowercased, with anything other than letters and digits turned into single hyphens.
    - This puts delegate emails behind an admin-only GET endpoint. That is unlike decision 8 of [admin-delegates-list](admin-delegates-list.md), and it is deliberate. The role check is what protects it.
10. **Two small shared components, with no new library.** Both live in `app/admin/_components/` and use the existing `adm-new-btn` styles.
    - `DownloadButton` is an `<a download href=…>` labelled "Download".
    - `DownloadMenu` is a "Download ▾" button built on native `<details>` and `<summary>`, holding a list of links. It closes when a link is chosen.
    - Buttons always sit below their table, and are hidden when there is no active event.

## Scope

### Data

No database changes. Every download reads the same sources its page reads, through the same functions.

### Logic

- `lib/admin/csv.ts`: `toCsv(rows, columns)` and the `CsvColumn<T>` type from decisions 3 and 4.
- `lib/admin/exports/`: one file per export holding its column array. The columns are listed below.
- The action files named in decisions 5 to 8 get the shared row functions.
- `lib/admin/globalState.ts`: `isAdminViewer()`. `app/admin/layout.tsx` uses it in place of its inline check.
- `app/admin/export/[kind]/route.ts`: the route from decision 9. Keep the kind-to-export mapping in a small pure function so it can be tested without a request.

#### Columns

**Requests** (`requests`, also "All requests" on Sponsor Meetings): Requester, Requester Not In Cvent, Target, Target Company, Target Not In Cvent, Interest Level, Created, Updated.

**Sponsor overview** (`sponsors`): Company, Tier (`Diamond` or `Standard`), Purchased, Bonus, Maximum, Maximum From Tier, Requests, Scheduled.

**Sponsor meetings** (`sponsor-meetings`): Sponsor Company, Delegate, Delegate Not In Cvent, Match (the `MatchKindChip` label, blank for Cvent-only rows), Company, Rank, Day, Time Slot, Location, Cvent Sync, Source.
The company page's download has the same columns, so one file layout serves both.

**Delegate overview** (`delegates`): Delegate, Status (the exclusion label, blank when eligible), Company, S2D Meetings, D2D Meetings, D2D Cap, Synced, Modified, Not Pushed.

**All D2D meetings** (`d2d-meetings`): Delegate A, Company A, Delegate B, Company B, What They Share, Day, Time Slot, Location, Cvent Sync, Source.

**One delegate's meetings** (`delegate-meetings`): Type, With, Company, Not In Cvent, Host (`Yes` when this delegate hosts the D2D meeting in Cvent), What They Share, Score, Weak Match, Day, Time Slot, Location, Cvent Sync, Source.

**Roundtables** (`roundtables`): Table, Short, Weak Match, Day, Time, Theme Title, Seated, Seats, What They Share, Cvent Sync.

**Unassigned delegates** (`roundtables-unassigned`): Name, Company, Email.

### UI

- `app/admin/_components/DownloadButton.tsx` and `DownloadMenu.tsx`, plus a few `adm-` rules in `app/backend.css` for the menu.
- `/admin/requests` (`RequestsTable.tsx`): Download.
- `/admin/meetings` (`SponsorsTable.tsx`): a menu with Overview, All requests and All scheduled.
- `/admin/meetings/[sponsorId]` (`MeetingDetail.tsx`): Download.
- `/admin/delegate-meetings` (`DelegatesTable.tsx`): a menu with Overview and All scheduled.
- `/admin/delegate-meetings/[delegateId]` (`DelegateMeetingDetail.tsx`): Download.
- `/admin/roundtables` (`RoundtablesTable.tsx`): Download under the roundtables table, and Download under Unassigned Delegates.

## Out of scope

- Downloads that follow the table's current search or sort.
- Other admin tables, such as Users, Sponsor Booths and Delegates.
- Columns the pages don't show, such as phone, title or Salesforce ids. Decision 3 leaves room for them.
- Excel files or any format other than CSV.
- Scheduled or emailed exports.
- Adding role checks to the existing admin server actions. They rely on the layout today. That gap is worth its own spec.
- Cvent-only appointments with delegates and no sponsor count as D2D, including a roundtable this database doesn't know about. The delegate list, the delegate page and matching already treat them that way, and the downloads follow suit. Telling them apart by appointment type needs its own spec.
- Meetings whose sponsor is no longer in the attendee list. No page shows them, so neither does "All scheduled".
- Warning on the pages when Cvent can't be read.

## Acceptance criteria

Each one must be covered by a unit test unless it is marked manual.

1. `toCsv` writes a header row and one line per row, with CRLF line endings and a leading byte-order mark.
2. `toCsv` quotes a field that contains a comma, a quote, CR or LF, and doubles quotes inside it. Other fields are not quoted.
3. `toCsv` prefixes a text cell that starts with `=`, `+`, `-`, `@`, tab or CR with `'`. A negative number is written as a number.
4. `toCsv` writes `null` and `undefined` as empty cells, `true` as `Yes` and `false` as an empty cell.
5. Each export's header row has exactly the columns listed under Columns, in that order. Each column's value matches what the table shows for the same row, tested with fixed rows.
6. `listRequestRows`, `listSponsorRows` and `listDelegateRows` return every row for the event, in the page's default order. The matching page function returns the same rows as before, a page at a time.
7. The all-sponsors meeting rows are exactly the union of every sponsor's rows, including Cvent-only rows, sorted by company and then start time.
8. Each D2D meeting appears once in the all-D2D rows, including Cvent-only D2D appointments.
9. Unassigned delegates carry each delegate's email.
10. The route returns 403 for a non-admin, and 404 for an unknown kind, no active event, a missing `delegateId`, or an unknown sponsor or delegate.
11. For an admin, the route returns the CSV with the content type, no-store and attachment headers, and the filename pattern from decision 9.
12. With auth disabled, `isAdminViewer()` returns true, as the layout did before.
13. The requests download's Created and Updated cells are in the event's timezone, whatever the server's timezone is.
14. Count columns hold 0 when the count is 0.
15. One delegate's download has Host, Score and Weak Match, matching the page's chip, score and marker.
16. When Cvent's appointment list, attendee lookup or event schedule can't be read, the route returns 503 with the message from decision 9 for every kind, including `requests`. A failure of `getAppointmentsByEvent` alone counts.
17. The Roundtables page's client table receives no emails.
18. The sponsor company page loads with the portal's meetings when `getAppointmentsByEvent` fails.
19. **Manual.** Each button and menu item downloads a file that opens cleanly in Excel and Google Sheets, with a row count that matches the page.

## Manual check

Steps for a person to run on a preview deployment.

1. Log in as an admin and pick an event.
2. On Sponsor Meeting Requests, type a search, then click Download. The file should hold every request, not only the matching ones. Compare the count with the footer once the search is cleared.
3. On Sponsor Meetings, open the Download menu and try Overview, All requests and All scheduled. All scheduled should show both pushed and unpushed meetings, and any Cvent-only appointments.
4. Open one company and click Download. Its rows should match that company's rows in All scheduled.
5. On Delegate Meetings, try Overview and All scheduled. Check that no D2D meeting appears twice.
6. Open one delegate and click Download. Both D2D and S2D rows should be there, marked by Type.
7. On Roundtables, download both lists. The unassigned file should have emails.
8. Open a file with a name that has an accent or a comma in Excel. It should show correctly, in one cell.
9. Switch events. The downloads should change to the new event's data.
10. Log in as a non-admin and open `/admin/export/requests` directly. It should be refused.

## Rollout

1. Nothing to do on deploy day. There are no migrations or settings.
