import { describe, test, expect, vi, beforeEach } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import type { Attendee, Timeslot } from "@/types";
import type { NewRoundtable, NewRoundtableSeat, RoundtableRow } from "@/lib/db/schema";
import type { MatchingContext } from "@/lib/matching/data";
import { emptyProfile } from "@/lib/attendees/formatProfile";
import { DEFAULT_MATCHING_SETTINGS } from "@/lib/matching/settings";
import { DEFAULT_ROUNDTABLE_DESCRIPTION } from "@/lib/matching/roundtables";

// ---------------------------------------------------------------------------
// runRoundtablesForEvent and pushAllRoundtablesForEvent. The matching data, the DB and the push are mocked.
// ---------------------------------------------------------------------------

const loadMatchingContext = vi.fn();
const deleteWhere = vi.fn<(cond: SQL) => Promise<void>>(async () => undefined);
// The rows a delete's returning() reports.
const deletedRows = vi.fn(() => [{ id: "rt-old" }]);
const inserted: unknown[] = [];
// What each db.select() returns, in call order.
const selectResults: unknown[][] = [];
const pushRoundtableRows = vi.fn();

vi.mock("@/lib/matching/data", () => ({
    loadMatchingContext: (...a: unknown[]) => loadMatchingContext(...a),
}));
vi.mock("@/lib/db/client", () => ({
    db: {
        delete: () => ({
            where: (cond: SQL) => {
                void deleteWhere(cond);
                return { returning: async () => deletedRows() };
            },
        }),
        insert: () => ({ values: async (rows: unknown) => void inserted.push(rows) }),
        select: () => ({ from: () => ({ where: async () => selectResults.shift() ?? [] }) }),
    },
}));
vi.mock("@/lib/cvent/roundtablePush", () => ({
    pushRoundtableRows: (...a: unknown[]) => pushRoundtableRows(...a),
    roundtableLabel: () => "",
    unpushRoundtableRows: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { clearUnsyncedRoundtablesForEvent, listRoundtables, pushAllRoundtablesForEvent, runRoundtablesForEvent } from "./actions";
import { storedSlotMap } from "@/lib/cvent/storedSlots";

/**
 * Checks that exactly one delete ran, and that it only matches the event's tables with no Cvent appointment.
 * Checking cventAppointmentId in the delete itself means a table pushed since the data was read survives.
 */
function expectOnlyUnpushedDeleted(): void {
    expect(deleteWhere).toHaveBeenCalledTimes(1);
    const query = new PgDialect().sqlToQuery(deleteWhere.mock.calls[0][0]);
    expect(query.sql).toContain('"roundtables"."event_code" = $1');
    expect(query.sql).toContain('"roundtables"."cvent_appointment_id" is null');
    expect(query.params).toEqual(["EVT"]);
}

describe("clearUnsyncedRoundtablesForEvent", () => {
    test("finding 7b: deletes only unpushed tables in one statement, so a pushed table survives, and counts what went", async () => {
        deletedRows.mockReturnValueOnce([{ id: "rt-1" }, { id: "rt-2" }]);

        const report = await clearUnsyncedRoundtablesForEvent("EVT");

        expectOnlyUnpushedDeleted();
        expect(report).toMatchObject({ kind: "clear_unsynced", deleted: 2 });
    });
});

/**
 * Builds a delegate with no meetings.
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
        name: id,
        email: "",
        phone: "",
        role: "delegate",
        company: `Co ${id}`,
        title: "",
        sponsorTier: null,
        profile: { ...emptyProfile(), meetingInterests: ["Leadership Development"] },
        scheduling: { maxSameCompanyMeetings: 2, requestedSponsorAccountIds: [] },
    };
}

/**
 * Builds a delegate_group table slot.
 *
 * @param {string} id - The timeslot id.
 * @returns {Timeslot} The slot.
 */
function slot(id: string): Timeslot {
    const start = "2027-01-20T15:00:00.000Z";
    return { id, day: 1, startTime: start, endTime: start, capacity: 1, locationId: `loc-${id}`, appointmentTypeId: "g", appointmentTypeName: "Group", kind: "delegate_group" };
}

/**
 * Builds a roundtable row.
 *
 * @param {string} id - The roundtable id.
 * @param {string} timeslotId - Its slot.
 * @param {string | null} cventAppointmentId - Its Cvent appointment, when pushed.
 * @returns {RoundtableRow} The row.
 */
function table(id: string, timeslotId: string, cventAppointmentId: string | null): RoundtableRow {
    return { id, eventCode: "EVT", timeslotId, locationId: null, themeTitle: "Old", description: null, cventAppointmentId, lastModifiedAt: null, lastPushedAt: null, createdAt: new Date(0) };
}

beforeEach(() => {
    vi.clearAllMocks();
    inserted.length = 0;
    selectResults.length = 0;
});

describe("listRoundtables", () => {
    test("fix 5: a pushed table whose booked slot Cvent no longer lists still shows its time and stays in the setup list", async () => {
        // Table A's slot is full, so Cvent's list only has table B's slot.
        const slotB = slot("b");
        const pushedA = { ...table("rt-a", "a", "appt-a"), locationId: "loc-a", lastPushedAt: new Date(0) };
        const scheduleData: MatchingContext["scheduleData"] = {
            timeslots: [slotB],
            locations: [],
            timeslotById: new Map([[slotB.id, slotB]]),
            locationById: new Map(),
            timezone: "UTC",
            appointmentTypes: [{ id: "g", name: "Group" }],
            appointmentTypeKinds: { g: "delegate_group" },
        };
        const appointments = [
            {
                id: "appt-a",
                startTime: "2027-01-20T15:00:00.000Z",
                endTime: "2027-01-20T15:40:00.000Z",
                participantContactIds: [],
                hostContactIds: [],
                locationName: null,
                locationId: null,
                typeName: "Group",
                typeId: null,
            },
        ];
        loadMatchingContext.mockResolvedValue({
            attendees: [],
            attendeesRead: true,
            scheduleData,
            settings: DEFAULT_MATCHING_SETTINGS,
            rows: [],
            roundtableRows: [pushedA],
            seatRows: [],
            appointments,
            slotById: storedSlotMap(scheduleData, [pushedA], appointments),
            cventOnly: [],
            counts: new Map(),
        } satisfies MatchingContext);

        const overview = await listRoundtables("EVT");

        expect(overview.rows[0]).toMatchObject({ id: "rt-a", startTime: "2027-01-20T15:00:00.000Z", day: 1 });
        expect(overview.cventTables.map((t) => [t.timeslotId, t.hasRoundtable])).toEqual(
            expect.arrayContaining([["a", true], ["b", false]]),
        );
        expect(overview.cventTables).toHaveLength(2);
    });

    test("AC9: each unassigned delegate carries their email", async () => {
        const attendees = [
            { ...delegate("d2"), email: "two@example.com" },
            { ...delegate("d1"), email: "one@example.com" },
        ];
        const scheduleData: MatchingContext["scheduleData"] = {
            timeslots: [],
            locations: [],
            timeslotById: new Map(),
            locationById: new Map(),
            timezone: "UTC",
            appointmentTypes: [],
            appointmentTypeKinds: null,
        };
        loadMatchingContext.mockResolvedValue({
            attendees,
            attendeesRead: true,
            scheduleData,
            settings: DEFAULT_MATCHING_SETTINGS,
            rows: [],
            roundtableRows: [],
            seatRows: [],
            appointments: [],
            slotById: new Map(),
            cventOnly: [],
            counts: new Map(),
        } satisfies MatchingContext);

        const overview = await listRoundtables("EVT");

        expect(overview.unassigned).toEqual([
            { delegateId: "d1", name: "d1", company: "Co d1", email: "one@example.com" },
            { delegateId: "d2", name: "d2", company: "Co d2", email: "two@example.com" },
        ]);
        expect(overview.reads).toEqual({ appointmentsRead: true, attendeesRead: true, scheduleRead: true });
    });

    test("AC16: says when Cvent's appointment list couldn't be read, for the downloads", async () => {
        const scheduleData: MatchingContext["scheduleData"] = {
            timeslots: [],
            locations: [],
            timeslotById: new Map(),
            locationById: new Map(),
            timezone: "UTC",
            appointmentTypes: [],
            appointmentTypeKinds: null,
        };
        loadMatchingContext.mockResolvedValue({
            attendees: [delegate("d1")],
            attendeesRead: true,
            scheduleData,
            settings: DEFAULT_MATCHING_SETTINGS,
            rows: [],
            roundtableRows: [],
            seatRows: [],
            appointments: null,
            slotById: new Map(),
            cventOnly: [],
            counts: new Map(),
        } satisfies MatchingContext);

        const overview = await listRoundtables("EVT");

        expect(overview.reads.appointmentsRead).toBe(false);
        // The page still gets its lists.
        expect(overview.unassigned.map((u) => u.delegateId)).toEqual(["d1"]);
    });

    test("AC16: says when the attendee lookup or the event schedule couldn't be read, with the schedule's own timezone", async () => {
        const scheduleData: MatchingContext["scheduleData"] = {
            timeslots: [],
            locations: [],
            timeslotById: new Map(),
            locationById: new Map(),
            timezone: "UTC",
            appointmentTypes: [],
            appointmentTypeKinds: null,
            unread: true,
        };
        loadMatchingContext.mockResolvedValue({
            attendees: [],
            attendeesRead: false,
            scheduleData,
            settings: DEFAULT_MATCHING_SETTINGS,
            rows: [],
            roundtableRows: [],
            seatRows: [],
            appointments: [],
            slotById: new Map(),
            cventOnly: [],
            counts: new Map(),
        } satisfies MatchingContext);

        const overview = await listRoundtables("EVT");

        expect(overview.reads).toEqual({ appointmentsRead: true, attendeesRead: false, scheduleRead: false });
        expect(overview.timezone).toBe("UTC");
    });
});

describe("pushAllRoundtablesForEvent", () => {
    test("criteria 20 and 21: pushes new and modified tables with their seats, skips synced ones, and reports a missing theme as a failure", async () => {
        const pushedAt = new Date("2027-01-01T00:00:00Z");
        const later = new Date("2027-01-02T00:00:00Z");
        const fresh = table("rt-new", "a", null);
        const modified = { ...table("rt-mod", "b", "appt-1"), lastPushedAt: pushedAt, lastModifiedAt: later };
        const synced = { ...table("rt-ok", "c", "appt-2"), lastPushedAt: later, lastModifiedAt: pushedAt };
        const seats = [{ id: 1, eventCode: "EVT", roundtableId: "rt-new", delegateId: "d1", role: "seated", position: 1, reason: null, score: null, createdAt: new Date(0) }];
        selectResults.push([fresh, modified, synced], seats);
        pushRoundtableRows.mockResolvedValue({
            total: 2,
            pushed: 1,
            failed: 1,
            results: [
                { meetingId: "rt-new", label: "a", ok: false, kind: "create", reason: "missing_theme", error: "a has no theme title." },
                { meetingId: "rt-mod", label: "b", ok: true, kind: "update", cventAppointmentId: "appt-1" },
            ],
        });

        const report = await pushAllRoundtablesForEvent("EVT");

        expect(pushRoundtableRows).toHaveBeenCalledWith("EVT", [fresh, modified], seats, [fresh, modified, synced]);
        expect(report).toMatchObject({ totalPortalMeetings: 3, alreadySynced: 1, attempted: 2, updated: 1, failed: 1 });
        expect(report.failures[0]).toMatchObject({ meetingId: "rt-new", reason: "missing_theme" });
    });
});

describe("runRoundtablesForEvent", () => {
    test("criterion 21a: replaces unpushed roundtables with new ones that start with the default description, and leaves pushed ones alone", async () => {
        const slots = [slot("a"), slot("b")];
        const attendees = ["d1", "d2", "d3", "d4", "d5"].map(delegate);
        const ctx: MatchingContext = {
            attendees,
            attendeesRead: true,
            scheduleData: {
                timeslots: slots,
                locations: [],
                timeslotById: new Map(slots.map((s) => [s.id, s])),
                locationById: new Map(),
                timezone: "UTC",
                appointmentTypes: [],
                appointmentTypeKinds: null,
            },
            settings: DEFAULT_MATCHING_SETTINGS,
            rows: [],
            roundtableRows: [table("rt-pushed", "a", "appt-1"), table("rt-old", "b", null)],
            seatRows: [
                { id: 1, eventCode: "EVT", roundtableId: "rt-pushed", delegateId: "d1", role: "seated", position: 1, reason: null, score: null, createdAt: new Date(0) },
            ],
            appointments: [],
            slotById: new Map(slots.map((s) => [s.id, s])),
            cventOnly: [],
            counts: new Map(),
        };
        loadMatchingContext.mockResolvedValue(ctx);

        const result = await runRoundtablesForEvent("EVT");

        expect(result.ok).toBe(true);
        // Finding 7b: one delete of the event's unpushed tables, which the cascade takes their seats with.
        expectOnlyUnpushedDeleted();

        // Only slot b gets a new table, and d1 at the pushed table isn't seated again.
        const [tables, seats] = inserted as [NewRoundtable[], NewRoundtableSeat[]];
        expect(tables.map((t) => t.timeslotId)).toEqual(["b"]);
        expect(tables[0].themeTitle).toBeNull();
        // Criterion 21a: a new roundtable's description is the default host note.
        expect(tables[0].description).toBe(DEFAULT_ROUNDTABLE_DESCRIPTION);
        expect(seats.map((s) => s.delegateId)).not.toContain("d1");
        expect(seats.filter((s) => s.role === "seated")).toHaveLength(4);
    });
});
