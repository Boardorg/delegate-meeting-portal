import { describe, test, expect, vi, beforeEach } from "vitest";
import type { Attendee } from "@/types";
import { emptyProfile } from "@/lib/attendees/formatProfile";

// ---------------------------------------------------------------------------
// listRequestRows and listRequestsPage. The DB and the attendee loader are mocked.
// ---------------------------------------------------------------------------

const loadAttendees = vi.fn();
// The event's meeting_requests rows.
let REQUESTS: unknown[] = [];

vi.mock("@/lib/db/client", () => ({
    db: { select: () => ({ from: () => ({ where: async () => REQUESTS }) }) },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/attendees/loader", () => ({
    loadAttendees: (...a: unknown[]) => loadAttendees(...a),
}));

import { listRequestRows, listRequestsPage } from "./actions";

/**
 * Builds an attendee.
 *
 * @param {string} id - The Salesforce id.
 * @param {"sponsor" | "delegate"} role - The role.
 * @param {string} name - The person's name, or the company for a sponsor rep.
 * @returns {Attendee} The attendee.
 */
function person(id: string, role: "sponsor" | "delegate", name: string): Attendee {
    return {
        id,
        cventContactId: `c-${id}`,
        salesforceId: id,
        accountId: role === "sponsor" ? `acct-${id}` : "",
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

// 30 sponsor companies with names out of order, so the rows span two pages and need sorting.
const SPONSORS = Array.from({ length: 30 }, (_, i) => person(`s${i}`, "sponsor", `Company ${String((i * 7) % 30).padStart(2, "0")}`));
const DELEGATE = person("d1", "delegate", "Dee");

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("USE_MOCK", "false");
    loadAttendees.mockResolvedValue([...SPONSORS, DELEGATE]);
    REQUESTS = SPONSORS.map((s, i) => ({
        id: i + 1,
        requesterId: s.accountId,
        targetId: "d1",
        rank: (i % 5) + 1,
        eventCode: "EVT",
        createdAt: new Date(Date.UTC(2026, 0, 1, i)),
        updatedAt: new Date(Date.UTC(2026, 0, 2, i)),
    }));
});

describe("listRequestRows", () => {
    test("AC6: returns every request for the event, sorted by requester name as the page is by default", async () => {
        const rows = await listRequestRows("EVT");

        expect(rows).toHaveLength(30);
        const names = rows.map((r) => r.requesterName);
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
        expect(rows[0]).toMatchObject({ requesterName: "Company 00", targetName: "Dee", targetCompany: "Dee Inc" });
    });

    test("AC6: the page function returns the same rows a page at a time", async () => {
        const all = await listRequestRows("EVT");

        const first = await listRequestsPage({ eventCode: "EVT" });
        const second = await listRequestsPage({ eventCode: "EVT", page: 2 });

        expect(first).toMatchObject({ total: 30, page: 1, pageSize: 25, pageCount: 2 });
        expect([...first.rows, ...second.rows]).toEqual(all);
    });

    test("AC6: the page function still searches and sorts", async () => {
        const page = await listRequestsPage({ eventCode: "EVT", q: "company 0", sortField: "rank", sortDir: "desc" });

        expect(page.total).toBe(10);
        expect(page.rows.every((r) => r.requesterName.startsWith("Company 0"))).toBe(true);
        const ranks = page.rows.map((r) => r.rank);
        expect(ranks).toEqual([...ranks].sort((a, b) => b - a));
    });
});
