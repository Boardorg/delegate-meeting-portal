import { describe, test, expect, afterEach } from "vitest";
import { toCsv, type CsvColumn, type CsvValue } from "@/lib/admin/csv";
import type { RequestRow } from "@/app/admin/requests/actions";
import type { SponsorRow } from "@/app/admin/meetings/actions";
import type { SponsorMeetingRow } from "@/app/admin/meetings/[sponsorId]/meetingRows";
import type { DelegateRow } from "@/app/admin/delegate-meetings/actions";
import type { D2DMeetingRow } from "@/app/admin/delegate-meetings/meetingRows";
import type { DelegateMeetingRow } from "@/app/admin/delegate-meetings/[delegateId]/actions";
import type { DelegateBrief, RoundtableListRow } from "@/app/admin/roundtables/actions";
import { requestColumns } from "./requests";
import { SPONSOR_COLUMNS } from "./sponsors";
import { sponsorMeetingColumns } from "./sponsorMeetings";
import { DELEGATE_COLUMNS } from "./delegates";
import { d2dMeetingColumns } from "./d2dMeetings";
import { delegateMeetingColumns } from "./delegateMeetings";
import { roundtableColumns } from "./roundtables";
import { UNASSIGNED_COLUMNS } from "./unassigned";

// ---------------------------------------------------------------------------
// The column arrays behind each admin download, checked with fixed rows.
// Each test checks the header row against the spec's list and each value against what the table shows.
// ---------------------------------------------------------------------------

// 15:00 UTC is 9:00 AM on a Wednesday in Chicago.
const START = "2027-01-20T15:00:00.000Z";
const TZ = "America/Chicago";

/**
 * The header row of a set of columns.
 *
 * @param {CsvColumn<T>[]} columns - The columns.
 * @returns {string[]} The headers, in order.
 */
function headers<T>(columns: CsvColumn<T>[]): string[] {
    return columns.map((c) => c.header);
}

/**
 * Each column's value for one row, keyed by header.
 *
 * @param {CsvColumn<T>[]} columns - The columns.
 * @param {T} row - The row.
 * @returns {Record<string, CsvValue>} The values by header.
 */
function valuesOf<T>(columns: CsvColumn<T>[], row: T): Record<string, CsvValue> {
    return Object.fromEntries(columns.map((c) => [c.header, c.value(row)]));
}

describe("requests download", () => {
    const row: RequestRow = {
        id: 1,
        requesterId: "acct-1",
        targetId: "d1",
        requesterName: "Acme",
        requesterCompany: "Acme",
        targetName: "Dee",
        targetCompany: "",
        requesterCancelled: true,
        targetCancelled: false,
        rank: 4,
        createdAt: new Date("2026-01-01T12:00:00Z"),
        updatedAt: new Date("2026-01-02T12:00:00Z"),
    };

    const columns = requestColumns(TZ);

    test("AC5: has the spec's columns in order", () => {
        expect(headers(columns)).toEqual([
            "Requester",
            "Requester Not In Cvent",
            "Target",
            "Target Company",
            "Target Not In Cvent",
            "Interest Level",
            "Created",
            "Updated",
        ]);
    });

    test("AC5: each value matches the table, with flag chips as Yes or blank", () => {
        expect(valuesOf(columns, row)).toMatchObject({
            Requester: "Acme",
            "Requester Not In Cvent": true,
            Target: "Dee",
            "Target Company": null,
            "Target Not In Cvent": false,
            "Interest Level": 4,
        });
        // The flags come out as Yes and an empty cell.
        expect(toCsv([row], columns).split("\r\n")[1]).toMatch(/^Acme,Yes,Dee,,,4,/);
    });

    describe("AC13: Created and Updated are in the event's timezone, whatever the server's is", () => {
        const serverTz = process.env.TZ;

        afterEach(() => {
            // Node rereads TZ when it changes, so put the real one back.
            if (serverTz === undefined) delete process.env.TZ;
            else process.env.TZ = serverTz;
        });

        for (const server of ["UTC", "Asia/Tokyo", "Pacific/Kiritimati"]) {
            test(`on a server in ${server}`, () => {
                process.env.TZ = server;

                // 12:00 UTC is 6:00 AM in Chicago, the event's timezone.
                const values = valuesOf(requestColumns(TZ), row);

                expect(values.Created).toMatch(/^1\/1\/2026, 6:00\sAM$/);
                expect(values.Updated).toMatch(/^1\/2\/2026, 6:00\sAM$/);
            });
        }

        test("another event's timezone gives another time", () => {
            process.env.TZ = "America/Chicago";

            // 12:00 UTC is 9:00 PM the same day in Tokyo.
            expect(valuesOf(requestColumns("Asia/Tokyo"), row).Created).toMatch(/^1\/1\/2026, 9:00\sPM$/);
        });
    });
});

describe("sponsor overview download", () => {
    const row: SponsorRow = {
        accountId: "acct-1",
        company: "Acme",
        sponsorTier: "diamond",
        purchased: null,
        bonus: 0,
        maximum: 8,
        maximumFromTier: true,
        requestCount: 3,
        scheduledCount: 5,
    };

    test("AC5: has the spec's columns in order", () => {
        expect(headers(SPONSOR_COLUMNS)).toEqual([
            "Company",
            "Tier",
            "Purchased",
            "Bonus",
            "Maximum",
            "Maximum From Tier",
            "Requests",
            "Scheduled",
        ]);
    });

    test("AC5: each value matches the table, with dashes as blanks", () => {
        expect(valuesOf(SPONSOR_COLUMNS, row)).toEqual({
            Company: "Acme",
            Tier: "Diamond",
            Purchased: null,
            Bonus: 0,
            Maximum: 8,
            "Maximum From Tier": true,
            Requests: 3,
            Scheduled: 5,
        });
        expect(valuesOf(SPONSOR_COLUMNS, { ...row, sponsorTier: "standard", purchased: 4, bonus: 2, maximumFromTier: false })).toMatchObject({
            Tier: "Standard",
            Purchased: 4,
            Bonus: 2,
            "Maximum From Tier": false,
        });
        expect(valuesOf(SPONSOR_COLUMNS, { ...row, bonus: null }).Bonus).toBeNull();
    });

    test("AC14: counts of 0 are written as 0, though the table shows a dash for a bonus of 0", () => {
        const zero = { ...row, purchased: 0, bonus: 0, maximum: 0, requestCount: 0, scheduledCount: 0 };
        expect(toCsv([zero], SPONSOR_COLUMNS).split("\r\n")[1]).toBe("Acme,Diamond,0,0,0,Yes,0,0");
    });
});

describe("sponsor meetings download", () => {
    const row: SponsorMeetingRow = {
        sponsorCompany: "Acme",
        id: "m1",
        delegateSalesforceId: "d1",
        delegateName: "Dee",
        delegateCompany: "Globex",
        delegateCancelled: true,
        matchKind: "mutual",
        mutual: true,
        rank: 5,
        timeslotId: "t1",
        locationId: "loc",
        startTime: START,
        endTime: START,
        location: "Booth 1",
        syncStatus: "modified",
        source: "portal",
        cventAppointmentId: "appt",
    };
    const columns = sponsorMeetingColumns(TZ);

    test("AC5: has the spec's columns in order", () => {
        expect(headers(columns)).toEqual([
            "Sponsor Company",
            "Delegate",
            "Delegate Not In Cvent",
            "Match",
            "Company",
            "Rank",
            "Day",
            "Time Slot",
            "Location",
            "Cvent Sync",
            "Source",
        ]);
    });

    test("AC5: each value matches the table, with times in the event's timezone", () => {
        const values = valuesOf(columns, row);
        expect(values).toMatchObject({
            "Sponsor Company": "Acme",
            Delegate: "Dee",
            "Delegate Not In Cvent": true,
            Match: "Mutual",
            Company: "Globex",
            Rank: 5,
            Day: "Wednesday",
            Location: "Booth 1",
            "Cvent Sync": "Modified",
            Source: "Portal",
        });
        expect(values["Time Slot"]).toMatch(/^9:00\sAM$/);
    });

    test("AC5: a Cvent-only row has a blank Match, and missing values are blank", () => {
        const cvent = { ...row, source: "cvent" as const, matchKind: "admin" as const, rank: null, startTime: null, location: null, delegateCompany: "", syncStatus: "synced" as const };
        expect(valuesOf(columns, cvent)).toMatchObject({
            Match: null,
            Company: null,
            Rank: null,
            Day: null,
            "Time Slot": null,
            Location: null,
            "Cvent Sync": "Synced",
            Source: "Cvent",
        });
    });
});

describe("delegate overview download", () => {
    const row: DelegateRow = {
        delegateId: "d1",
        name: "Dee",
        company: "Globex",
        s2dCount: 2,
        d2dCount: 3,
        d2dCap: 4,
        sync: { synced: 2, modified: 0, notPushed: 1 },
        exclusion: "seated_at_roundtable",
    };

    test("AC5: has the spec's columns in order", () => {
        expect(headers(DELEGATE_COLUMNS)).toEqual([
            "Delegate",
            "Status",
            "Company",
            "S2D Meetings",
            "D2D Meetings",
            "D2D Cap",
            "Synced",
            "Modified",
            "Not Pushed",
        ]);
    });

    test("AC5: each value matches the table, with the count pair split", () => {
        expect(valuesOf(DELEGATE_COLUMNS, row)).toEqual({
            Delegate: "Dee",
            Status: "Seated at a roundtable",
            Company: "Globex",
            "S2D Meetings": 2,
            "D2D Meetings": 3,
            "D2D Cap": 4,
            Synced: 2,
            Modified: 0,
            "Not Pushed": 1,
        });
        expect(valuesOf(DELEGATE_COLUMNS, { ...row, exclusion: null, company: "" })).toMatchObject({ Status: null, Company: null });
    });

    test("AC14: counts of 0 are written as 0, though the table hides a sync chip of 0", () => {
        const zero = { ...row, exclusion: null, s2dCount: 0, d2dCount: 0, d2dCap: 0, sync: { synced: 0, modified: 0, notPushed: 0 } };
        expect(toCsv([zero], DELEGATE_COLUMNS).split("\r\n")[1]).toBe("Dee,,Globex,0,0,0,0,0,0");
    });
});

describe("all D2D meetings download", () => {
    const row: D2DMeetingRow = {
        id: "m1",
        delegateAName: "Ann",
        delegateACompany: "A Co",
        delegateBName: "Bea",
        delegateBCompany: "B Co",
        shared: "Leadership Development",
        startTime: START,
        location: "Lounge",
        syncStatus: "not_pushed",
        source: "portal",
    };
    const columns = d2dMeetingColumns(TZ);

    test("AC5: has the spec's columns in order", () => {
        expect(headers(columns)).toEqual([
            "Delegate A",
            "Company A",
            "Delegate B",
            "Company B",
            "What They Share",
            "Day",
            "Time Slot",
            "Location",
            "Cvent Sync",
            "Source",
        ]);
    });

    test("AC5: each value matches the rows, with times in the event's timezone", () => {
        const values = valuesOf(columns, row);
        expect(values).toMatchObject({
            "Delegate A": "Ann",
            "Company A": "A Co",
            "Delegate B": "Bea",
            "Company B": "B Co",
            "What They Share": "Leadership Development",
            Day: "Wednesday",
            Location: "Lounge",
            "Cvent Sync": "Not pushed",
            Source: "Portal",
        });
        expect(values["Time Slot"]).toMatch(/^9:00\sAM$/);
        expect(valuesOf(columns, { ...row, shared: "", source: "cvent" })).toMatchObject({ "What They Share": null, Source: "Cvent" });
    });
});

describe("one delegate's meetings download", () => {
    const d2d: DelegateMeetingRow = {
        id: "m1",
        kind: "d2d",
        otherName: "Bea",
        otherCompany: "B Co",
        otherCancelled: true,
        isHost: true,
        shared: "Leadership Development",
        score: 40,
        weak: false,
        timeslotId: "t1",
        startTime: START,
        endTime: null,
        location: "Lounge",
        syncStatus: "synced",
        source: "portal",
        readOnly: false,
    };
    const columns = delegateMeetingColumns(TZ);

    test("AC5: has the spec's columns in order", () => {
        expect(headers(columns)).toEqual([
            "Type",
            "With",
            "Company",
            "Not In Cvent",
            "Host",
            "What They Share",
            "Score",
            "Weak Match",
            "Day",
            "Time Slot",
            "Location",
            "Cvent Sync",
            "Source",
        ]);
    });

    test("AC15: Host, Score and Weak Match match the page's chip, score and marker", () => {
        expect(valuesOf(columns, d2d)).toMatchObject({ Host: true, Score: 40, "Weak Match": false });
        expect(valuesOf(columns, { ...d2d, isHost: false, score: 0, weak: true })).toMatchObject({
            Host: false,
            Score: 0,
            "Weak Match": true,
        });
        // A Cvent-only D2D row has no host flag and no score, as the page shows no chip and a dash.
        expect(valuesOf(columns, { ...d2d, isHost: null, score: null, source: "cvent" as const })).toMatchObject({
            Host: false,
            Score: null,
            "Weak Match": false,
        });
        expect(toCsv([{ ...d2d, weak: true }], columns).split("\r\n")[1]).toMatch(/^D2D,Bea,B Co,Yes,Yes,Leadership Development,40,Yes,/);
    });

    test("AC5: each value matches the table, with a Type column for D2D and S2D", () => {
        const values = valuesOf(columns, d2d);
        expect(values).toMatchObject({
            Type: "D2D",
            With: "Bea",
            Company: "B Co",
            "Not In Cvent": true,
            "What They Share": "Leadership Development",
            Day: "Wednesday",
            Location: "Lounge",
            "Cvent Sync": "Synced",
            Source: "Portal",
        });
        expect(values["Time Slot"]).toMatch(/^9:00\sAM$/);
    });

    test("AC5: an S2D meeting is typed S2D and shows nothing they share, as the table shows a dash", () => {
        const s2d = { ...d2d, kind: "s2d" as const, otherName: "Acme", otherCompany: "Sponsor", otherCancelled: false, shared: "", score: null };
        expect(valuesOf(columns, s2d)).toMatchObject({ Type: "S2D", With: "Acme", Company: "Sponsor", "Not In Cvent": false, "What They Share": null, Score: null });
    });
});

describe("roundtables download", () => {
    const row: RoundtableListRow = {
        id: "rt",
        location: "Table 1",
        day: 1,
        startTime: START,
        themeTitle: null,
        seated: 6,
        seats: 8,
        alternates: 1,
        summary: "All in Leadership Development",
        short: true,
        weak: false,
        syncStatus: "not_pushed",
    };
    const columns = roundtableColumns(TZ);

    test("AC5: has the spec's columns in order", () => {
        expect(headers(columns)).toEqual([
            "Table",
            "Short",
            "Weak Match",
            "Day",
            "Time",
            "Theme Title",
            "Seated",
            "Seats",
            "What They Share",
            "Cvent Sync",
        ]);
    });

    test("AC5: each value matches the table, with the chips as flags and the seat count split in two", () => {
        const values = valuesOf(columns, row);
        expect(values).toMatchObject({
            Table: "Table 1",
            Short: true,
            "Weak Match": false,
            Day: "Wednesday",
            "Theme Title": null,
            Seated: 6,
            Seats: 8,
            "What They Share": "All in Leadership Development",
            "Cvent Sync": "Not pushed",
        });
        expect(values.Time).toMatch(/^9:00\sAM$/);
        expect(valuesOf(columns, { ...row, themeTitle: "Leading teams" })["Theme Title"]).toBe("Leading teams");
    });

    test("AC14: an empty table's seated count is written as 0", () => {
        expect(valuesOf(columns, { ...row, seated: 0 }).Seated).toBe(0);
    });
});

describe("unassigned delegates download", () => {
    const row: DelegateBrief = { delegateId: "d1", name: "Dee", company: "", email: "dee@example.com" };

    test("AC5: has the spec's columns in order", () => {
        expect(headers(UNASSIGNED_COLUMNS)).toEqual(["Name", "Company", "Email"]);
    });

    test("AC5: each value matches the table, plus the email", () => {
        expect(valuesOf(UNASSIGNED_COLUMNS, row)).toEqual({ Name: "Dee", Company: null, Email: "dee@example.com" });
    });
});
