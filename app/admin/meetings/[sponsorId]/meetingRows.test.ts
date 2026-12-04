import { describe, test, expect } from "vitest";
import type { Attendee, Location, Timeslot } from "@/types";
import type { ScheduledMeetingRow } from "@/lib/db/schema";
import type { CventExistingAppointment } from "@/lib/cvent/client";
import { emptyProfile } from "@/lib/attendees/formatProfile";
import {
    buildAllSponsorMeetingRows,
    buildCompanyMeetingRows,
    type SponsorMeetingSources,
} from "./meetingRows";

// ---------------------------------------------------------------------------
// The sponsor meeting rows shared by a company's page and the "All scheduled" download.
// Built from fixed data, with no database or Cvent.
// ---------------------------------------------------------------------------

/**
 * Builds an attendee.
 *
 * @param {string} id - The Salesforce id.
 * @param {"sponsor" | "delegate"} role - The role.
 * @param {string} name - The name, which is also the company for a sponsor rep.
 * @param {string} [accountId] - The sponsor company's Account id.
 * @returns {Attendee} The attendee.
 */
function person(id: string, role: "sponsor" | "delegate", name: string, accountId = ""): Attendee {
    return {
        id,
        cventContactId: `c-${id}`,
        salesforceId: id,
        accountId,
        name,
        email: "",
        phone: "",
        role,
        company: role === "sponsor" ? name : `${name} Inc`,
        title: "",
        sponsorTier: role === "sponsor" ? "standard" : null,
        profile: emptyProfile(),
        scheduling: { maxSameCompanyMeetings: null, requestedSponsorAccountIds: [] },
    };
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
        kind: "sponsor_delegate",
        attendeeA: "",
        attendeeB: "",
        day: 1,
        timeslotId: "t1",
        passNumber: 1,
        mutual: false,
        matchKind: "sponsor_choice",
        rank: 3,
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
 * Builds a Day 1 slot at the booth location.
 *
 * @param {string} id - The timeslot id.
 * @param {string} hhmm - The start time.
 * @returns {Timeslot} The slot.
 */
function slot(id: string, hhmm: string): Timeslot {
    const start = `2027-01-20T${hhmm}:00.000Z`;
    return { id, day: 1, startTime: start, endTime: start, capacity: 5, locationId: "loc", appointmentTypeId: "t", appointmentTypeName: "S2D", kind: "sponsor_delegate" };
}

const BOOTH: Location = { id: "loc", name: "Booth 1", capacity: Infinity, parentLocationId: null };
const SLOTS = [slot("t1", "09:00"), slot("t2", "10:00"), slot("t3", "11:00")];

// Zeta comes first in the attendee list, so sorting by company is visible.
const ATTENDEES = [
    person("sz", "sponsor", "Zeta", "acct-z"),
    person("sa", "sponsor", "Alpha", "acct-a"),
    person("d1", "delegate", "Dee"),
    person("d2", "delegate", "Eve"),
];

// An appointment for Zeta that this database has no meeting for, between its two portal meetings.
const CVENT_ONLY: CventExistingAppointment = {
    id: "appt-elsewhere",
    startTime: "2027-01-20T09:30:00.000Z",
    endTime: null,
    participantContactIds: ["c-sz", "c-d2"],
    hostContactIds: ["c-sz"],
    locationName: "Booth 1",
    locationId: null,
    typeName: null,
    typeId: null,
};

/**
 * Builds the event's data for these tests.
 *
 * @returns {SponsorMeetingSources} The data.
 */
function sources(): SponsorMeetingSources {
    return {
        attendees: ATTENDEES,
        meetingRows: [
            row({ id: "z-late", attendeeA: "acct-z", attendeeB: "d1", timeslotId: "t3" }),
            row({ id: "a-only", attendeeA: "acct-a", attendeeB: "d2", timeslotId: "t2", matchKind: "mutual", mutual: true }),
            row({ id: "z-early", attendeeA: "acct-z", attendeeB: "d2", timeslotId: "t1", cventAppointmentId: "appt-here", lastPushedAt: new Date(1) }),
            // A D2D meeting has a delegate on the A side, so it belongs to no company.
            row({ id: "d2d", kind: "delegate_delegate", attendeeA: "d1", attendeeB: "d2", timeslotId: "t2" }),
        ],
        scheduleData: {
            timeslotById: new Map(SLOTS.map((t) => [t.id, t])),
            locationById: new Map([[BOOTH.id, BOOTH]]),
        },
        appointments: [],
        activeAppointments: [
            CVENT_ONLY,
            { ...CVENT_ONLY, id: "appt-here", startTime: SLOTS[0].startTime, participantContactIds: ["c-sz", "c-d2"] },
        ],
    };
}

describe("buildCompanyMeetingRows", () => {
    test("builds one company's rows by start time, with its Cvent-only appointment, and counts both kinds", () => {
        const { meetings, meetingRowCount, cventOnlyCount } = buildCompanyMeetingRows(sources(), "acct-z");

        expect(meetings.map((m) => m.id)).toEqual(["z-early", "cvent-appt-elsewhere", "z-late"]);
        expect(meetings[1]).toMatchObject({ source: "cvent", delegateName: "Eve", syncStatus: "synced", location: "Booth 1" });
        expect(meetings[0]).toMatchObject({ delegateName: "Eve", syncStatus: "synced", location: "Booth 1" });
        expect(meetings[2]).toMatchObject({ delegateName: "Dee", syncStatus: "not_pushed" });
        expect(meetingRowCount).toBe(2);
        expect(cventOnlyCount).toBe(1);
    });
});

describe("buildAllSponsorMeetingRows", () => {
    test("AC7: is exactly the union of every company's rows, Cvent-only rows included, sorted by company then start time", () => {
        const data = sources();

        const all = buildAllSponsorMeetingRows(data);

        const alpha = buildCompanyMeetingRows(data, "acct-a").meetings.map((m) => ({ ...m, sponsorCompany: "Alpha" }));
        const zeta = buildCompanyMeetingRows(data, "acct-z").meetings.map((m) => ({ ...m, sponsorCompany: "Zeta" }));
        expect(all).toEqual([...alpha, ...zeta]);
        expect(all.map((m) => [m.sponsorCompany, m.id])).toEqual([
            ["Alpha", "a-only"],
            ["Zeta", "z-early"],
            ["Zeta", "cvent-appt-elsewhere"],
            ["Zeta", "z-late"],
        ]);
    });

    test("AC7: leaves out D2D meetings, which belong to no company", () => {
        expect(buildAllSponsorMeetingRows(sources()).some((m) => m.id === "d2d")).toBe(false);
    });

    test("AC7: is empty when the event has no sponsors", () => {
        expect(buildAllSponsorMeetingRows({ ...sources(), attendees: [] })).toEqual([]);
    });
});
