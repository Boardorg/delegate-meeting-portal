"use server";

import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { meetingRequests, type MeetingRequestRow } from "@/lib/db/schema";
import { loadAttendees, loadAttendeesWithStatus } from "@/lib/attendees/loader";
import type { CventReads } from "@/lib/cvent/reads";
import {
    sponsorCompaniesByAccountId,
    resolvePartyName,
    isPartyCancelled,
} from "@/lib/attendees/companies";
import { loadMockRequests } from "@/lib/scheduling/loader";
import { describeDbError } from "@/lib/db/errors";
import { paginate, type Page } from "@/lib/admin/pagination";

// ---------------------------------------------------------------------------
// Server actions for the /admin/requests CRUD UI.
//
// Mirrors /admin/users: reads run in the page's server component, mutations
// revalidatePath('/admin/requests') so the table re-renders against fresh
// data. Errors come back as a discriminated result so the row can show them
// inline instead of throwing.
// ---------------------------------------------------------------------------

const PATH = "/admin/requests";

// Meeting-request errors: the only unique constraint is the composite
// (requester, target), so one tailored message reads better than naming a
// column; everything else falls back to a request-specific wording.
const REQUEST_DB_ERROR = {
    table: "meeting_requests",
    uniqueMessage:
        "Error: a request for this requester and target already exists",
    fallback: "Error: could not save request",
};

/**
 * Result shape for mutating actions: the saved row on success, or a
 * user-visible message on failure.
 */
export type RequestActionResult =
    | { ok: true; request: MeetingRequestRow }
    | { ok: false; error: string };

/**
 * Validates an interest level (rank). Returns null when valid, else a message.
 */
function rankError(rank: unknown): string | null {
    if (
        typeof rank !== "number" ||
        !Number.isInteger(rank) ||
        rank < 1 ||
        rank > 5
    ) {
        return "Error: interest level must be a whole number between 1 and 5";
    }
    return null;
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

/**
 * One enriched request row: stored fields plus the resolved attendee names.
 * Names come from Salesforce (not the DB), so they're attached here.
 */
export type RequestRow = {
    id: number;
    requesterId: string;
    targetId: string;
    requesterName: string;
    requesterCompany: string;
    targetName: string;
    targetCompany: string;
    /** True when the requester isn't registered in Cvent. A company counts only when none of its reps are. */
    requesterCancelled: boolean;
    /** True when the target isn't registered in Cvent, such as cancelled or never registered. */
    targetCancelled: boolean;
    rank: number;
    createdAt: Date;
    updatedAt: Date;
};

/** Sortable columns. Name columns sort on the resolved attendee name. */
export type RequestSortField =
    | "requesterName"
    | "targetName"
    | "rank"
    | "createdAt"
    | "updatedAt";

/** Parameters for a single page of requests. `page` is 1-based. */
export type ListRequestsParams = {
    eventCode: string;
    q?: string;
    sortField?: RequestSortField;
    sortDir?: "asc" | "desc";
    page?: number;
    pageSize?: number;
};

/** A page of enriched requests plus the totals the table needs. */
export type RequestsPage = Page<RequestRow>;

/**
 * Compares two enriched rows on the given field. Names use locale compare;
 * rank is numeric; timestamps compare by epoch.
 */
function compareRows(
    a: RequestRow,
    b: RequestRow,
    field: RequestSortField,
): number {
    switch (field) {
        case "rank":
            return a.rank - b.rank;
        case "createdAt":
            return a.createdAt.getTime() - b.createdAt.getTime();
        case "updatedAt":
            return a.updatedAt.getTime() - b.updatedAt.getTime();
        case "requesterName":
            return a.requesterName.localeCompare(b.requesterName);
        case "targetName":
            return a.targetName.localeCompare(b.targetName);
    }
}

/**
 * Returns one page of requests for an event, searched and sorted.
 *
 * Requester/target NAMES live in Salesforce, not the DB, so name search and
 * sort can't be expressed in SQL. We load the event's rows (the event filter
 * bounds the set), resolve names, then filter/sort/slice in memory — only the
 * requested page is returned to the client. If a single event ever grows to
 * tens of thousands of requests, denormalize names onto the row (or sort the
 * DB-native columns in SQL) to avoid loading the whole event.
 *
 * @param {ListRequestsParams} params - Event, search, sort, and page.
 * @returns {Promise<RequestsPage>} The page of enriched rows plus totals.
 */
export async function listRequestsPage(
    params: ListRequestsParams,
): Promise<RequestsPage> {
    const sortField = params.sortField ?? "requesterName";
    const sortDir = params.sortDir ?? "asc";
    const q = (params.q ?? "").trim().toLowerCase();

    // The page still loads when Cvent's attendee lookup fails, so it ignores reads.
    let { rows: enriched } = await listRequestRows(params.eventCode);

    if (q) {
        enriched = enriched.filter(
            (r) =>
                r.requesterName.toLowerCase().includes(q) ||
                r.targetName.toLowerCase().includes(q) ||
                r.requesterCompany.toLowerCase().includes(q) ||
                r.targetCompany.toLowerCase().includes(q),
        );
    }

    const dir = sortDir === "asc" ? 1 : -1;
    enriched.sort((a, b) => dir * compareRows(a, b, sortField));

    // Names are resolved in memory (they live in Salesforce, not the DB), so
    // paginate the already-filtered set rather than in SQL.
    const total = enriched.length;
    const { page, pageSize, pageCount, offset } = paginate(total, params);

    return {
        rows: enriched.slice(offset, offset + pageSize),
        total,
        page,
        pageSize,
        pageCount,
    };
}

/**
 * Returns every request for an event with its names resolved, in the page's
 * default order (requester name, A to Z). The page and the CSV download both
 * build their rows here, so they can't drift apart.
 * When Cvent's attendee lookup fails, every name falls back to its raw id and attendeesRead is false.
 * The page shows the rows anyway. The download refuses them.
 *
 * @param {string} eventCode - The event to list requests for.
 * @returns {Promise<{ rows: RequestRow[]; reads: Pick<CventReads, "attendeesRead"> }>} Every enriched request for the event, and whether Cvent's attendee lookup was read.
 */
export async function listRequestRows(
    eventCode: string,
): Promise<{ rows: RequestRow[]; reads: Pick<CventReads, "attendeesRead"> }> {
    // Check if we're in mock mode and get the requests from the JSON file.
    const isMock = process.env.USE_MOCK === "true";
    const mockPath = `${process.cwd()}/data/mock/requests.json`;

    const [rows, { attendees, attendeesRead }] = await Promise.all([
        isMock
            ? loadMockRequests(mockPath)
            : db.select().from(meetingRequests).where(eq(meetingRequests.eventCode, eventCode)),
        loadAttendeesWithStatus(false, eventCode),
    ]);

    // The requester is a party id: a company Account id on the sponsor side (or
    // a delegate salesforceId when a delegate initiated it). Resolve it via the
    // company map first, then the per-attendee map. The target is a delegate.
    const bySalesforceId = new Map(
        attendees.filter((a) => a.salesforceId).map((a) => [a.salesforceId, a]),
    );
    const companies = sponsorCompaniesByAccountId(attendees);

    // Enrich with names + company (falling back to the raw id when unresolved).
    const enriched: RequestRow[] = rows.map((r) => {
        const requester = resolvePartyName(r.requesterId, companies, bySalesforceId);
        const target = bySalesforceId.get(r.targetId);
        return {
            id: Number(r.id),
            requesterId: r.requesterId,
            targetId: r.targetId,
            requesterName: requester?.name || r.requesterId,
            requesterCompany: requester?.company ?? "",
            targetName: target?.name || r.targetId,
            targetCompany: target?.company ?? "",
            requesterCancelled: isPartyCancelled(r.requesterId, companies, bySalesforceId),
            targetCancelled: !!target?.cventCancelled,
            rank: r.rank,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
        };
    });

    // The page's default order, requester name A to Z.
    return {
        rows: enriched.sort((a, b) => compareRows(a, b, "requesterName")),
        reads: { attendeesRead },
    };
}

// ---------------------------------------------------------------------------
// Party picker (requester / target options)
// ---------------------------------------------------------------------------

/** One selectable party for the new-request pickers. */
export type RequestPartyOption = {
    /** The party id stored on the request: a company Account id, or a delegate salesforceId. */
    id: string;
    /** Display name (company name for companies; person name for delegates). */
    name: string;
    /** Employer company (same as `name` for companies). */
    company: string;
    /** Which kind of party this is, for labeling/grouping in the picker. */
    kind: "company" | "delegate";
};

/**
 * Lists every party that can be a requester or target for an event: each sponsor
 * COMPANY once (party id = Account id, so individual reps are collapsed into
 * their company) plus every DELEGATE. Powers the searchable name pickers in the
 * new-request form, so admins choose a name and the underlying id is captured
 * behind it instead of being typed by hand.
 *
 * @param {string} eventCode - The event to list parties for.
 * @returns {Promise<RequestPartyOption[]>} Companies + delegates, sorted by name.
 */
export async function listRequestParties(
    eventCode: string,
): Promise<RequestPartyOption[]> {
    const attendees = await loadAttendees(false, eventCode);

    // One option per sponsor company (keyed by Account id) — reps are grouped,
    // never listed individually.
    const companies: RequestPartyOption[] = [
        ...sponsorCompaniesByAccountId(attendees).values(),
    ].map((c) => ({
        id: c.accountId,
        name: c.name,
        company: c.name,
        kind: "company",
    }));

    // Delegates stay individuals (party id = salesforceId).
    const delegates: RequestPartyOption[] = attendees
        .filter((a) => a.role === "delegate" && a.salesforceId)
        .map((a) => ({
            id: a.salesforceId,
            name: a.name,
            company: a.company,
            kind: "delegate",
        }));

    return [...companies, ...delegates].sort((a, b) =>
        a.name.localeCompare(b.name),
    );
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

/**
 * Input for createRequest. Ids are Salesforce attendee ids.
 */
export type CreateRequestInput = {
    requesterId: string;
    targetId: string;
    rank: number;
    eventCode: string;
};

/**
 * Inserts a new request. Validates ids/rank/event and surfaces the unique
 * (requester, target) conflict as a friendly error.
 *
 * @param {CreateRequestInput} input - The new request's fields.
 * @returns {Promise<RequestActionResult>} Created row or a friendly error.
 */
export async function createRequest(
    input: CreateRequestInput,
): Promise<RequestActionResult> {
    const requesterId = input.requesterId?.trim();
    const targetId = input.targetId?.trim();
    const eventCode = input.eventCode?.trim();

    if (!requesterId || !targetId) {
        return { ok: false, error: "Error: requester and target are required" };
    }
    if (!eventCode) {
        return { ok: false, error: "Error: event code is required" };
    }
    const rErr = rankError(input.rank);
    if (rErr) return { ok: false, error: rErr };

    try {
        const [request] = await db
            .insert(meetingRequests)
            .values({ requesterId, targetId, rank: input.rank, eventCode })
            .returning();
        revalidatePath(PATH);
        return { ok: true, request };
    } catch (err) {
        return { ok: false, error: describeDbError(err, REQUEST_DB_ERROR) };
    }
}

// ---------------------------------------------------------------------------
// Update
// ---------------------------------------------------------------------------

/**
 * Input for updateRequest. Only the interest level is editable — the
 * requester/target pair identifies the request and isn't changed here.
 */
export type UpdateRequestInput = {
    rank?: number;
};

/**
 * Patches a request's interest level.
 *
 * @param {number} id - The request's primary key.
 * @param {UpdateRequestInput} input - Fields to change.
 * @returns {Promise<RequestActionResult>} Updated row or a friendly error.
 */
export async function updateRequest(
    id: number,
    input: UpdateRequestInput,
): Promise<RequestActionResult> {
    if (input.rank === undefined) {
        return { ok: false, error: "Error: no changes" };
    }
    const rErr = rankError(input.rank);
    if (rErr) return { ok: false, error: rErr };

    try {
        const [request] = await db
            .update(meetingRequests)
            .set({ rank: input.rank, updatedAt: sql`now()` })
            .where(eq(meetingRequests.id, id))
            .returning();
        if (!request) return { ok: false, error: "Error: request not found" };
        revalidatePath(PATH);
        return { ok: true, request };
    } catch (err) {
        return { ok: false, error: describeDbError(err, REQUEST_DB_ERROR) };
    }
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

/**
 * Deletes a request by id. Deleting a missing row is treated as success since
 * the end state matches intent.
 *
 * @param {number} id - The request's primary key.
 * @returns {Promise<{ ok: true } | { ok: false; error: string }>} Result.
 */
export async function deleteRequest(
    id: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
        await db.delete(meetingRequests).where(eq(meetingRequests.id, id));
        revalidatePath(PATH);
        return { ok: true };
    } catch (err) {
        return { ok: false, error: describeDbError(err, REQUEST_DB_ERROR) };
    }
}
