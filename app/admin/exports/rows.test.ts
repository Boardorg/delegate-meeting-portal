import { describe, test, expect } from "vitest";
import type { Attendee, Timeslot } from "@/types";
import type { RoundtableRow, RoundtableSeatRow, ScheduledMeetingRow } from "@/lib/db/schema";
import type { CventExistingAppointment } from "@/lib/cvent/client";
import type { MatchingContext } from "@/lib/matching/data";
import { emptyProfile } from "@/lib/attendees/formatProfile";
import { DEFAULT_MATCHING_SETTINGS } from "@/lib/matching/settings";
import { toCsv } from "@/lib/admin/csv";
import {
    DELEGATE_DETAIL_COLUMNS,
    delegateDetailRows,
    delegateMeetingColumns,
    delegateMeetingRows,
    roundtableColumns,
    roundtableRows,
    sponsorMeetingColumns,
    sponsorMeetingRows,
} from "./rows";

// ---------------------------------------------------------------------------
// The scheduled meeting and roundtable rows for the admin downloads.
// The matching data is built by hand, so no database or Cvent is needed.
// ---------------------------------------------------------------------------

/**
 * Builds an attendee.
 *
 * @param {string} id - The Salesforce id, also used for the Cvent contact id.
 * @param {Partial<Attendee>} [partial] - Fields to set.
 * @returns {Attendee} The attendee.
 */
function person(id: string, partial: Partial<Attendee> = {}): Attendee {
    return {
        id,
        cventContactId: `c-${id}`,
        salesforceId: id,
        accountId: `acct-${id}`,
        name: `Name ${id}`,
        email: `${id}@example.com`,
        phone: "",
        role: "delegate",
        company: `Co ${id}`,
        title: "VP",
        sponsorTier: null,
        networkingProfileComplete: true,
        profile: emptyProfile(),
        scheduling: { maxSameCompanyMeetings: 2, requestedSponsorAccountIds: [] },
        ...partial,
    };
}

/**
 * Builds a Day 1 slot lasting 20 minutes.
 *
 * @param {string} id - The timeslot id.
 * @param {string} hhmm - The UTC start time.
 * @returns {Timeslot} The slot.
 */
function slot(id: string, hhmm: string): Timeslot {
    const start = new Date(`2027-01-20T${hhmm}:00.000Z`);
    return {
        id,
        day: 1,
        startTime: start.toISOString(),
        endTime: new Date(start.getTime() + 20 * 60000).toISOString(),
        capacity: 5,
        locationId: `loc-${id}`,
        appointmentTypeId: "x",
        appointmentTypeName: "x",
        kind: "sponsor_delegate",
    };
}

/**
 * Builds a scheduled_meetings row.
 *
 * @param {Partial<ScheduledMeetingRow>} partial - The fields to set.
 * @returns {ScheduledMeetingRow} The row.
 */
function meeting(partial: Partial<ScheduledMeetingRow>): ScheduledMeetingRow {
    return {
        id: "m1",
        eventCode: "EVT",
        kind: "sponsor_delegate",
        attendeeA: "acct-s1",
        attendeeB: "d1",
        day: 1,
        timeslotId: "t1",
        passNumber: 1,
        mutual: false,
        matchKind: "sponsor_choice",
        rank: 3,
        source: "portal",
        locationId: "loc-t1",
        cventAppointmentId: null,
        lastModifiedAt: null,
        lastPushedAt: null,
        createdAt: new Date(0),
        ...partial,
    };
}

/**
 * Builds a Cvent appointment.
 *
 * @param {string} id - The appointment id.
 * @param {string[]} contactIds - The participants' Cvent contact ids.
 * @param {string} startTime - The ISO start time.
 * @returns {CventExistingAppointment} The appointment.
 */
function appointment(id: string, contactIds: string[], startTime: string): CventExistingAppointment {
    return {
        id,
        startTime,
        endTime: null,
        participantContactIds: contactIds,
        hostContactIds: [contactIds[0]],
        locationName: "Cvent Room",
        locationId: null,
        typeName: null,
        typeId: null,
    };
}

const SLOTS = [slot("t1", "09:00"), slot("t2", "10:00"), slot("t3", "11:00")];

/**
 * Builds the matching data for one event.
 *
 * @param {Partial<MatchingContext>} partial - The fields to set.
 * @returns {MatchingContext} The data.
 */
function context(partial: Partial<MatchingContext>): MatchingContext {
    return {
        attendees: [
            person("s1", { role: "sponsor", company: "Acme", accountId: "acct-s1" }),
            person("s2", { role: "sponsor", company: "Beta", accountId: "acct-s2" }),
            person("d1"),
            person("d2", { cventCancelled: true }),
            person("d3"),
        ],
        scheduleData: {
            timeslots: SLOTS,
            locations: [],
            timeslotById: new Map(SLOTS.map((t) => [t.id, t])),
            locationById: new Map([["loc-t1", { id: "loc-t1", name: "Booth 1" }]]) as never,
            timezone: "America/New_York",
            appointmentTypes: [],
            appointmentTypeKinds: null,
        },
        settings: DEFAULT_MATCHING_SETTINGS,
        rows: [],
        roundtableRows: [],
        seatRows: [],
        appointments: [],
        slotById: new Map(SLOTS.map((t) => [t.id, t])),
        cventOnly: [],
        counts: new Map(),
        ...partial,
    };
}

describe("sponsorMeetingRows", () => {
    const rows = [
        meeting({ id: "m1", attendeeA: "acct-s2", attendeeB: "d1", timeslotId: "t1" }),
        meeting({
            id: "m2",
            attendeeA: "acct-s1",
            attendeeB: "d2",
            timeslotId: "t2",
            locationId: null,
            cventAppointmentId: "ap-2",
            lastPushedAt: new Date(1000),
        }),
        // A D2D meeting never shows up in the sponsor download.
        meeting({ id: "m3", kind: "delegate_delegate", attendeeA: "d1", attendeeB: "d3" }),
    ];

    test("lists every company's meetings with names, times in the event's timezone and sync status", () => {
        const out = sponsorMeetingRows(context({ rows }));
        expect(out.map((r) => r.meetingId)).toEqual(["m2", "m1"]);
        expect(out[0]).toMatchObject({
            sponsorCompany: "Acme",
            delegateName: "Name d2",
            delegateEmail: "d2@example.com",
            delegateNotRegistered: true,
            syncStatus: "Synced",
            cventAppointmentId: "ap-2",
        });
        expect(out[1]).toMatchObject({ sponsorCompany: "Beta", location: "Booth 1", syncStatus: "Not pushed" });

        const csv = toCsv(sponsorMeetingColumns("America/New_York"), out).split("\r\n");
        expect(csv[0].startsWith("Sponsor,Sponsor Account ID,Day,Date,Start,End,Location,Delegate")).toBe(true);
        // 10:00 UTC is 5:00 AM in New York in January.
        expect(csv[1]).toContain(",1,2027-01-20,5:00 AM,5:20 AM,");
    });

    test("keeps only one company's meetings when a company is given", () => {
        const out = sponsorMeetingRows(context({ rows }), "acct-s2");
        expect(out.map((r) => r.meetingId)).toEqual(["m1"]);
    });

    test("adds the company's appointments that are only in Cvent", () => {
        const ctx = context({
            rows,
            appointments: [
                appointment("ap-2", ["c-s1", "c-d2"], "2027-01-20T10:00:00.000Z"),
                appointment("ap-9", ["c-s1", "c-d3"], "2027-01-20T11:00:00.000Z"),
            ],
        });
        const out = sponsorMeetingRows(ctx, "acct-s1");
        expect(out).toHaveLength(2);
        expect(out[1]).toMatchObject({
            source: "cvent",
            delegateName: "Name d3",
            location: "Cvent Room",
            cventAppointmentId: "ap-9",
        });
    });
});

describe("delegateMeetingRows", () => {
    test("lists only D2D meetings, with the host first", () => {
        const ctx = context({
            rows: [
                meeting({ id: "s2d", attendeeA: "acct-s1", attendeeB: "d1" }),
                meeting({ id: "d2d", kind: "delegate_delegate", attendeeA: "d3", attendeeB: "d1", timeslotId: "t3" }),
            ],
        });
        const out = delegateMeetingRows(ctx);
        expect(out).toHaveLength(1);
        expect(out[0]).toMatchObject({ meetingId: "d2d", hostId: "d3", guestId: "d1" });
        expect(out[0].host?.name).toBe("Name d3");
    });

    const d2d = meeting({ id: "d2d", kind: "delegate_delegate", attendeeA: "d1", attendeeB: "d3" });

    test("writes both titles and why the pair matched", () => {
        const ctx = context({
            attendees: [
                person("d1", { title: "CLO", profile: { ...emptyProfile(), interestAreas: ["Coaching", "AI"] } }),
                person("d3", { title: "VP, Talent", profile: { ...emptyProfile(), interestAreas: ["Coaching", "Onboarding"] } }),
            ],
            rows: [d2d],
        });
        const out = delegateMeetingRows(ctx);
        expect(out[0].reason).toBe("Both: Coaching.");
        expect(out[0].score).toBeGreaterThan(0);

        const [header, row] = toCsv(delegateMeetingColumns("UTC"), out).split("\r\n");
        expect(header).toContain("Host,Host Title,Host Seniority,Host Company");
        expect(header).toContain("Guest,Guest Title,Guest Seniority,Guest Company");
        expect(header).toContain("Match Score,Weak Match,Match Reason");
        expect(row).toContain("Name d1,CLO,Needs review,Co d1");
        expect(row).toContain('Name d3,"VP, Talent",Needs review,Co d3');
        expect(row).toContain("Both: Coaching.");
    });

    test("marks a pair weak only when it scores below the event's minimum", () => {
        const profile = { ...emptyProfile(), interestAreas: ["Coaching"] };
        const attendees = [person("d1", { profile }), person("d3", { profile })];
        const score = delegateMeetingRows(context({ attendees, rows: [d2d] }))[0].score!;
        /**
         * Whether the pair is weak under a minimum score.
         *
         * @param {number} minScore - The event's minimum D2D score.
         * @returns {boolean | null} The row's weak flag.
         */
        const weakAt = (minScore: number): boolean | null => {
            const settings = {
                ...DEFAULT_MATCHING_SETTINGS,
                d2d: { ...DEFAULT_MATCHING_SETTINGS.d2d, minScore },
            };
            return delegateMeetingRows(context({ attendees, rows: [d2d], settings }))[0].weak;
        };
        expect(weakAt(score)).toBe(false);
        expect(weakAt(score + 1)).toBe(true);
    });

    test("scores bands from the delegates D2D can match, like the run does", () => {
        // The middle band is only held by a delegate the run leaves out, so the other two are neighbours.
        const ctx = context({
            attendees: [
                person("d1", { profile: { ...emptyProfile(), companySize: "1-100" } }),
                person("d2", { conferenceOnly: true, profile: { ...emptyProfile(), companySize: "101-500" } }),
                person("d3", { profile: { ...emptyProfile(), companySize: "501-1000" } }),
            ],
            rows: [d2d],
        });
        expect(delegateMeetingRows(ctx)[0].reason).toBe("Similar company size.");
    });

    test("leaves the match details blank for an appointment only in Cvent or an unknown delegate", () => {
        const ctx = context({
            rows: [meeting({ id: "gone", kind: "delegate_delegate", attendeeA: "d1", attendeeB: "unknown" })],
            cventOnly: [
                {
                    appointment: appointment("ap-9", ["c-d1", "c-d3"], "2027-01-20T11:00:00.000Z"),
                    delegateIds: ["d1", "d3"],
                    hasSponsor: false,
                },
            ],
        });
        const out = delegateMeetingRows(ctx);
        expect(out).toHaveLength(2);
        for (const r of out) expect(r).toMatchObject({ score: null, weak: null, reason: null });
    });
});

describe("delegateDetailRows", () => {
    test("lists every delegate by name, with unregistered ones marked and sponsor reps left out", () => {
        const attendees = [
            person("d2", { name: "Zoe", cventCancelled: true }),
            person("s1", { role: "sponsor", name: "Rep" }),
            person("d1", { name: "Ana" }),
        ];
        const out = delegateDetailRows(attendees);
        expect(out.map((r) => r.delegate.name)).toEqual(["Ana", "Zoe"]);
        const column = DELEGATE_DETAIL_COLUMNS.find((c) => c.header === "Not Registered")!;
        expect(out.map((r) => column.value(r))).toEqual([false, true]);
        // The loader shares one array per request, so it must keep its order.
        expect(attendees.map((a) => a.salesforceId)).toEqual(["d2", "s1", "d1"]);
    });

    test("writes the title, the profile answers and the requested sponsors by name", () => {
        const out = delegateDetailRows([
            person("s1", { role: "sponsor", accountId: "acct-s1", company: "Acme" }),
            person("d1", {
                title: "Director, Learning",
                profile: {
                    ...emptyProfile(),
                    companySize: "1,001-5,000",
                    interestAreas: ["Data, Reporting & Learning Analytics", "Onboarding"],
                },
                scheduling: { maxSameCompanyMeetings: 2, requestedSponsorAccountIds: ["acct-s1", "acct-gone"] },
            }),
        ]);
        const cells = Object.fromEntries(DELEGATE_DETAIL_COLUMNS.map((c) => [c.header, c.value(out[0])]));
        expect(cells).toMatchObject({
            Title: "Director, Learning",
            Company: "Co d1",
            "Company Size": "1,001-5,000",
            "Current Focus Topics": "Data, Reporting & Learning Analytics; Onboarding",
            "Annual Revenue": null,
            "Sponsors Requested": "Acme; acct-gone",
        });
    });
});

describe("seniority in the downloads", () => {
    test("writes each delegate's level, and marks unclear titles for review", () => {
        const out = delegateDetailRows([
            person("d1", { profile: { ...emptyProfile(), seniority: "Director" } }),
            person("d2"),
        ]);
        const column = DELEGATE_DETAIL_COLUMNS.find((c) => c.header === "Seniority")!;
        expect(out.map((r) => column.value(r))).toEqual(["Director", "Needs review"]);
    });

    test("counts seniority in a D2D pair's score and reason when it is turned on", () => {
        const settings = {
            ...DEFAULT_MATCHING_SETTINGS,
            d2d: { ...DEFAULT_MATCHING_SETTINGS.d2d, questions: [{ id: "seniority" as const, enabled: true }] },
        };
        const vp = { ...emptyProfile(), seniority: "VP" };
        const out = delegateMeetingRows(
            context({
                settings,
                attendees: [person("d1", { profile: vp }), person("d2", { profile: vp })],
                rows: [meeting({ kind: "delegate_delegate", attendeeA: "d1", attendeeB: "d2" })],
            }),
        );
        expect(out[0]).toMatchObject({ score: 100, reason: "Same seniority." });
        const cells = Object.fromEntries(delegateMeetingColumns("UTC").map((c) => [c.header, c.value(out[0])]));
        expect(cells).toMatchObject({ "Host Seniority": "VP", "Guest Seniority": "VP" });
    });
});

describe("roundtableRows", () => {
    /**
     * Builds a roundtable.
     *
     * @param {string} id - The roundtable id.
     * @param {string} timeslotId - Its slot.
     * @returns {RoundtableRow} The roundtable.
     */
    function table(id: string, timeslotId: string): RoundtableRow {
        return {
            id,
            eventCode: "EVT",
            timeslotId,
            locationId: null,
            themeTitle: `Theme ${id}`,
            description: null,
            cventAppointmentId: null,
            lastModifiedAt: null,
            lastPushedAt: null,
            createdAt: new Date(0),
        };
    }

    /**
     * Builds a seat.
     *
     * @param {string} roundtableId - The table.
     * @param {string} delegateId - The delegate.
     * @param {RoundtableSeatRow["role"]} role - Seated or alternate.
     * @param {number} position - The order within the role.
     * @returns {RoundtableSeatRow} The seat.
     */
    function seat(roundtableId: string, delegateId: string, role: RoundtableSeatRow["role"], position: number): RoundtableSeatRow {
        return { id: position, eventCode: "EVT", roundtableId, delegateId, role, position, reason: null, score: 80, createdAt: new Date(0) };
    }

    test("writes one row per seat, seated before alternates, and one row for an empty table", () => {
        const ctx = context({
            roundtableRows: [table("rt-2", "t2"), table("rt-1", "t1")],
            seatRows: [seat("rt-1", "d3", "alternate", 1), seat("rt-1", "d1", "seated", 1)],
        });
        const out = roundtableRows(ctx);
        expect(out.map((r) => [r.roundtableId, r.role, r.delegateId])).toEqual([
            ["rt-1", "Seated", "d1"],
            ["rt-1", "Alternate", "d3"],
            ["rt-2", "", ""],
        ]);
        const csv = toCsv(roundtableColumns("UTC"), out).split("\r\n");
        expect(csv[1]).toContain("Theme rt-1,Seated,1,Name d1,VP,Co d1,d1@example.com,d1,80");
    });
});
