import { describe, test, expect } from "vitest";
import type { Attendee, Timeslot } from "@/types";
import type { ScheduledMeetingRow } from "@/lib/db/schema";
import type { CventExistingAppointment } from "@/lib/cvent/client";
import type { MatchingContext } from "@/lib/matching/data";
import { emptyProfile } from "@/lib/attendees/formatProfile";
import { DEFAULT_MATCHING_SETTINGS } from "@/lib/matching/settings";
import { cventOnlyForDelegates, delegateMeetingCounts } from "@/lib/matching/delegateMeetings";
import { buildAllD2DMeetingRows, buildDelegateMeetingRows } from "./meetingRows";

// ---------------------------------------------------------------------------
// The delegate meeting rows behind a delegate's page and the "All scheduled" D2D download.
// Built from fixed matching data, with no database or Cvent.
// ---------------------------------------------------------------------------

/**
 * Builds a delegate who shares an interest with every other.
 *
 * @param {string} id - The Salesforce id.
 * @returns {Attendee} The delegate.
 */
function delegate(id: string): Attendee {
    return {
        id,
        cventContactId: `c-${id}`,
        salesforceId: id,
        accountId: `acct-${id}`,
        name: `Name ${id}`,
        email: "",
        phone: "",
        role: "delegate",
        company: `Company ${id}`,
        title: "",
        sponsorTier: null,
        networkingProfileComplete: true,
        conferenceOnly: false,
        profile: { ...emptyProfile(), meetingInterests: ["Leadership Development"] },
        scheduling: { maxSameCompanyMeetings: 2, requestedSponsorAccountIds: [] },
    };
}

const SPONSOR: Attendee = {
    ...delegate("s1"),
    role: "sponsor",
    accountId: "acct-s",
    name: "Rep",
    company: "Sponsor Co",
    sponsorTier: "standard",
};

/**
 * Builds a Day 1 slot.
 *
 * @param {string} id - The timeslot id.
 * @param {string} hhmm - The start time.
 * @returns {Timeslot} The slot.
 */
function slot(id: string, hhmm: string): Timeslot {
    const start = `2027-01-20T${hhmm}:00.000Z`;
    return { id, day: 1, startTime: start, endTime: start, capacity: 10, locationId: "loc", appointmentTypeId: "t", appointmentTypeName: "D2D", kind: "delegate_delegate" };
}

/**
 * Builds a scheduled_meetings row.
 *
 * @param {Partial<ScheduledMeetingRow>} partial - The fields to set.
 * @returns {ScheduledMeetingRow} The row.
 */
function row(partial: Partial<ScheduledMeetingRow>): ScheduledMeetingRow {
    return {
        id: "m",
        eventCode: "EVT",
        kind: "delegate_delegate",
        attendeeA: "",
        attendeeB: "",
        day: 1,
        timeslotId: "t1",
        passNumber: 6,
        mutual: false,
        matchKind: "profile_match",
        rank: null,
        source: "portal",
        locationId: "loc",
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
 * @param {string} hhmm - The start time.
 * @param {string[]} people - The participants' Salesforce ids.
 * @returns {CventExistingAppointment} The appointment.
 */
function appointment(id: string, hhmm: string, people: string[]): CventExistingAppointment {
    return {
        id,
        startTime: `2027-01-20T${hhmm}:00.000Z`,
        endTime: null,
        participantContactIds: people.map((p) => `c-${p}`),
        hostContactIds: [`c-${people[0]}`],
        locationName: "Lounge",
        locationId: null,
        typeName: null,
        typeId: null,
    };
}

/**
 * Builds the matching data: two portal D2D meetings, one pushed, an S2D meeting,
 * a D2D appointment only in Cvent and an S2D appointment only in Cvent.
 *
 * @returns {MatchingContext} The data.
 */
function context(): MatchingContext {
    const attendees = [delegate("d1"), delegate("d2"), delegate("d3"), delegate("d4"), SPONSOR];
    const timeslots = [slot("t1", "09:00"), slot("t2", "10:00"), slot("t3", "11:00")];
    const rows = [
        row({ id: "d2d-late", attendeeA: "d3", attendeeB: "d4", timeslotId: "t3" }),
        row({ id: "d2d-early", attendeeA: "d1", attendeeB: "d2", timeslotId: "t1", cventAppointmentId: "appt-pushed", lastPushedAt: new Date(1) }),
        row({ id: "s2d", kind: "sponsor_delegate", attendeeA: "acct-s", attendeeB: "d1", timeslotId: "t2", matchKind: "sponsor_choice" }),
    ];
    const appointments = [
        appointment("appt-pushed", "09:00", ["d1", "d2"]),
        appointment("appt-cvent-d2d", "10:00", ["d3", "d2"]),
        appointment("appt-cvent-s2d", "10:30", ["s1", "d4"]),
    ];
    const cventOnly = cventOnlyForDelegates(appointments, attendees, new Set(["appt-pushed"]));
    return {
        attendees,
        attendeesRead: true,
        scheduleData: {
            timeslots,
            locations: [{ id: "loc", name: "Lounge", capacity: Infinity, parentLocationId: null }],
            timeslotById: new Map(timeslots.map((t) => [t.id, t])),
            locationById: new Map([["loc", { id: "loc", name: "Lounge", capacity: Infinity, parentLocationId: null }]]),
            timezone: "America/Chicago",
            appointmentTypes: [],
            appointmentTypeKinds: null,
        },
        settings: DEFAULT_MATCHING_SETTINGS,
        rows,
        roundtableRows: [],
        seatRows: [],
        appointments,
        slotById: new Map(timeslots.map((t) => [t.id, t])),
        cventOnly,
        counts: delegateMeetingCounts(rows, cventOnly),
    };
}

describe("buildAllD2DMeetingRows", () => {
    test("AC8: lists each D2D meeting once, including a D2D appointment only in Cvent, sorted by start time", () => {
        const rows = buildAllD2DMeetingRows(context());

        expect(rows.map((r) => r.id)).toEqual(["d2d-early", "cvent-appt-cvent-d2d", "d2d-late"]);
        expect(rows[0]).toMatchObject({
            delegateAName: "Name d1",
            delegateACompany: "Company d1",
            delegateBName: "Name d2",
            delegateBCompany: "Company d2",
            syncStatus: "synced",
            source: "portal",
            location: "Lounge",
        });
        expect(rows[0].shared).not.toBe("");
        expect(rows[1]).toMatchObject({
            delegateAName: "Name d3",
            delegateBName: "Name d2",
            shared: "",
            syncStatus: "synced",
            source: "cvent",
        });
        expect(rows[2]).toMatchObject({ syncStatus: "not_pushed", source: "portal" });
    });

    test("AC8: holds every D2D meeting from every delegate's page exactly once, and no S2D meeting", () => {
        const ctx = context();
        const delegates = ctx.attendees.filter((a) => a.role === "delegate");
        const fromPages = new Set(
            delegates.flatMap((d) => buildDelegateMeetingRows(ctx, d).filter((m) => m.kind === "d2d").map((m) => m.id)),
        );

        const ids = buildAllD2DMeetingRows(ctx).map((r) => r.id);

        expect(new Set(ids)).toEqual(fromPages);
        expect(ids).toHaveLength(fromPages.size);
        expect(ids).not.toContain("s2d");
        expect(ids).not.toContain("cvent-appt-cvent-s2d");
    });
});

describe("buildDelegateMeetingRows", () => {
    test("builds one delegate's D2D and S2D meetings by start time", () => {
        const ctx = context();
        const d1 = ctx.attendees.find((a) => a.salesforceId === "d1")!;

        const rows = buildDelegateMeetingRows(ctx, d1);

        expect(rows.map((r) => [r.kind, r.id])).toEqual([
            ["d2d", "d2d-early"],
            ["s2d", "s2d"],
        ]);
        expect(rows[0]).toMatchObject({ otherName: "Name d2", isHost: true, readOnly: false });
        expect(rows[1]).toMatchObject({ otherName: "Sponsor Co", otherCompany: "Sponsor", readOnly: true });
    });
});
