import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import type { CventReads } from "@/lib/cvent/reads";

// ---------------------------------------------------------------------------
// The admin download route. The role check, the active event and every row function are mocked.
// route.reads.test.ts runs the real row functions instead, with Cvent mocked.
// ---------------------------------------------------------------------------

const isAdminViewer = vi.fn();
const getActiveEventCode = vi.fn();
const listRequestRows = vi.fn();
const listSponsorRows = vi.fn();
const loadMeetingDetail = vi.fn();
const listAllSponsorMeetingRows = vi.fn();
const listDelegateRows = vi.fn();
const listAllD2DMeetingRows = vi.fn();
const loadDelegateMeetingDetail = vi.fn();
const listRoundtables = vi.fn();
const loadEventScheduleData = vi.fn();

vi.mock("@/lib/admin/globalState", () => ({
    isAdminViewer: () => isAdminViewer(),
    getActiveEventCode: () => getActiveEventCode(),
}));
vi.mock("@/app/admin/requests/actions", () => ({ listRequestRows: (e: string) => listRequestRows(e) }));
vi.mock("@/app/admin/meetings/actions", () => ({ listSponsorRows: (e: string) => listSponsorRows(e) }));
vi.mock("@/app/admin/meetings/[sponsorId]/actions", () => ({
    loadMeetingDetail: (p: unknown) => loadMeetingDetail(p),
    listAllSponsorMeetingRows: (e: string) => listAllSponsorMeetingRows(e),
}));
vi.mock("@/app/admin/delegate-meetings/actions", () => ({
    listDelegateRows: (e: string) => listDelegateRows(e),
    listAllD2DMeetingRows: (e: string) => listAllD2DMeetingRows(e),
}));
vi.mock("@/app/admin/delegate-meetings/[delegateId]/actions", () => ({
    loadDelegateMeetingDetail: (p: unknown) => loadDelegateMeetingDetail(p),
}));
vi.mock("@/app/admin/roundtables/actions", () => ({ listRoundtables: (e: string) => listRoundtables(e) }));
vi.mock("@/lib/cvent/mapper", () => ({ loadEventScheduleData: (e: string) => loadEventScheduleData(e) }));

import { GET } from "./route";

/**
 * Calls the route as a browser would.
 *
 * @param {string} kind - The download kind in the path.
 * @param {string} [query] - The query string, without the "?".
 * @returns {Promise<Response>} The route's response.
 */
async function download(kind: string, query = ""): Promise<Response> {
    const url = `http://localhost/admin/export/${kind}${query ? `?${query}` : ""}`;
    return GET(new NextRequest(url), { params: Promise.resolve({ kind }) });
}

/**
 * Reads a CSV response's lines, without the byte-order mark and the final line ending.
 *
 * @param {Response} res - The response.
 * @returns {Promise<string[]>} The lines.
 */
async function lines(res: Response): Promise<string[]> {
    const text = await res.text();
    return text.replace(/^﻿/, "").replace(/\r\n$/, "").split("\r\n");
}

/** Every Cvent read succeeded. */
const ALL_READ: CventReads = { appointmentsRead: true, attendeesRead: true, scheduleRead: true };

/** The exact message decision 9 gives. */
const MESSAGE = "Couldn't read appointments from Cvent. Try again in a minute.";

/** A meeting row for a sponsor or delegate page. */
const MEETING = {
    id: "m1",
    delegateSalesforceId: "d1",
    delegateName: "Dee",
    delegateCompany: "Globex",
    delegateCancelled: false,
    matchKind: "mutual",
    mutual: true,
    rank: 5,
    timeslotId: "t1",
    locationId: null,
    startTime: null,
    endTime: null,
    location: null,
    syncStatus: "not_pushed",
    source: "portal",
    cventAppointmentId: null,
};

/** A request row. */
const REQUEST = {
    id: 1,
    requesterId: "acct-1",
    targetId: "d1",
    requesterName: "Acme",
    requesterCompany: "Acme",
    targetName: "Dee",
    targetCompany: "Globex",
    requesterCancelled: false,
    targetCancelled: false,
    rank: 5,
    createdAt: new Date(0),
    updatedAt: new Date(0),
};

/**
 * Makes every mocked loader return one row, with the given reads.
 * Each loader only reports the reads it depends on, as the real ones do.
 *
 * @param {CventReads} reads - Which reads succeeded.
 */
function loadersWith(reads: CventReads): void {
    const { appointmentsRead, attendeesRead, scheduleRead } = reads;
    listRequestRows.mockResolvedValue({ rows: [REQUEST], reads: { attendeesRead } });
    loadEventScheduleData.mockResolvedValue({ timezone: "UTC", ...(scheduleRead ? {} : { unread: true }) });
    listSponsorRows.mockResolvedValue({ rows: [], reads: { appointmentsRead, attendeesRead } });
    listAllSponsorMeetingRows.mockResolvedValue({ rows: [{ ...MEETING, sponsorCompany: "Acme" }], timezone: "UTC", reads });
    loadMeetingDetail.mockResolvedValue({
        detail: { sponsor: { name: "Acme" }, meetings: [MEETING], timezone: "UTC" },
        reads,
    });
    listDelegateRows.mockResolvedValue({ rows: [], reads });
    listAllD2DMeetingRows.mockResolvedValue({ rows: [], timezone: "UTC", reads });
    loadDelegateMeetingDetail.mockResolvedValue({
        detail: { delegate: { name: "Dee" }, meetings: [], timezone: "UTC" },
        reads,
    });
    listRoundtables.mockResolvedValue({
        rows: [],
        unassigned: [{ delegateId: "d1", name: "Dee", company: "Globex", email: "dee@example.com" }],
        timezone: "UTC",
        reads,
    });
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T12:00:00Z"));
    isAdminViewer.mockResolvedValue(true);
    getActiveEventCode.mockResolvedValue("NALES26");
    loadersWith(ALL_READ);
});

afterEach(() => {
    vi.useRealTimers();
});

describe("refusals", () => {
    test("AC10: a non-admin gets 403, before anything is loaded", async () => {
        isAdminViewer.mockResolvedValue(false);

        const res = await download("requests");

        expect(res.status).toBe(403);
        expect(res.headers.get("Content-Type")).toContain("text/plain");
        expect(listRequestRows).not.toHaveBeenCalled();
    });

    test("AC10: a non-admin gets 403 even for an unknown kind", async () => {
        isAdminViewer.mockResolvedValue(false);
        expect((await download("users")).status).toBe(403);
    });

    test("AC10: an unknown kind gets 404", async () => {
        const res = await download("users");
        expect(res.status).toBe(404);
        expect(res.headers.get("Content-Type")).toContain("text/plain");
    });

    test("AC10: no active event gets 404", async () => {
        getActiveEventCode.mockResolvedValue(null);

        const res = await download("requests");

        expect(res.status).toBe(404);
        expect(listRequestRows).not.toHaveBeenCalled();
    });

    test("AC10: delegate-meetings with no delegateId gets 404", async () => {
        const res = await download("delegate-meetings");
        expect(res.status).toBe(404);
        expect(loadDelegateMeetingDetail).not.toHaveBeenCalled();
    });

    test("AC10: an unknown sponsor gets 404", async () => {
        loadMeetingDetail.mockResolvedValue({ detail: null, reads: ALL_READ });

        const res = await download("sponsor-meetings", "sponsorId=acct-nope");

        expect(res.status).toBe(404);
        expect(loadMeetingDetail).toHaveBeenCalledWith({ sponsorId: "acct-nope", eventCode: "NALES26" });
    });

    test("AC10: an unknown delegate gets 404", async () => {
        loadDelegateMeetingDetail.mockResolvedValue({ detail: null, reads: ALL_READ });

        const res = await download("delegate-meetings", "delegateId=d-nope");

        expect(res.status).toBe(404);
        expect(loadDelegateMeetingDetail).toHaveBeenCalledWith({ delegateId: "d-nope", eventCode: "NALES26" });
    });
});

describe("downloads", () => {
    test("AC11: returns the CSV with the content type, no-store and attachment headers", async () => {
        const res = await download("requests");

        expect(res.status).toBe(200);
        expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
        expect(res.headers.get("Cache-Control")).toBe("no-store");
        expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="NALES26-requests-2026-12-04.csv"');
        expect(listRequestRows).toHaveBeenCalledWith("NALES26");
        const csv = await lines(res);
        expect(csv[0]).toBe("Requester,Requester Not In Cvent,Target,Target Company,Target Not In Cvent,Interest Level,Created,Updated");
        expect(csv).toHaveLength(2);
    });

    test("AC13: the requests download writes Created and Updated in the event's timezone", async () => {
        loadEventScheduleData.mockResolvedValue({ timezone: "America/Chicago" });
        listRequestRows.mockResolvedValue({
            rows: [
                {
                    ...REQUEST,
                    createdAt: new Date("2026-01-01T12:00:00Z"),
                    updatedAt: new Date("2026-01-02T12:00:00Z"),
                },
            ],
            reads: { attendeesRead: true },
        });

        const csv = await lines(await download("requests"));

        // 12:00 UTC is 6:00 AM in Chicago. The cells hold a comma, so they are quoted.
        expect(loadEventScheduleData).toHaveBeenCalledWith("NALES26");
        expect(csv[1]).toMatch(/,"1\/1\/2026, 6:00\sAM","1\/2\/2026, 6:00\sAM"$/);
    });

    test("AC11: one company's download names the company in the file and fills Sponsor Company", async () => {
        loadMeetingDetail.mockResolvedValue({
            detail: { sponsor: { name: "Acme, Inc." }, meetings: [MEETING], timezone: "UTC" },
            reads: ALL_READ,
        });

        const res = await download("sponsor-meetings", "sponsorId=acct-1");

        expect(res.headers.get("Content-Disposition")).toBe(
            'attachment; filename="NALES26-sponsor-meetings-acme-inc-2026-12-04.csv"',
        );
        const csv = await lines(res);
        expect(csv[1]).toBe('"Acme, Inc.",Dee,,Mutual,Globex,5,,,,Not pushed,Portal');
    });

    test("AC11: All scheduled uses every sponsor's rows, with no name in the file", async () => {
        const res = await download("sponsor-meetings");

        expect(loadMeetingDetail).not.toHaveBeenCalled();
        expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="NALES26-sponsor-meetings-2026-12-04.csv"');
        expect(await lines(res)).toHaveLength(2);
    });

    test("AC11: one delegate's download names the delegate in the file", async () => {
        loadDelegateMeetingDetail.mockResolvedValue({
            detail: { delegate: { name: "Zoë O'Brien" }, meetings: [], timezone: "UTC" },
            reads: ALL_READ,
        });

        const res = await download("delegate-meetings", "delegateId=d1");

        expect(res.headers.get("Content-Disposition")).toBe(
            'attachment; filename="NALES26-delegate-meetings-zoe-o-brien-2026-12-04.csv"',
        );
        expect((await lines(res))[0]).toBe("Type,With,Company,Not In Cvent,Host,What They Share,Score,Weak Match,Day,Time Slot,Location,Cvent Sync,Source");
    });

    test("each other kind reads its rows for the active event", async () => {
        for (const kind of ["sponsors", "delegates", "d2d-meetings", "roundtables"]) {
            const res = await download(kind);
            expect(res.status).toBe(200);
            expect(res.headers.get("Content-Disposition")).toBe(`attachment; filename="NALES26-${kind}-2026-12-04.csv"`);
        }
        const unassigned = await lines(await download("roundtables-unassigned"));

        expect(unassigned).toEqual(["Name,Company,Email", "Dee,Globex,dee@example.com"]);
        expect(listSponsorRows).toHaveBeenCalledWith("NALES26");
        expect(listDelegateRows).toHaveBeenCalledWith("NALES26");
        expect(listAllD2DMeetingRows).toHaveBeenCalledWith("NALES26");
        expect(listRoundtables).toHaveBeenCalledWith("NALES26");
    });

    test("AC13: the roundtables download uses the timezone from the same schedule data as its rows", async () => {
        listRoundtables.mockResolvedValue({
            rows: [
                {
                    id: "rt1",
                    location: "Table 1",
                    day: 1,
                    startTime: "2026-01-20T15:00:00.000Z",
                    themeTitle: "Leadership",
                    seated: 1,
                    seats: 8,
                    alternates: 0,
                    summary: "",
                    short: false,
                    weak: false,
                    syncStatus: "not_pushed",
                },
            ],
            unassigned: [],
            timezone: "America/Chicago",
            reads: ALL_READ,
        });

        const csv = await lines(await download("roundtables"));

        // 15:00 UTC is 9:00 AM in Chicago.
        expect(csv[1]).toMatch(/9:00\sAM/);
        expect(loadEventScheduleData).not.toHaveBeenCalled();
    });
});

/** Every download, with the query it needs. */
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
 * Checks that a response is decision 9's 503, with the message and no file.
 *
 * @param {Response} res - The response.
 */
async function expectRefused(res: Response): Promise<void> {
    expect(res.status).toBe(503);
    expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBeNull();
    expect(await res.text()).toBe(MESSAGE);
}

// Each read, and the downloads that don't depend on it.
// Requests don't use the appointment list. The sponsors list doesn't use the event schedule.
const READS: Array<[keyof CventReads, string[]]> = [
    ["appointmentsRead", ["requests"]],
    ["attendeesRead", []],
    ["scheduleRead", ["sponsors"]],
];

for (const [read, independent] of READS) {
    describe(`when only ${read} fails`, () => {
        beforeEach(() => {
            loadersWith({ ...ALL_READ, [read]: false });
        });

        for (const [kind, query] of EVERY_DOWNLOAD) {
            const label = `${kind}${query ? `?${query}` : ""}`;
            if (independent.includes(kind)) {
                test(`AC16: ${label} still downloads, since it doesn't depend on that read`, async () => {
                    const res = await download(kind, query);

                    expect(res.status).toBe(200);
                    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
                });
            } else {
                test(`AC16: ${label} returns 503 with the message and no file`, async () => {
                    await expectRefused(await download(kind, query));
                });
            }
        }
    });
}

describe("the order of the checks", () => {
    test("AC16: an unknown sponsor or delegate is 503, not 404, when the attendee lookup failed", async () => {
        const reads = { ...ALL_READ, attendeesRead: false };
        loadMeetingDetail.mockResolvedValue({ detail: null, reads });
        loadDelegateMeetingDetail.mockResolvedValue({ detail: null, reads });

        await expectRefused(await download("sponsor-meetings", "sponsorId=acct-1"));
        await expectRefused(await download("delegate-meetings", "delegateId=d1"));
    });

    test("AC16: an unknown sponsor or delegate is 503 when any other read failed too", async () => {
        const reads = { ...ALL_READ, appointmentsRead: false };
        loadMeetingDetail.mockResolvedValue({ detail: null, reads });
        loadDelegateMeetingDetail.mockResolvedValue({ detail: null, reads });

        await expectRefused(await download("sponsor-meetings", "sponsorId=nope"));
        await expectRefused(await download("delegate-meetings", "delegateId=nope"));
    });

    test("AC10: an unknown sponsor or delegate is still 404 when every read succeeded", async () => {
        loadMeetingDetail.mockResolvedValue({ detail: null, reads: ALL_READ });
        loadDelegateMeetingDetail.mockResolvedValue({ detail: null, reads: ALL_READ });

        expect((await download("sponsor-meetings", "sponsorId=nope")).status).toBe(404);
        expect((await download("delegate-meetings", "delegateId=nope")).status).toBe(404);
    });
});
