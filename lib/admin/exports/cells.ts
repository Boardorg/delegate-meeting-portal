import { fmtTime, fmtWeekday } from "@/lib/format";
import { SYNC_STATUS_LABEL } from "@/lib/admin/labels";
import type { SyncStatus } from "@/lib/cvent/syncStatus";
import type { MeetingSource } from "@/lib/db/schema";

// ---------------------------------------------------------------------------
// Small helpers the download columns share.
// They turn a table cell's display into a CSV cell, so a download says what the table says.
// ---------------------------------------------------------------------------

/** What the tables show for a missing value. A download writes an empty cell instead. */
const DASH = "—";

/**
 * Turns the tables' dash for a missing value into an empty cell.
 * Empty text becomes an empty cell too.
 *
 * @param {string | null | undefined} text - The text the table shows.
 * @returns {string | null} The text, or null for an empty cell.
 */
export function orBlank(text: string | null | undefined): string | null {
    return text && text !== DASH ? text : null;
}

/**
 * A meeting's weekday, as the tables show it in the event's timezone.
 *
 * @param {string | null} iso - The start time, or null.
 * @param {string} timeZone - The event's IANA timezone.
 * @returns {string | null} The weekday, or null when there is no start time.
 */
export function dayCell(iso: string | null, timeZone: string): string | null {
    return orBlank(fmtWeekday(iso, timeZone));
}

/**
 * A meeting's start time, as the tables show it in the event's timezone.
 *
 * @param {string | null} iso - The start time, or null.
 * @param {string} timeZone - The event's IANA timezone.
 * @returns {string | null} The time, or null when there is no start time.
 */
export function timeCell(iso: string | null, timeZone: string): string | null {
    return orBlank(fmtTime(iso, timeZone));
}

/**
 * The label SyncChip shows for a sync status.
 *
 * @param {SyncStatus} status - The status.
 * @returns {string} "Synced", "Modified" or "Not pushed".
 */
export function syncCell(status: SyncStatus): string {
    return SYNC_STATUS_LABEL[status];
}

/**
 * The label SourceChip shows for where a meeting comes from.
 *
 * @param {MeetingSource} source - The source.
 * @returns {string} "Portal" or "Cvent".
 */
export function sourceCell(source: MeetingSource): string {
    return source === "portal" ? "Portal" : "Cvent";
}
