import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import type { Attendee } from "@/types";
import { emptyProfile } from "@/lib/attendees/formatProfile";

// ---------------------------------------------------------------------------
// The attendee loader's Cvent attendee lookup. Salesforce, Cvent and the event code are mocked.
// ---------------------------------------------------------------------------

const getMeetingDataByEvent = vi.fn();
const meetingDataToAttendees = vi.fn();
const getEventAttendees = vi.fn();

vi.mock("@/lib/salesforce/client", () => ({
    getMeetingDataByEvent: (...a: unknown[]) => getMeetingDataByEvent(...a),
}));
vi.mock("@/lib/salesforce/attendeeMapper", () => ({
    meetingDataToAttendees: (...a: unknown[]) => meetingDataToAttendees(...a),
}));
vi.mock("@/lib/cvent/client", () => ({
    getEventAttendees: (...a: unknown[]) => getEventAttendees(...a),
}));
vi.mock("@/lib/helpers/getEventCode", () => ({ getEventCode: async () => "NALES26" }));
vi.mock("@/lib/scheduling/loader", () => ({ loadMockData: vi.fn() }));

import { loadAttendees, loadAttendeesWithStatus } from "./loader";

/**
 * Builds a delegate from Salesforce.
 *
 * @param {string} id - The Salesforce id.
 * @returns {Attendee} The delegate.
 */
function delegate(id: string): Attendee {
    return {
        id,
        cventContactId: "",
        salesforceId: id,
        accountId: `acct-${id}`,
        name: id,
        email: `${id}@example.com`,
        phone: "",
        role: "delegate",
        company: "Globex",
        title: "",
        sponsorTier: "standard",
        opportunityId: "",
        boothNo: null,
        purchasedMeetings: null,
        bonusMeetings: null,
        maximumMeetings: null,
        meetingsAtOnce: null,
        profile: emptyProfile(),
        scheduling: { maxSameCompanyMeetings: null, requestedSponsorAccountIds: [] },
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("USE_MOCK", "false");
    getMeetingDataByEvent.mockResolvedValue({});
    meetingDataToAttendees.mockReturnValue([delegate("d1")]);
});

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("loadAttendeesWithStatus", () => {
    test("AC16: says the attendee lookup was read when Cvent answers", async () => {
        getEventAttendees.mockResolvedValue([{ email: "d1@example.com", contactId: "c1", cancelled: false }]);

        const load = await loadAttendeesWithStatus(false, "NALES26");

        expect(load.attendeesRead).toBe(true);
        expect(load.attendees.map((a) => a.cventContactId)).toEqual(["c1"]);
    });

    test("AC16: says the attendee lookup wasn't read when Cvent fails, with the same empty list the pages get", async () => {
        getEventAttendees.mockRejectedValue(new Error("Cvent down"));

        const load = await loadAttendeesWithStatus(false, "NALES26");

        expect(load).toEqual({ attendees: [], attendeesRead: false });
    });
});

describe("loadAttendees", () => {
    test("still returns no attendees when Cvent's attendee lookup fails", async () => {
        getEventAttendees.mockRejectedValue(new Error("Cvent down"));

        expect(await loadAttendees(false, "NALES26")).toEqual([]);
    });

    test("still returns the attendee list itself when Cvent answers", async () => {
        getEventAttendees.mockResolvedValue([{ email: "d1@example.com", contactId: "c1", cancelled: false }]);

        const attendees = await loadAttendees(false, "NALES26");

        expect(attendees.map((a) => a.salesforceId)).toEqual(["d1"]);
    });
});
