import { emptyPage } from "@/lib/admin/pagination";
import { getActiveEventCode } from "@/lib/admin/globalState";
import {
    listRequestsPage,
    type RequestRow,
    type RequestSortField,
    type RequestsPage,
} from "./actions";
import RequestsTable from "./RequestsTable";
import DownloadMenu from "@/app/admin/_components/DownloadMenu";

// ---------------------------------------------------------------------------
// /admin/requests — meeting-request administration page.
//
// Server component: all of event, search (q), sort, and page live in the URL
// search params, so each change re-runs this query server-side and the table
// renders one page at a time. The client table (TanStack, manual mode) only
// manages header/sort/pagination interactions and pushes them to the URL.
// ---------------------------------------------------------------------------

const SORT_FIELDS: RequestSortField[] = [
    "requesterName",
    "targetName",
    "rank",
    "createdAt",
    "updatedAt",
];

/**
 * Renders the meeting-requests admin page for the selected event + view state.
 *
 * @param {{ searchParams: Promise<Record<string, string | undefined>> }} props - Route props.
 * @returns {Promise<JSX.Element>} The page element.
 */
export default async function AdminRequestsPage({
    searchParams,
}: {
    searchParams: Promise<{
        q?: string;
        sort?: string;
        dir?: string;
        page?: string;
    }>;
}) {
    const sp = await searchParams;

    // The active event is global (cookie-backed), shared with the sidebar switcher.
    const selectedEvent = await getActiveEventCode();

    // Default view: requests sorted A→Z by requester name. Any explicit ?sort
    // in the URL still wins.
    const sortField: RequestSortField = SORT_FIELDS.includes(
        sp.sort as RequestSortField,
    )
        ? (sp.sort as RequestSortField)
        : "requesterName";
    const sortDir = sp.dir === "desc" ? "desc" : "asc";
    const query = sp.q ?? "";
    const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);

    const data: RequestsPage = selectedEvent
        ? await listRequestsPage({
              eventCode: selectedEvent,
              q: query,
              sortField,
              sortDir,
              page,
          })
        : emptyPage<RequestRow>();

    return (
        <>
            <RequestsTable
                selectedEvent={selectedEvent}
                query={query}
                sortField={sortField}
                sortDir={sortDir}
                data={data}
            />
            <DownloadMenu
                options={[{ label: "Download", kind: "requests" }]}
                disabled={!selectedEvent}
            />
        </>
    );
}
