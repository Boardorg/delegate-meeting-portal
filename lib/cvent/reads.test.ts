import { describe, test, expect } from "vitest";
import { allCventRead, contextReads, scheduleWasRead } from "./reads";

describe("allCventRead", () => {
    test("AC16: is true when every read succeeded", () => {
        expect(allCventRead({ appointmentsRead: true, attendeesRead: true, scheduleRead: true })).toBe(true);
    });

    test("AC16: is false when any one read failed", () => {
        expect(allCventRead({ appointmentsRead: false, attendeesRead: true, scheduleRead: true })).toBe(false);
        expect(allCventRead({ appointmentsRead: true, attendeesRead: false, scheduleRead: true })).toBe(false);
        expect(allCventRead({ appointmentsRead: true, attendeesRead: true, scheduleRead: false })).toBe(false);
    });

    test("ignores a read the rows don't depend on", () => {
        expect(allCventRead({ attendeesRead: true, scheduleRead: true })).toBe(true);
        expect(allCventRead({ appointmentsRead: true, attendeesRead: false })).toBe(false);
    });
});

describe("scheduleWasRead", () => {
    test("AC16: is false only when the schedule is flagged unread", () => {
        expect(scheduleWasRead({})).toBe(true);
        expect(scheduleWasRead({ unread: false })).toBe(true);
        expect(scheduleWasRead({ unread: true })).toBe(false);
    });
});

describe("contextReads", () => {
    test("AC16: reads each flag off the matching data", () => {
        expect(contextReads({ appointments: [], attendeesRead: true, scheduleData: {} })).toEqual({
            appointmentsRead: true,
            attendeesRead: true,
            scheduleRead: true,
        });
        expect(contextReads({ appointments: null, attendeesRead: false, scheduleData: { unread: true } })).toEqual({
            appointmentsRead: false,
            attendeesRead: false,
            scheduleRead: false,
        });
    });
});
