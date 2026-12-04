import { getActiveEventCode } from "@/lib/admin/globalState";
import { loadEventScheduleData } from "@/lib/cvent/mapper";
import { listRoundtables } from "./actions";
import { roundtablesView, type RoundtablesView } from "./view";
import RoundtablesTable from "./RoundtablesTable";

// ---------------------------------------------------------------------------
// /admin/roundtables: the roundtable list for the selected event.
//
// Mirrors /admin/meetings. One row per roundtable, with the unassigned delegates below.
// The unassigned delegates' emails are dropped before the data reaches the client table.
// ---------------------------------------------------------------------------

const EMPTY: RoundtablesView = { rows: [], unassigned: [], cventTables: [], orderWarning: null };

/**
 * Renders the Roundtables page for the selected event.
 *
 * @returns {Promise<JSX.Element>} The page element.
 */
export default async function RoundtablesPage() {
    const selectedEvent = await getActiveEventCode();
    const [overview, schedule] = selectedEvent
        ? await Promise.all([listRoundtables(selectedEvent), loadEventScheduleData(selectedEvent)])
        : [null, null];
    // The page doesn't show emails, so they stay on the server.
    const data = overview ? roundtablesView(overview) : EMPTY;
    return <RoundtablesTable selectedEvent={selectedEvent} data={data} timezone={schedule?.timezone ?? "UTC"} />;
}
