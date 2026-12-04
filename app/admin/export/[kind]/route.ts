import type { NextRequest } from "next/server";
import { getActiveEventCode, isAdminViewer } from "@/lib/admin/globalState";
import { toCsv } from "@/lib/admin/csv";
import { exportFilename, parseExportRequest, type ExportRequest } from "@/lib/admin/exports/kinds";
import { requestColumns } from "@/lib/admin/exports/requests";
import { SPONSOR_COLUMNS } from "@/lib/admin/exports/sponsors";
import { sponsorMeetingColumns } from "@/lib/admin/exports/sponsorMeetings";
import { DELEGATE_COLUMNS } from "@/lib/admin/exports/delegates";
import { d2dMeetingColumns } from "@/lib/admin/exports/d2dMeetings";
import { delegateMeetingColumns } from "@/lib/admin/exports/delegateMeetings";
import { roundtableColumns } from "@/lib/admin/exports/roundtables";
import { UNASSIGNED_COLUMNS } from "@/lib/admin/exports/unassigned";
import { listRequestRows } from "@/app/admin/requests/actions";
import { listSponsorRows } from "@/app/admin/meetings/actions";
import { getMeetingDetail, listAllSponsorMeetingRows } from "@/app/admin/meetings/[sponsorId]/actions";
import { listAllD2DMeetingRows, listDelegateRows } from "@/app/admin/delegate-meetings/actions";
import { getDelegateMeetingDetail } from "@/app/admin/delegate-meetings/[delegateId]/actions";
import { listRoundtables } from "@/app/admin/roundtables/actions";
import { loadEventScheduleData } from "@/lib/cvent/mapper";

// ---------------------------------------------------------------------------
// /admin/export/[kind]: every admin CSV download.
//
// The event is the active event from the admin cookie, as on the pages.
// Each download is the whole list for that event, built by the same row
// functions as its table, so it ignores the table's search, sort and page.
//
// Route handlers don't run inside app/admin/layout.tsx, so this checks the
// admin role itself with isAdminViewer().
// Expected failures come back as plain-text responses rather than thrown errors.
// ---------------------------------------------------------------------------

/** A built download: its CSV text, and the company or delegate name for the file name. */
type BuiltExport = { csv: string; name?: string };

/**
 * Builds a plain-text response for a refused or missing download.
 *
 * @param {number} status - The HTTP status.
 * @param {string} message - The message.
 * @returns {Response} The response.
 */
function textResponse(status: number, message: string): Response {
    return new Response(message, {
        status,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
}

/**
 * Builds one download for an event.
 * Returns null when the sponsor or delegate it names isn't known for the event.
 *
 * @param {ExportRequest} request - The parsed download request.
 * @param {string} eventCode - The active event.
 * @returns {Promise<BuiltExport | null>} The CSV and name, or null.
 */
async function buildExport(request: ExportRequest, eventCode: string): Promise<BuiltExport | null> {
    switch (request.kind) {
        case "requests": {
            // Created and Updated are in the event's timezone, since a server can't know the admin's.
            const [rows, schedule] = await Promise.all([listRequestRows(eventCode), loadEventScheduleData(eventCode)]);
            return { csv: toCsv(rows, requestColumns(schedule.timezone)) };
        }
        case "sponsors":
            return { csv: toCsv((await listSponsorRows(eventCode)).rows, SPONSOR_COLUMNS) };
        case "sponsor-meetings": {
            if (!request.sponsorId) {
                const all = await listAllSponsorMeetingRows(eventCode);
                return { csv: toCsv(all.rows, sponsorMeetingColumns(all.timezone)) };
            }
            const detail = await getMeetingDetail({ sponsorId: request.sponsorId, eventCode });
            if (!detail) return null;
            const rows = detail.meetings.map((m) => ({ ...m, sponsorCompany: detail.sponsor.name }));
            return { csv: toCsv(rows, sponsorMeetingColumns(detail.timezone)), name: detail.sponsor.name };
        }
        case "delegates":
            return { csv: toCsv((await listDelegateRows(eventCode)).rows, DELEGATE_COLUMNS) };
        case "d2d-meetings": {
            const all = await listAllD2DMeetingRows(eventCode);
            return { csv: toCsv(all.rows, d2dMeetingColumns(all.timezone)) };
        }
        case "delegate-meetings": {
            const detail = await getDelegateMeetingDetail({ delegateId: request.delegateId, eventCode });
            if (!detail) return null;
            return { csv: toCsv(detail.meetings, delegateMeetingColumns(detail.timezone)), name: detail.delegate.name };
        }
        case "roundtables": {
            // The page reads the timezone from the schedule data the same way.
            const [overview, schedule] = await Promise.all([listRoundtables(eventCode), loadEventScheduleData(eventCode)]);
            return { csv: toCsv(overview.rows, roundtableColumns(schedule.timezone)) };
        }
        case "roundtables-unassigned":
            return { csv: toCsv((await listRoundtables(eventCode)).unassigned, UNASSIGNED_COLUMNS) };
    }
}

/**
 * Serves one admin CSV download for the active event.
 * A non-admin gets 403.
 * An unknown kind, no active event, a missing delegateId, or an unknown sponsor or delegate gets 404.
 *
 * @param {NextRequest} request - The request, for its query string.
 * @param {{ params: Promise<{ kind: string }> }} context - The route params.
 * @returns {Promise<Response>} The CSV file, or a plain-text refusal.
 */
export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ kind: string }> },
): Promise<Response> {
    if (!(await isAdminViewer())) return textResponse(403, "Only admins can download this.");

    const { kind } = await params;
    const parsed = parseExportRequest(kind, request.nextUrl.searchParams);
    if (!parsed.ok) return textResponse(404, parsed.message);

    const eventCode = await getActiveEventCode();
    if (!eventCode) return textResponse(404, "There is no active event to download.");

    const built = await buildExport(parsed.request, eventCode);
    if (!built) return textResponse(404, "That sponsor or delegate wasn't found for this event.");

    const filename = exportFilename({ eventCode, kind: parsed.request.kind, name: built.name, now: new Date() });
    return new Response(built.csv, {
        status: 200,
        headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Cache-Control": "no-store",
            "Content-Disposition": `attachment; filename="${filename}"`,
        },
    });
}
