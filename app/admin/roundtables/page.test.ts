import { describe, test, expect, vi, beforeEach } from "vitest";
import type { RoundtablesOverview } from "./actions";

// ---------------------------------------------------------------------------
// The Roundtables page's server component. Its data loaders and the client table are mocked.
// It checks what the page hands to the client table, which is what reaches the browser.
// ---------------------------------------------------------------------------

const getActiveEventCode = vi.fn();
const listRoundtables = vi.fn();
const loadEventScheduleData = vi.fn();

vi.mock("@/lib/admin/globalState", () => ({ getActiveEventCode: () => getActiveEventCode() }));
vi.mock("@/lib/cvent/mapper", () => ({ loadEventScheduleData: (e: string) => loadEventScheduleData(e) }));
vi.mock("./actions", () => ({ listRoundtables: (e: string) => listRoundtables(e) }));
vi.mock("./RoundtablesTable", () => ({ default: () => null }));

import RoundtablesPage from "./page";

/** The list data for an event with one table and two unassigned delegates. */
const OVERVIEW: RoundtablesOverview = {
    rows: [
        {
            id: "rt",
            location: "Table 1",
            day: 1,
            startTime: "2027-01-20T15:00:00.000Z",
            themeTitle: null,
            seated: 6,
            seats: 8,
            alternates: 0,
            summary: "All in Leadership Development",
            short: false,
            weak: false,
            syncStatus: "not_pushed",
        },
    ],
    unassigned: [
        { delegateId: "d1", name: "Dee", company: "Globex", email: "dee@example.com" },
        { delegateId: "d2", name: "Eve", company: "Initech", email: "eve@example.com" },
    ],
    cventTables: [],
    orderWarning: null,
    timezone: "UTC",
    reads: { appointmentsRead: true, attendeesRead: true, scheduleRead: true },
};

/**
 * Renders the page and returns the props it gives the client table.
 *
 * @returns {Promise<Record<string, unknown>>} The client table's props.
 */
async function clientProps(): Promise<Record<string, unknown>> {
    const element = (await RoundtablesPage()) as { props: Record<string, unknown> };
    return element.props;
}

beforeEach(() => {
    vi.clearAllMocks();
    getActiveEventCode.mockResolvedValue("NALES26");
    listRoundtables.mockResolvedValue(OVERVIEW);
    loadEventScheduleData.mockResolvedValue({ timezone: "America/Chicago" });
});

describe("RoundtablesPage", () => {
    test("AC17: the client table receives no emails", async () => {
        const props = await clientProps();
        const sent = JSON.stringify(props);

        expect(sent).not.toContain("email");
        expect(sent).not.toContain("@example.com");
    });

    test("AC17: the client table still gets everything the page shows", async () => {
        const props = await clientProps();

        expect(props).toEqual({
            selectedEvent: "NALES26",
            timezone: "America/Chicago",
            data: {
                rows: OVERVIEW.rows,
                unassigned: [
                    { delegateId: "d1", name: "Dee", company: "Globex" },
                    { delegateId: "d2", name: "Eve", company: "Initech" },
                ],
                cventTables: [],
                orderWarning: null,
            },
        });
    });

    test("with no active event, the client table gets empty lists", async () => {
        getActiveEventCode.mockResolvedValue(null);

        const props = await clientProps();

        expect(listRoundtables).not.toHaveBeenCalled();
        expect(props).toMatchObject({ selectedEvent: null, timezone: "UTC", data: { rows: [], unassigned: [] } });
    });
});
