import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

// ---------------------------------------------------------------------------
// The admin download route. The role check, the active event and every row function are mocked.
// ---------------------------------------------------------------------------

const isAdminViewer = vi.fn();
const getActiveEventCode = vi.fn();
const listRequestRows = vi.fn();
const listSponsorRows = vi.fn();
const getMeetingDetail = vi.fn();
const listAllSponsorMeetingRows = vi.fn();
const listDelegateRows = vi.fn();
const listAllD2DMeetingRows = vi.fn();
const getDelegateMeetingDetail = vi.fn();
const listRoundtables = vi.fn();
const loadEventScheduleData = vi.fn();

vi.mock("@/lib/admin/globalState", () => ({
    isAdminViewer: () => isAdminViewer(),
    getActiveEventCode: () => getActiveEventCode(),
}));
vi.mock("@/app/admin/requests/actions", () => ({ listRequestRows: (e: string) => listRequestRows(e) }));
vi.mock("@/app/admin/meetings/actions", () => ({ listSponsorRows: (e: string) => listSponsorRows(e) }));
vi.mock("@/app/admin/meetings/[sponsorId]/actions", () => ({
    getMeetingDetail: (p: unknown) => getMeetingDetail(p),
    listAllSponsorMeetingRows: (e: string) => listAllSponsorMeetingRows(e),
}));
vi.mock("@/app/admin/delegate-meetings/actions", () => ({
    listDelegateRows: (e: string) => listDelegateRows(e),
    listAllD2DMeetingRows: (e: string) => listAllD2DMeetingRows(e),
}));
vi.mock("@/app/admin/delegate-meetings/[delegateId]/actions", () => ({
    getDelegateMeetingDetail: (p: unknown) => getDelegateMeetingDetail(p),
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
    return text.replace(/^\uFEFF/, "").replace(/\r\n$/, "").split("\r\n");
}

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

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T12:00:00Z"));
    isAdminViewer.mockResolvedValue(true);
    getActiveEventCode.mockResolvedValue("NALES26");
    loadEventScheduleData.mockResolvedValue({ timezone: "UTC" });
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
        expect(getDelegateMeetingDetail).not.toHaveBeenCalled();
    });

    test("AC10: an unknown sponsor gets 404", async () => {
        getMeetingDetail.mockResolvedValue(null);

        const res = await download("sponsor-meetings", "sponsorId=acct-nope");

        expect(res.status).toBe(404);
        expect(getMeetingDetail).toHaveBeenCalledWith({ sponsorId: "acct-nope", eventCode: "NALES26" });
    });

    test("AC10: an unknown delegate gets 404", async () => {
        getDelegateMeetingDetail.mockResolvedValue(null);

        const res = await download("delegate-meetings", "delegateId=d-nope");

        expect(res.status).toBe(404);
        expect(getDelegateMeetingDetail).toHaveBeenCalledWith({ delegateId: "d-nope", eventCode: "NALES26" });
    });
});

describe("downloads", () => {
    test("AC11: returns the CSV with the content type, no-store and attachment headers", async () => {
        listRequestRows.mockResolvedValue([
            {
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
            },
        ]);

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
        listRequestRows.mockResolvedValue([
            {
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
                createdAt: new Date("2026-01-01T12:00:00Z"),
                updatedAt: new Date("2026-01-02T12:00:00Z"),
            },
        ]);

        const csv = await lines(await download("requests"));

        // 12:00 UTC is 6:00 AM in Chicago. The cells hold a comma, so they are quoted.
        expect(loadEventScheduleData).toHaveBeenCalledWith("NALES26");
        expect(csv[1]).toMatch(/,"1\/1\/2026, 6:00\sAM","1\/2\/2026, 6:00\sAM"$/);
    });

    test("AC11: one company's download names the company in the file and fills Sponsor Company", async () => {
        getMeetingDetail.mockResolvedValue({ sponsor: { name: "Acme, Inc." }, meetings: [MEETING], timezone: "UTC", appointmentsRead: true });

        const res = await download("sponsor-meetings", "sponsorId=acct-1");

        expect(res.headers.get("Content-Disposition")).toBe(
            'attachment; filename="NALES26-sponsor-meetings-acme-inc-2026-12-04.csv"',
        );
        const csv = await lines(res);
        expect(csv[1]).toBe('"Acme, Inc.",Dee,,Mutual,Globex,5,,,,Not pushed,Portal');
    });

    test("AC11: All scheduled uses every sponsor's rows, with no name in the file", async () => {
        listAllSponsorMeetingRows.mockResolvedValue({ rows: [{ ...MEETING, sponsorCompany: "Acme" }], timezone: "UTC", appointmentsRead: true });

        const res = await download("sponsor-meetings");

        expect(getMeetingDetail).not.toHaveBeenCalled();
        expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="NALES26-sponsor-meetings-2026-12-04.csv"');
        expect(await lines(res)).toHaveLength(2);
    });

    test("AC11: one delegate's download names the delegate in the file", async () => {
        getDelegateMeetingDetail.mockResolvedValue({ delegate: { name: "Zoë O'Brien" }, meetings: [], timezone: "UTC", appointmentsRead: true });

        const res = await download("delegate-meetings", "delegateId=d1");

        expect(res.headers.get("Content-Disposition")).toBe(
            'attachment; filename="NALES26-delegate-meetings-zoe-o-brien-2026-12-04.csv"',
        );
        expect((await lines(res))[0]).toBe("Type,With,Company,Not In Cvent,Host,What They Share,Score,Weak Match,Day,Time Slot,Location,Cvent Sync,Source");
    });

    test("each other kind reads its rows for the active event", async () => {
        listSponsorRows.mockResolvedValue({ rows: [], appointmentsRead: true });
        listDelegateRows.mockResolvedValue({ rows: [], appointmentsRead: true });
        listAllD2DMeetingRows.mockResolvedValue({ rows: [], timezone: "UTC", appointmentsRead: true });
        listRoundtables.mockResolvedValue({ rows: [], unassigned: [{ delegateId: "d1", name: "Dee", company: "Globex", email: "dee@example.com" }], appointmentsRead: true });
        loadEventScheduleData.mockResolvedValue({ timezone: "UTC" });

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
});

describe("when Cvent's appointment list can't be read", () => {
    /** The exact message decision 9 gives. */
    const MESSAGE = "Couldn't read appointments from Cvent. Try again in a minute.";

    beforeEach(() => {
        // Every loader has rows, but says Cvent's appointments weren't read.
        listSponsorRows.mockResolvedValue({ rows: [], appointmentsRead: false });
        listAllSponsorMeetingRows.mockResolvedValue({ rows: [{ ...MEETING, sponsorCompany: "Acme" }], timezone: "UTC", appointmentsRead: false });
        getMeetingDetail.mockResolvedValue({ sponsor: { name: "Acme" }, meetings: [MEETING], timezone: "UTC", appointmentsRead: false });
        listDelegateRows.mockResolvedValue({ rows: [], appointmentsRead: false });
        listAllD2DMeetingRows.mockResolvedValue({ rows: [], timezone: "UTC", appointmentsRead: false });
        getDelegateMeetingDetail.mockResolvedValue({ delegate: { name: "Dee" }, meetings: [], timezone: "UTC", appointmentsRead: false });
        listRoundtables.mockResolvedValue({
            rows: [],
            unassigned: [{ delegateId: "d1", name: "Dee", company: "Globex", email: "dee@example.com" }],
            appointmentsRead: false,
        });
    });

    const REFUSED: Array<[string, string]> = [
        ["sponsors", ""],
        ["sponsor-meetings", ""],
        ["sponsor-meetings", "sponsorId=acct-1"],
        ["delegates", ""],
        ["d2d-meetings", ""],
        ["delegate-meetings", "delegateId=d1"],
        ["roundtables", ""],
        ["roundtables-unassigned", ""],
    ];

    for (const [kind, query] of REFUSED) {
        test(`AC16: ${kind}${query ? `?${query}` : ""} returns 503 with the message and no file`, async () => {
            const res = await download(kind, query);

            expect(res.status).toBe(503);
            expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
            expect(res.headers.get("Content-Disposition")).toBeNull();
            expect(await res.text()).toBe(MESSAGE);
        });
    }

    test("AC16: requests still downloads, since it doesn't use Cvent's appointment list", async () => {
        listRequestRows.mockResolvedValue([]);

        const res = await download("requests");

        expect(res.status).toBe(200);
        expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    });

    test("AC16: an unknown sponsor or delegate is still 404", async () => {
        getMeetingDetail.mockResolvedValue(null);
        getDelegateMeetingDetail.mockResolvedValue(null);

        expect((await download("sponsor-meetings", "sponsorId=nope")).status).toBe(404);
        expect((await download("delegate-meetings", "delegateId=nope")).status).toBe(404);
    });
});
