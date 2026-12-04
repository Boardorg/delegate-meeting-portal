// ---------------------------------------------------------------------------
// The kinds of admin download, and how a request names one.
//
// The download route at app/admin/export/[kind]/route.ts reads the kind from
// its path and the sponsor or delegate from its query string.
// These helpers are pure, so they can be tested without a request.
// ---------------------------------------------------------------------------

/** Every kind of download the route serves. */
export const EXPORT_KINDS = [
    "requests",
    "sponsors",
    "sponsor-meetings",
    "delegates",
    "d2d-meetings",
    "delegate-meetings",
    "roundtables",
    "roundtables-unassigned",
] as const;

/** One kind of download. */
export type ExportKind = (typeof EXPORT_KINDS)[number];

/**
 * The 503 message when a Cvent read a download depends on fails.
 * The reads are the appointment list, the attendee lookup and the event schedule.
 * The route refuses rather than send a file that looks complete.
 */
export const CVENT_UNREADABLE_MESSAGE = "Couldn't read appointments from Cvent. Try again in a minute.";

/** A parsed download request. Only the per-sponsor and per-delegate kinds carry an id. */
export type ExportRequest =
    | { kind: "sponsor-meetings"; sponsorId: string | null }
    | { kind: "delegate-meetings"; delegateId: string }
    | { kind: Exclude<ExportKind, "sponsor-meetings" | "delegate-meetings"> };

/** The result of parsing a download request: the request, or why there is nothing to download. */
export type ParsedExportRequest =
    | { ok: true; request: ExportRequest }
    | { ok: false; message: string };

/**
 * Builds the URL of a download, for the download buttons.
 *
 * @param {ExportKind} kind - The download kind.
 * @param {{ sponsorId?: string; delegateId?: string }} [ids] - The sponsor or delegate it is for, if any.
 * @returns {string} The URL path and query string.
 */
export function exportHref(kind: ExportKind, ids: { sponsorId?: string; delegateId?: string } = {}): string {
    const query = new URLSearchParams();
    if (ids.sponsorId) query.set("sponsorId", ids.sponsorId);
    if (ids.delegateId) query.set("delegateId", ids.delegateId);
    const qs = query.toString();
    return `/admin/export/${kind}${qs ? `?${qs}` : ""}`;
}

/**
 * Checks a path segment against the download kinds.
 *
 * @param {string} kind - The path segment.
 * @returns {boolean} True when it is a known kind.
 */
export function isExportKind(kind: string): kind is ExportKind {
    return (EXPORT_KINDS as readonly string[]).includes(kind);
}

/**
 * Parses a download request from the route's kind and query string.
 * `sponsor-meetings` takes an optional `sponsorId`, and without one it is every sponsor.
 * `delegate-meetings` needs a `delegateId`.
 * A blank id counts as missing.
 *
 * @param {string} kind - The kind from the path.
 * @param {URLSearchParams} searchParams - The query string.
 * @returns {ParsedExportRequest} The request, or a message for a 404.
 */
export function parseExportRequest(kind: string, searchParams: URLSearchParams): ParsedExportRequest {
    if (!isExportKind(kind)) return { ok: false, message: `Unknown download "${kind}".` };
    if (kind === "sponsor-meetings") {
        const sponsorId = searchParams.get("sponsorId")?.trim() || null;
        return { ok: true, request: { kind, sponsorId } };
    }
    if (kind === "delegate-meetings") {
        const delegateId = searchParams.get("delegateId")?.trim();
        if (!delegateId) return { ok: false, message: "This download needs a delegateId." };
        return { ok: true, request: { kind, delegateId } };
    }
    return { ok: true, request: { kind } };
}

/**
 * Turns a company or delegate name into the part of a file name.
 * It is lowercased, accents are dropped, and anything other than letters and digits becomes a single hyphen.
 * Hyphens at either end are trimmed.
 * Only ASCII is kept, because a header value can't hold most other characters.
 *
 * @param {string} name - The name.
 * @returns {string} The file name part, which can be empty.
 */
export function fileNamePart(name: string): string {
    return name
        .normalize("NFD")
        .replace(/[\u0300-\u036F]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}

/**
 * Builds a download's file name: `<event>-<kind>[-<name>]-<YYYY-MM-DD>.csv`.
 * The date is the UTC date the download was made.
 * The name part is left out when there is no name, or nothing is left of it.
 *
 * @param {{ eventCode: string; kind: ExportKind; name?: string | null; now: Date }} params - The event, kind, optional name and time.
 * @returns {string} The file name.
 */
export function exportFilename(params: {
    eventCode: string;
    kind: ExportKind;
    name?: string | null;
    now: Date;
}): string {
    const name = params.name ? fileNamePart(params.name) : "";
    const date = params.now.toISOString().slice(0, 10);
    return `${params.eventCode}-${params.kind}${name ? `-${name}` : ""}-${date}.csv`;
}
