import { describe, test, expect, vi, beforeEach } from "vitest";
import type { Attendee, Location, Timeslot } from "@/types";
import { emptyProfile } from "@/lib/attendees/formatProfile";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

// ---------------------------------------------------------------------------
// The per-sponsor page: its meeting counts, and the slots the Edit and Create
// Meeting windows offer. The DB, attendee loader, Cvent and settings are mocked.
// ---------------------------------------------------------------------------

const loadAttendees = vi.fn();
const loadEventScheduleData = vi.fn();
const getEventSettings = vi.fn();
const getEventAppointments = vi.fn();
const getAppointmentsByEvent = vi.fn();

// Every query returns these rows. `.limit()` returns them too.
let rows: unknown[] = [];

/**
 * The result of a mocked `.where()`: awaitable, with a `.limit()` that gives the same rows.
 *
 * @returns {Promise<unknown[]> & { limit: () => Promise<unknown[]> }} The rows.
 */
function whereResult() {
    return Object.assign(Promise.resolve(rows), { limit: async () => rows });
}

const dbUpdate = vi.fn();
const dbInsert = vi.fn();
// Every where condition, from selects, updates and deletes, so a test can read what they filtered on.
const whereConds = vi.fn<(cond: SQL) => void>();

vi.mock("@/lib/db/client", () => ({
    db: {
        select: () => ({
            from: () => ({
                where: (cond: SQL) => {
                    whereConds(cond);
                    return whereResult();
                },
            }),
        }),
        update: (...a: unknown[]) => {
            dbUpdate(...a);
            return {
                set: () => ({
                    where: async (cond: SQL) => {
                        whereConds(cond);
                    },
                }),
            };
        },
        delete: () => ({
            where: async (cond: SQL) => {
                whereConds(cond);
            },
        }),
        insert: (...a: unknown[]) => {
            dbInsert(...a);
            return { values: async () => undefined };
        },
    },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// False makes the loader report a failed Cvent attendee lookup, with the same empty list the pages get.
let attendeesRead = true;

vi.mock("@/lib/attendees/loader", () => ({
    loadAttendees: (...a: unknown[]) => loadAttendees(...a),
    loadAttendeesWithStatus: async (...a: unknown[]) =>
        attendeesRead ? { attendees: await loadAttendees(...a), attendeesRead } : { attendees: [], attendeesRead },
}));
vi.mock("@/lib/cvent/mapper", () => ({
    loadEventScheduleData: (...a: unknown[]) => loadEventScheduleData(...a),
}));
vi.mock("@/lib/events/settings", () => ({
    getEventSettings: (...a: unknown[]) => getEventSettings(...a),
}));
vi.mock("@/lib/cvent/client", () => ({
    getAppointmentsByEvent: (...a: unknown[]) => getAppointmentsByEvent(...a),
    getEventAppointments: (...a: unknown[]) => getEventAppointments(...a),
    cancelAppointment: vi.fn(),
}));
vi.mock("@/lib/cvent/push", () => ({
    pushMeetingRows: vi.fn(async () => ({ total: 0, pushed: 0, failed: 0, results: [] })),
    needsSync: vi.fn(),
    // Every stored slot is listed in these tests, so the lookup is the listed slots.
    loadStoredSlots: vi.fn(async (_eventCode: string, data: { timeslotById: Map<string, unknown> }) => data.timeslotById),
}));

import {
    createMeeting,
    editMeeting,
    getMeetingDetail,
    getNewMeetingSlots,
    loadMeetingDetail,
    getSlotOptions,
    listAllSponsorMeetingRows,
    pushAllForSponsor,
    pushMeeting,
    removeMeeting,
} from "./actions";
import { loadStoredSlots } from "@/lib/cvent/push";

/**
 * Builds a sponsor rep.
 *
 * @param {string} id - The rep's Salesforce id.
 * @param {string} accountId - The company.
 * @param {Partial<Attendee>} [partial] - Fields to set.
 * @returns {Attendee} The rep.
 */
function sponsor(id: string, accountId: string, partial: Partial<Attendee> = {}): Attendee {
    return {
        id,
        cventContactId: `cvent-${id}`,
        salesforceId: id,
        accountId,
        name: id,
        email: "",
        phone: "",
        role: "sponsor",
        company: accountId,
        title: "",
        sponsorTier: partial.sponsorTier ?? "standard",
        opportunityId: `opp-${accountId}`,
        boothNo: partial.boothNo ?? null,
        purchasedMeetings: partial.purchasedMeetings ?? null,
        bonusMeetings: partial.bonusMeetings ?? null,
        maximumMeetings: partial.maximumMeetings ?? null,
        meetingsAtOnce: null,
        profile: emptyProfile(),
        scheduling: { maxSameCompanyMeetings: null, requestedSponsorAccountIds: [] },
    };
}

/**
 * Builds a Cvent location.
 *
 * @param {string} id - The location id.
 * @param {string} name - The location name.
 * @returns {Location} The location.
 */
function loc(id: string, name: string): Location {
    return { id, name, capacity: Infinity, parentLocationId: null };
}

/**
 * Builds a sponsor slot at a location.
 *
 * @param {string} id - The slot id.
 * @param {string} startTime - ISO start time.
 * @param {string} locationId - The location.
 * @returns {Timeslot} The slot.
 */
function slot(id: string, startTime: string, locationId: string): Timeslot {
    return {
        id,
        day: 1,
        startTime,
        endTime: new Date(new Date(startTime).getTime() + 20 * 60_000).toISOString(),
        capacity: 1,
        locationId,
        appointmentTypeId: "t-s2d",
        appointmentTypeName: "Sponsor to Delegate Meetings",
        kind: "sponsor_delegate",
    };
}

const LOCATIONS = [loc("b2", "Booth 2"), loc("b3", "Booth 3"), loc("b4", "Booth 4"), loc("tbl", "Table 1A")];
const TIMESLOTS = [
    slot("b2-09", "2026-11-10T09:00:00.000Z", "b2"),
    slot("b4-09", "2026-11-10T09:00:00.000Z", "b4"),
    slot("tbl-09", "2026-11-10T09:00:00.000Z", "tbl"),
    slot("b3-10", "2026-11-10T10:00:00.000Z", "b3"),
    slot("b3-11", "2026-11-10T11:00:00.000Z", "b3"),
];

// The three NALES test sponsors, at Booths 2, 3 and 4.
const ATTENDEES = [
    sponsor("bob", "acct-21m", { boothNo: "2", maximumMeetings: 5 }),
    sponsor("ronnie", "acct-lake", { boothNo: "3", purchasedMeetings: 4, bonusMeetings: 1 }),
    sponsor("carolina", "acct-match", { boothNo: "4" }),
];

/**
 * A scheduled_meetings row for Lakeside.
 *
 * @param {string} timeslotId - The meeting's slot.
 * @param {string} locationId - The meeting's location.
 * @returns {Record<string, unknown>} The row.
 */
function lakesideMeeting(timeslotId: string, locationId: string) {
    return {
        id: "m1",
        eventCode: "NALES",
        attendeeA: "acct-lake",
        attendeeB: "d1",
        day: 1,
        timeslotId,
        passNumber: 1,
        mutual: false,
        matchKind: "sponsor_choice",
        rank: 5,
        source: "portal",
        locationId,
        cventAppointmentId: null,
        lastModifiedAt: null,
        lastPushedAt: null,
    };
}

beforeEach(() => {
    attendeesRead = true;
    vi.clearAllMocks();
    rows = [];
    loadAttendees.mockResolvedValue(ATTENDEES);
    getEventSettings.mockResolvedValue({ boothLocations: null });
    getAppointmentsByEvent.mockResolvedValue([]);
    getEventAppointments.mockResolvedValue([]);
    loadEventScheduleData.mockResolvedValue({
        timeslots: TIMESLOTS,
        locations: LOCATIONS,
        timeslotById: new Map(TIMESLOTS.map((t) => [t.id, t])),
        locationById: new Map(LOCATIONS.map((l) => [l.id, l])),
        timezone: "UTC",
    });
});

describe("getMeetingDetail — Salesforce meeting counts", () => {
    test("shows purchased, bonus and maximum from Salesforce", async () => {
        const detail = await getMeetingDetail({ sponsorId: "acct-lake", eventCode: "NALES" });
        expect(detail?.sponsor).toMatchObject({ purchased: 4, bonus: 1, maximum: 5, maximumFromTier: false });
    });

    test("uses the tier fallback when all three are blank", async () => {
        loadAttendees.mockResolvedValue([sponsor("d", "acct-dia", { sponsorTier: "diamond" })]);
        const detail = await getMeetingDetail({ sponsorId: "acct-dia", eventCode: "NALES" });
        expect(detail?.sponsor).toMatchObject({ purchased: null, bonus: null, maximum: 8, maximumFromTier: true });
    });
});

describe("getMeetingDetail — appointments only in Cvent", () => {
    // Lakeside pushed one meeting from here. Another environment pushed a second one.
    const WHITNEY: Attendee = { ...sponsor("whitney", "acct-assemble"), role: "delegate", name: "Whitney Krusee", company: "Assemble" };
    const APPOINTMENTS = [
        { id: "appt-here", startTime: "2026-11-10T10:00:00.000Z", participantContactIds: ["cvent-ronnie", "cvent-whitney"], hostContactIds: ["cvent-ronnie"], locationName: "Booth 3" },
        { id: "appt-other", startTime: "2026-11-10T11:00:00.000Z", participantContactIds: ["cvent-ronnie", "cvent-whitney"], hostContactIds: ["cvent-ronnie"], locationName: "Booth 3" },
    ];

    test("shows a read-only row for each appointment this database has no meeting for, and counts it", async () => {
        loadAttendees.mockResolvedValue([...ATTENDEES, WHITNEY]);
        rows = [{ ...lakesideMeeting("b3-10", "b3"), cventAppointmentId: "appt-here" }];
        getEventAppointments.mockResolvedValue(APPOINTMENTS);

        const detail = await getMeetingDetail({ sponsorId: "acct-lake", eventCode: "NALES" });

        expect(detail?.meetings.map((m) => [m.source, m.cventAppointmentId])).toEqual([
            ["portal", "appt-here"],
            ["cvent", "appt-other"],
        ]);
        expect(detail?.meetings[1]).toMatchObject({
            delegateName: "Whitney Krusee",
            delegateCompany: "Assemble",
            startTime: "2026-11-10T11:00:00.000Z",
            location: "Booth 3",
            syncStatus: "synced",
        });
        expect(detail?.sponsor.scheduledCount).toBe(2);
    });

    test("still loads the page when Cvent can't be read", async () => {
        rows = [lakesideMeeting("b3-10", "b3")];
        getEventAppointments.mockRejectedValue(new Error("Cvent down"));

        const { detail, reads } = await loadMeetingDetail({ sponsorId: "acct-lake", eventCode: "NALES" });

        expect(detail?.meetings).toHaveLength(1);
        expect(detail?.sponsor.scheduledCount).toBe(1);
        // The page ignores this. The download refuses the rows.
        expect(reads.appointmentsRead).toBe(false);
    });

    test("AC16: a company's detail says Cvent's appointments were read when they were", async () => {
        rows = [lakesideMeeting("b3-10", "b3")];
        getEventAppointments.mockResolvedValue(APPOINTMENTS);

        const { reads } = await loadMeetingDetail({ sponsorId: "acct-lake", eventCode: "NALES" });

        expect(reads).toEqual({ appointmentsRead: true, attendeesRead: true, scheduleRead: true });
    });

    test("AC7: the all-sponsors list holds the same rows as the company page, with the company's name and the event's timezone", async () => {
        loadAttendees.mockResolvedValue([...ATTENDEES, WHITNEY]);
        rows = [{ ...lakesideMeeting("b3-10", "b3"), cventAppointmentId: "appt-here" }];
        getEventAppointments.mockResolvedValue(APPOINTMENTS);

        const detail = await getMeetingDetail({ sponsorId: "acct-lake", eventCode: "NALES" });
        const all = await listAllSponsorMeetingRows("NALES");

        expect(all.timezone).toBe("UTC");
        expect(all.reads).toEqual({ appointmentsRead: true, attendeesRead: true, scheduleRead: true });
        expect(all.rows).toEqual(detail?.meetings.map((m) => ({ ...m, sponsorCompany: "acct-lake" })));
    });

    test("AC16: the all-sponsors list says when Cvent's appointment list can't be read", async () => {
        rows = [lakesideMeeting("b3-10", "b3")];
        getEventAppointments.mockRejectedValue(new Error("Cvent down"));

        const all = await listAllSponsorMeetingRows("NALES");

        expect(all.rows.map((m) => m.id)).toEqual(["m1"]);
        expect(all.reads.appointmentsRead).toBe(false);
    });

    test("AC18: the company page loads with the portal's meetings when getAppointmentsByEvent fails", async () => {
        loadAttendees.mockResolvedValue([...ATTENDEES, WHITNEY]);
        rows = [{ ...lakesideMeeting("b3-10", "b3"), cventAppointmentId: "appt-here" }];
        getEventAppointments.mockResolvedValue(APPOINTMENTS);
        getAppointmentsByEvent.mockRejectedValue(new Error("Cvent down"));

        const detail = await getMeetingDetail({ sponsorId: "acct-lake", eventCode: "NALES" });
        const { reads } = await loadMeetingDetail({ sponsorId: "acct-lake", eventCode: "NALES" });

        // The pushed meeting falls back to its slot's time and location.
        expect(detail?.meetings[0]).toMatchObject({ id: "m1", startTime: "2026-11-10T10:00:00.000Z", location: "Booth 3" });
        expect(detail?.sponsor.name).toBe("acct-lake");
        expect(reads.appointmentsRead).toBe(false);
    });

    test("AC16: the all-sponsors list says appointments weren't read when getAppointmentsByEvent alone fails", async () => {
        rows = [lakesideMeeting("b3-10", "b3")];
        getAppointmentsByEvent.mockRejectedValue(new Error("Cvent down"));

        const all = await listAllSponsorMeetingRows("NALES");

        expect(all.rows.map((m) => m.id)).toEqual(["m1"]);
        expect(all.reads.appointmentsRead).toBe(false);
    });

    test("AC16: a failed attendee lookup is reported, even though the company is then unknown", async () => {
        rows = [lakesideMeeting("b3-10", "b3")];
        attendeesRead = false;

        const { detail, reads } = await loadMeetingDetail({ sponsorId: "acct-lake", eventCode: "NALES" });
        const all = await listAllSponsorMeetingRows("NALES");

        // The page still gets null and shows its 404. The download refuses with 503 instead.
        expect(detail).toBeNull();
        expect(reads.attendeesRead).toBe(false);
        expect(await getMeetingDetail({ sponsorId: "acct-lake", eventCode: "NALES" })).toBeNull();
        expect(all.reads.attendeesRead).toBe(false);
    });

    test("AC16: a schedule flagged unread is reported, from the same schedule data the rows used", async () => {
        rows = [lakesideMeeting("b3-10", "b3")];
        loadEventScheduleData.mockResolvedValue({
            timeslots: [],
            locations: [],
            timeslotById: new Map(),
            locationById: new Map(),
            timezone: "UTC",
            unread: true,
        });

        const { detail, reads } = await loadMeetingDetail({ sponsorId: "acct-lake", eventCode: "NALES" });
        const all = await listAllSponsorMeetingRows("NALES");

        // The page still loads, with no times.
        expect(detail?.meetings[0].startTime).toBeNull();
        expect(reads.scheduleRead).toBe(false);
        expect(all.reads.scheduleRead).toBe(false);
        expect(loadEventScheduleData).toHaveBeenCalledTimes(2);
    });
});

describe("Edit and Create Meeting slots — booths", () => {
    test("Create offers Lakeside's own booth first and never another company's booth", async () => {
        const { options } = await getNewMeetingSlots({ sponsorId: "acct-lake", delegateId: "d1", eventCode: "NALES" });

        expect(options.map((o) => o.timeslotId)).toEqual(["b3-10", "b3-11", "tbl-09"]);
    });

    test("Edit offers Lakeside's own booth first and never another company's booth", async () => {
        rows = [lakesideMeeting("b3-10", "b3")];

        const { current, options } = await getSlotOptions({ meetingId: "m1", eventCode: "NALES" });

        expect(current?.timeslotId).toBe("b3-10");
        expect(options[0].ownBooth).toBe(true);
        expect(options.map((o) => o.locationId)).not.toContain("b2");
        expect(options.map((o) => o.locationId)).not.toContain("b4");
    });

    test("Edit doesn't offer the current slot when it is at another company's booth", async () => {
        rows = [lakesideMeeting("b2-09", "b2")];

        const { options } = await getSlotOptions({ meetingId: "m1", eventCode: "NALES" });

        expect(options.map((o) => o.timeslotId)).not.toContain("b2-09");
    });

    test("Create leaves out a time the delegate is booked at in a slot Cvent no longer lists, reading only the two parties' meetings", async () => {
        // d1 has a pushed meeting with another sponsor at 10:00, in a full slot Cvent dropped from its list.
        const booked = { ...lakesideMeeting("x-10", "bx"), id: "m-other", attendeeA: "acct-21m", cventAppointmentId: "appt-x", lastPushedAt: new Date(0) };
        const unrelated = { ...lakesideMeeting("b2-09", "b2"), id: "m-unrelated", attendeeA: "acct-21m", attendeeB: "d9" };
        rows = [booked, unrelated];
        vi.mocked(loadStoredSlots).mockImplementationOnce(async (_eventCode, data) => {
            const map = new Map(data.timeslotById);
            map.set("x-10", slot("x-10", "2026-11-10T10:00:00.000Z", "bx"));
            return map;
        });

        const { options } = await getNewMeetingSlots({ sponsorId: "acct-lake", delegateId: "d1", eventCode: "NALES" });

        expect(options.map((o) => o.timeslotId)).not.toContain("b3-10");
        expect(options.map((o) => o.timeslotId)).toContain("b3-11");
        // Fix 4: only rows of the sponsor or the delegate are sent, so the appointment list is read only when they need it.
        expect(vi.mocked(loadStoredSlots).mock.calls[0][2]).toEqual([booked]);
    });

    test("Edit leaves out a time either party is booked at in a slot Cvent no longer lists, reading only the two parties' meetings", async () => {
        const booked = { ...lakesideMeeting("x-11", "bx"), id: "m-other", attendeeA: "acct-21m", cventAppointmentId: "appt-x", lastPushedAt: new Date(0) };
        const unrelated = { ...lakesideMeeting("b2-09", "b2"), id: "m-unrelated", attendeeA: "acct-21m", attendeeB: "d9" };
        const editing = lakesideMeeting("b3-10", "b3");
        // Every select returns these rows, so the meeting being edited is found first.
        rows = [editing, booked, unrelated];
        vi.mocked(loadStoredSlots).mockImplementationOnce(async (_eventCode, data) => {
            const map = new Map(data.timeslotById);
            map.set("x-11", slot("x-11", "2026-11-10T11:00:00.000Z", "bx"));
            return map;
        });

        const { options } = await getSlotOptions({ meetingId: "m1", eventCode: "NALES" });

        expect(options.map((o) => o.timeslotId)).not.toContain("b3-11");
        const sent = vi.mocked(loadStoredSlots).mock.calls[0][2].map((r) => (r as unknown as { id: string }).id);
        expect(sent).not.toContain("m-unrelated");
        expect(sent).toContain("m-other");
    });

    test("a manual mapping moves the sponsor's own booth", async () => {
        // Lakeside's booth number 3 is mapped to Table 1A, so Booth 3 is no one's booth now.
        getEventSettings.mockResolvedValue({ boothLocations: { "3": "tbl" } });

        const { options } = await getNewMeetingSlots({ sponsorId: "acct-lake", delegateId: "d1", eventCode: "NALES" });

        expect(options[0]).toMatchObject({ timeslotId: "tbl-09", ownBooth: true });
        expect(options.map((o) => o.locationId)).not.toContain("b2");
    });
});

describe("Edit and Create Meeting saves — the server refuses another company's booth", () => {
    /**
     * Creates a Lakeside meeting with d1 in one slot.
     *
     * @param {string} timeslotId - The slot.
     * @param {string} locationId - The location sent with it.
     * @returns The save result.
     */
    const create = (timeslotId: string, locationId: string) =>
        createMeeting({ eventCode: "NALES", sponsorId: "acct-lake", delegateId: "d1", timeslotId, day: 1, locationId });

    test("Create returns an error and saves nothing for a slot at another company's booth", async () => {
        const result = await create("b2-09", "b2");

        expect(result.ok).toBe(false);
        expect(!result.ok && result.error).toContain("Booth 2");
        expect(dbInsert).not.toHaveBeenCalled();
    });

    test("Create refuses another company's booth even when the location sent with the slot is changed", async () => {
        const result = await create("b4-09", "tbl");

        expect(result.ok).toBe(false);
        expect(dbInsert).not.toHaveBeenCalled();
    });

    test("Create saves a slot at the sponsor's own booth, or at a location that is no one's booth", async () => {
        expect(await create("b3-10", "b3")).toEqual({ ok: true });
        expect(await create("tbl-09", "tbl")).toEqual({ ok: true });
        expect(dbInsert).toHaveBeenCalledTimes(2);
    });

    test("Edit returns an error and saves nothing for a slot at another company's booth", async () => {
        rows = [lakesideMeeting("b3-10", "b3")];

        const result = await editMeeting({ id: "m1", timeslotId: "b4-09", day: 1, locationId: "b4" });

        expect(result.ok).toBe(false);
        expect(dbUpdate).not.toHaveBeenCalled();
    });

    test("Edit saves a move within the sponsor's own booth", async () => {
        rows = [lakesideMeeting("b3-10", "b3")];

        expect(await editMeeting({ id: "m1", timeslotId: "b3-11", day: 1, locationId: "b3" })).toEqual({ ok: true });
        expect(dbUpdate).toHaveBeenCalledTimes(1);
    });

    test("refuses a save into another company's booth when no attendees loaded, as when Cvent's attendee lookup fails", async () => {
        loadAttendees.mockResolvedValue([]);

        const result = await create("b2-09", "b2");

        expect(result.ok).toBe(false);
        expect(dbInsert).not.toHaveBeenCalled();
    });

    test("refuses the save when Cvent returned no locations", async () => {
        loadEventScheduleData.mockResolvedValue({
            timeslots: [],
            locations: [],
            timeslotById: new Map(),
            locationById: new Map(),
            timezone: "UTC",
        });

        const result = await create("b2-09", "b2");

        expect(result.ok).toBe(false);
        expect(dbInsert).not.toHaveBeenCalled();
    });

    test("returns an error instead of throwing when loading the attendees fails", async () => {
        loadAttendees.mockRejectedValue(new Error("Salesforce down"));

        const created = await create("b3-10", "b3");
        rows = [lakesideMeeting("b3-10", "b3")];
        const edited = await editMeeting({ id: "m1", timeslotId: "b3-11", day: 1, locationId: "b3" });

        expect(created.ok).toBe(false);
        expect(edited.ok).toBe(false);
        expect(dbInsert).not.toHaveBeenCalled();
        expect(dbUpdate).not.toHaveBeenCalled();
    });

    test("refuses the save when the booths can't be checked", async () => {
        getEventSettings.mockRejectedValue(new Error("db down"));

        const result = await create("b3-10", "b3");

        expect(result.ok).toBe(false);
        expect(dbInsert).not.toHaveBeenCalled();
    });
});

describe("Edit, Remove and Push on a sponsor's page only act on sponsor meetings", () => {
    /**
     * The bound values of every where condition so far.
     *
     * @returns {unknown[][]} One list of values per condition.
     */
    function boundValues(): unknown[][] {
        return whereConds.mock.calls.map(([cond]) => new PgDialect().sqlToQuery(cond).params);
    }

    test("Remove looks up and deletes the meeting only as a sponsor meeting", async () => {
        rows = [];

        await removeMeeting({ id: "d2d-1" });

        expect(boundValues().length).toBe(2);
        for (const params of boundValues()) expect(params).toEqual(["d2d-1", "portal", "sponsor_delegate"]);
    });

    test("Push looks up the meeting only as a sponsor meeting", async () => {
        rows = [];

        await pushMeeting({ id: "d2d-1", eventCode: "EVT" });

        expect(boundValues()[0]).toEqual(["d2d-1", "portal", "sponsor_delegate"]);
    });

    test("Push looks up the company's other meetings for the host split only among sponsor meetings", async () => {
        rows = [{ id: "m1", eventCode: "EVT", attendeeA: "acct-x", attendeeB: "d1", source: "portal", kind: "sponsor_delegate" }];

        await pushMeeting({ id: "m1", eventCode: "EVT" });

        expect(boundValues()).toHaveLength(2);
        expect(boundValues()[1]).toEqual(["EVT", "portal", "sponsor_delegate", "acct-x"]);
    });

    test("Push All on a sponsor's page reads only that company's sponsor meetings", async () => {
        rows = [];

        await pushAllForSponsor({ sponsorId: "acct-x", eventCode: "EVT" });

        expect(boundValues()[0]).toEqual(["EVT", "portal", "sponsor_delegate", "acct-x"]);
    });

    test("Edit finds nothing to change for a meeting that isn't a sponsor meeting", async () => {
        rows = [];

        const result = await editMeeting({ id: "d2d-1", timeslotId: "t1", day: 1, locationId: null });

        expect(result).toEqual({ ok: false, error: "Error: meeting not found" });
        expect(boundValues()[0]).toEqual(["d2d-1", "portal", "sponsor_delegate"]);
        expect(dbUpdate).not.toHaveBeenCalled();
    });
});
