import { describe, test, expect, vi, beforeEach } from "vitest";

// ---------------------------------------------------------------------------
// loadEventScheduleData's flag for a schedule it couldn't read. Cvent and the event settings are mocked.
// ---------------------------------------------------------------------------

const getTimeslotsByEvent = vi.fn();
const getLocationsByEvent = vi.fn();
const getAppointmentEvent = vi.fn();

vi.mock("@/lib/cvent/client", () => ({
    getTimeslotsByEvent: (...a: unknown[]) => getTimeslotsByEvent(...a),
    getLocationsByEvent: (...a: unknown[]) => getLocationsByEvent(...a),
    getAppointmentEvent: (...a: unknown[]) => getAppointmentEvent(...a),
    getAppointmentTypes: async () => [],
}));
vi.mock("@/lib/events/settings", () => ({ getEventSettings: async () => null }));

import { loadEventScheduleData } from "./mapper";

beforeEach(() => {
    vi.clearAllMocks();
    getTimeslotsByEvent.mockResolvedValue([]);
    getLocationsByEvent.mockResolvedValue([{ id: "loc-1", name: "Booth 1", capacity: 1 }]);
    getAppointmentEvent.mockResolvedValue({ timezone: "America/Chicago" });
});

describe("loadEventScheduleData's unread flag", () => {
    test("AC16: is left out when the timeslots, locations and timezone are read", async () => {
        const data = await loadEventScheduleData("NALES26");

        expect(data.unread).toBeUndefined();
        expect(data.timezone).toBe("America/Chicago");
        expect(data.locations).toHaveLength(1);
    });

    for (const [name, fail] of [
        ["timeslots", () => getTimeslotsByEvent.mockRejectedValue(new Error("Cvent down"))],
        ["locations", () => getLocationsByEvent.mockRejectedValue(new Error("Cvent down"))],
        ["appointment event", () => getAppointmentEvent.mockRejectedValue(new Error("Cvent down"))],
    ] as const) {
        test(`AC16: is set when the ${name} read fails, with the same fallback the pages get`, async () => {
            fail();

            const data = await loadEventScheduleData("NALES26");

            expect(data.unread).toBe(true);
            expect(data.timezone).toBe("UTC");
            expect(data.timeslots).toEqual([]);
            expect(data.locations).toEqual([]);
        });
    }

    test("AC13: is set when the event has no timezone, so UTC is never used silently", async () => {
        getAppointmentEvent.mockResolvedValue({});

        const data = await loadEventScheduleData("NALES26");

        expect(data.unread).toBe(true);
        expect(data.timezone).toBe("UTC");
        // The rest of the schedule still loads for the pages.
        expect(data.locations).toHaveLength(1);
    });
});
