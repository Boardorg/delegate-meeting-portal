import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import type { Attendee } from "@/types";
import { emptyProfile } from "@/lib/attendees/formatProfile";

// ---------------------------------------------------------------------------
// The admin download route with the real row loaders, attendee loader and schedule loader.
// Only the Cvent and Salesforce clients, the DB, the event settings and the admin check are mocked.
// Each test fails one Cvent read on its own, so the 503 is shown to come from that read.
// ---------------------------------------------------------------------------

const getEventAppointments = vi.fn();
const getAppointmentsByEvent = vi.fn();
const getEventAttendees = vi.fn();
const getTimeslotsByEvent = vi.fn();
const getLocationsByEvent = vi.fn();
const getAppointmentEvent = vi.fn();

vi.mock("@/lib/admin/globalState", () => ({
    isAdminViewer: async () => true,
    getActiveEventCode: async () => "NALES26",
}));
vi.mock("@/lib/cvent/client", () => ({
    getEventAppointments: (...a: unknown[]) => getEventAppointments(...a),
    getAppointmentsByEvent: (...a: unknown[]) => getAppointmentsByEvent(...a),
    getEventAttendees: (...a: unknown[]) => getEventAttendees(...a),
    getTimeslotsByEvent: (...a: unknown[]) => getTimeslotsByEvent(...a),
    getLocationsByEvent: (...a: unknown[]) => getLocationsByEvent(...a),
    getAppointmentEvent: (...a: unknown[]) => getAppointmentEvent(...a),
    getAppointmentTypes: async () => [],
}));
vi.mock("@/lib/salesforce/client", () => ({ getMeetingDataByEvent: async () => ({}) }));
vi.mock("@/lib/salesforce/attendeeMapper", () => ({ meetingDataToAttendees: () => SALESFORCE_ATTENDEES }));
vi.mock("@/lib/helpers/getEventCode", () => ({ getEventCode: async () => "NALES26" }));
vi.mock("@/lib/events/settings", () => ({ getEventSettings: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// The event has no requests, meetings or roundtables in the database.
vi.mock("@/lib/db/client", () => ({
    db: {
        select: () => ({
            from: () => ({
                where: () => Object.assign(Promise.resolve([]), { limit: async () => [] }),
            }),
        }),
    },
}));

import { GET } from "./route";

/**
 * Builds an attendee as Salesforce gives it.
 *
 * @param {string} id - The Salesforce id.
 * @param {"sponsor" | "delegate"} role - The role.
 * @returns {Attendee} The attendee.
 */
function attendee(id: string, role: "sponsor" | "delegate"): Attendee {
    return {
        id,
        cventContactId: "",
        salesforceId: id,
        accountId: role === "sponsor" ? "acct-1" : `acct-${id}`,
        name: id,
        email: `${id}@example.com`,
        phone: "",
        role,
        company: role === "sponsor" ? "Acme" : "Globex",
        title: "",
        sponsorTier: "standard",
        opportunityId: role === "sponsor" ? "opp-1" : "",
        boothNo: null,
        purchasedMeetings: null,
        bonusMeetings: null,
        maximumMeetings: null,
        meetingsAtOnce: null,
        profile: emptyProfile(),
        scheduling: { maxSameCompanyMeetings: null, requestedSponsorAccountIds: [] },
    };
}

// One sponsor rep for Acme and one delegate.
const SALESFORCE_ATTENDEES = [attendee("s1", "sponsor"), attendee("d1", "delegate")];

/** The exact message decision 9 gives. */
const MESSAGE = "Couldn't read appointments from Cvent. Try again in a minute.";

/** Every download, with the query it needs. Acme and d1 are known for the event. */
const EVERY_DOWNLOAD: Array<[string, string]> = [
    ["requests", ""],
    ["sponsors", ""],
    ["sponsor-meetings", ""],
    ["sponsor-meetings", "sponsorId=acct-1"],
    ["delegates", ""],
    ["d2d-meetings", ""],
    ["delegate-meetings", "delegateId=d1"],
    ["roundtables", ""],
    ["roundtables-unassigned", ""],
];

/**
 * Calls the route as a browser would.
 *
 * @param {string} kind - The download kind in the path.
 * @param {string} query - The query string, without the "?".
 * @returns {Promise<Response>} The route's response.
 */
async function download(kind: string, query: string): Promise<Response> {
    const url = `http://localhost/admin/export/${kind}${query ? `?${query}` : ""}`;
    return GET(new NextRequest(url), { params: Promise.resolve({ kind }) });
}

/**
 * Downloads every kind and gives each one's status.
 *
 * @returns {Promise<Record<string, number>>} The status by kind and query.
 */
async function statuses(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const [kind, query] of EVERY_DOWNLOAD) {
        out[`${kind}${query ? `?${query}` : ""}`] = (await download(kind, query)).status;
    }
    return out;
}

/**
 * Gives every download the same status, except those named.
 *
 * @param {number} status - The status for every download.
 * @param {Record<string, number>} [except] - Downloads with a different status.
 * @returns {Record<string, number>} The status by kind and query.
 */
function every(status: number, except: Record<string, number> = {}): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [kind, query] of EVERY_DOWNLOAD) out[`${kind}${query ? `?${query}` : ""}`] = status;
    return { ...out, ...except };
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("USE_MOCK", "false");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    getEventAppointments.mockResolvedValue([]);
    getAppointmentsByEvent.mockResolvedValue([]);
    getEventAttendees.mockResolvedValue([
        { email: "s1@example.com", contactId: "c-s1", cancelled: false },
        { email: "d1@example.com", contactId: "c-d1", cancelled: false },
    ]);
    getTimeslotsByEvent.mockResolvedValue([]);
    getLocationsByEvent.mockResolvedValue([]);
    getAppointmentEvent.mockResolvedValue({ timezone: "America/Chicago" });
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

describe("the route with the real loaders", () => {
    test("every download succeeds when every Cvent read does", async () => {
        expect(await statuses()).toEqual(every(200));
    });

    test("AC16: a refused download has the message and no file", async () => {
        getEventAttendees.mockRejectedValue(new Error("Cvent down"));

        const res = await download("sponsors", "");

        expect(res.status).toBe(503);
        expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
        expect(res.headers.get("Content-Disposition")).toBeNull();
        expect(await res.text()).toBe(MESSAGE);
    });

    test("AC16: when only getEventAppointments fails, every kind but requests returns 503", async () => {
        getEventAppointments.mockRejectedValue(new Error("Cvent down"));

        expect(await statuses()).toEqual(every(503, { requests: 200 }));
    });

    test("AC16: when only getAppointmentsByEvent fails, the sponsor meeting downloads return 503 instead of a 500", async () => {
        getAppointmentsByEvent.mockRejectedValue(new Error("Cvent down"));

        // Only the sponsor meeting loaders read this list.
        expect(await statuses()).toEqual(
            every(200, { "sponsor-meetings": 503, "sponsor-meetings?sponsorId=acct-1": 503 }),
        );
    });

    test("AC16: when only the attendee lookup fails, every kind returns 503, and a known sponsor or delegate isn't a 404", async () => {
        getEventAttendees.mockRejectedValue(new Error("Cvent down"));

        expect(await statuses()).toEqual(every(503));
    });

    for (const [name, fail] of [
        ["timeslots", () => getTimeslotsByEvent.mockRejectedValue(new Error("Cvent down"))],
        ["locations", () => getLocationsByEvent.mockRejectedValue(new Error("Cvent down"))],
        ["appointment event", () => getAppointmentEvent.mockRejectedValue(new Error("Cvent down"))],
        ["event timezone", () => getAppointmentEvent.mockResolvedValue({})],
    ] as const) {
        test(`AC16: when only the ${name} read fails, every kind but sponsors returns 503`, async () => {
            fail();

            // The sponsors list doesn't use the event schedule.
            expect(await statuses()).toEqual(every(503, { sponsors: 200 }));
        });
    }

    test("AC13: the requests download never falls back to UTC silently", async () => {
        getAppointmentEvent.mockResolvedValue({});

        const res = await download("requests", "");

        expect(res.status).toBe(503);
        expect(await res.text()).toBe(MESSAGE);
    });
});
