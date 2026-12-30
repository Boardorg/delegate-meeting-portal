import type { MatchingContext } from "@/lib/matching/data";
import type { Attendee } from "@/types";
import type { ScheduledMeetingRow } from "@/lib/db/schema";
import { sponsorCompaniesByAccountId } from "@/lib/attendees/companies";
import { SENIORITY_NEEDS_REVIEW } from "@/lib/attendees/seniority";
import { companyAppointmentsNotInPortal } from "@/lib/cvent/cventOnly";
import { getSyncStatus, type SyncStatus } from "@/lib/cvent/syncStatus";
import { csvDate, csvTime, type CsvColumn } from "@/lib/admin/csv";
import { d2dExclusion } from "@/lib/matching/d2d";
import { seatedDelegateIds } from "@/lib/matching/delegateMeetings";
import { buildAnswerScales, type AnswerScales } from "@/lib/matching/questions";
import { explainMatch, scorePair } from "@/lib/matching/score";
import type { RequestRow } from "@/app/admin/requests/actions";
import type { SponsorRow } from "@/app/admin/meetings/actions";
import type { DelegateRow } from "@/app/admin/delegate-meetings/actions";

// ---------------------------------------------------------------------------
// Rows and columns for the admin CSV downloads.
//
// The overview and request downloads reuse the rows the admin tables already load.
// The scheduled meeting and roundtable downloads are built here from the event's matching data.
// That is one read of the database and Cvent for the whole event.
// Pure, so it can be tested without the database or Cvent.
// ---------------------------------------------------------------------------

/** Sync status labels, the same words the meeting chips use. */
const SYNC_LABELS: Record<SyncStatus, string> = {
    synced: "Synced",
    modified: "Modified",
    not_pushed: "Not pushed",
};

/** Match kind labels, the same words the meeting chips use. */
const MATCH_KIND_LABELS: Record<string, string> = {
    mutual: "Mutual",
    sponsor_choice: "Sponsor choice",
    delegate_choice: "Delegate choice",
    admin: "Admin created",
    profile_match: "Profile match",
};

/** Why a delegate can't be matched for D2D, in words. */
const EXCLUSION_LABELS: Record<string, string> = {
    cancelled: "Not registered in Cvent",
    conference_only: "Conference only",
    incomplete_profile: "Incomplete profile",
    seated_at_roundtable: "Seated at a roundtable",
};

/** When and where a meeting or roundtable is. */
type Place = {
    day: number | null;
    startTime: string | null;
    endTime: string | null;
    location: string | null;
};

/** One sponsor meeting in the scheduled download. */
export type SponsorMeetingExportRow = Place & {
    meetingId: string;
    sponsorCompany: string;
    sponsorAccountId: string;
    delegateName: string;
    delegateTitle: string;
    delegateCompany: string;
    delegateEmail: string;
    delegateId: string;
    delegateNotRegistered: boolean;
    matchKind: string;
    mutual: boolean | null;
    rank: number | null;
    source: string;
    syncStatus: string;
    cventAppointmentId: string | null;
};

/** One delegate meeting in the scheduled download. */
export type DelegateMeetingExportRow = Place & {
    meetingId: string;
    host: Attendee | undefined;
    hostId: string;
    guest: Attendee | undefined;
    guestId: string;
    /** The pair's match score out of 100. Null for appointments only in Cvent, which the portal didn't match. */
    score: number | null;
    /** True when the score is below the event's minimum. Null when there is no score. */
    weak: boolean | null;
    /** What the two have in common, in words. Null when there is no score. */
    reason: string | null;
    source: string;
    syncStatus: string;
    cventAppointmentId: string | null;
};

/** One delegate in the delegate details download. */
export type DelegateDetailExportRow = {
    delegate: Attendee;
    /** The sponsor companies the delegate asked to meet, by name. */
    requestedSponsors: string[];
};

/** One seat at a roundtable in the roundtable download. A table with no one at it gets one row with no delegate. */
export type RoundtableExportRow = Place & {
    roundtableId: string;
    theme: string | null;
    syncStatus: string;
    cventAppointmentId: string | null;
    role: string;
    position: number | null;
    delegate: Attendee | undefined;
    delegateId: string;
    score: number | null;
    reason: string | null;
};

/**
 * Finds when and where a stored meeting or roundtable is.
 * The slot comes first, and a pushed row's Cvent appointment fills in what the slot doesn't have.
 *
 * @param {MatchingContext} ctx - The event's matching data.
 * @param {{ timeslotId: string; locationId: string | null; cventAppointmentId: string | null }} row - The stored row.
 * @returns {Place} Its day, times and location.
 */
function placeOf(
    ctx: MatchingContext,
    row: { timeslotId: string; locationId: string | null; cventAppointmentId: string | null },
): Place {
    const slot = ctx.slotById.get(row.timeslotId);
    const appointment = row.cventAppointmentId
        ? (ctx.appointments ?? []).find((a) => a.id === row.cventAppointmentId)
        : undefined;
    const locationId = row.locationId ?? slot?.locationId ?? null;
    return {
        day: slot?.day ?? null,
        startTime: slot?.startTime ?? appointment?.startTime ?? null,
        endTime: slot?.endTime ?? appointment?.endTime ?? null,
        location:
            (locationId ? ctx.scheduleData.locationById.get(locationId)?.name : undefined) ??
            appointment?.locationName ??
            null,
    };
}

/**
 * Sorts rows by day, then start time, then location.
 *
 * @param {Place} a - One row.
 * @param {Place} b - The other row.
 * @returns {number} The sort order.
 */
function byPlace(a: Place, b: Place): number {
    return (
        (a.day ?? 99) - (b.day ?? 99) ||
        (a.startTime ?? "~").localeCompare(b.startTime ?? "~") ||
        (a.location ?? "").localeCompare(b.location ?? "")
    );
}

/**
 * Every Cvent appointment id stored on a meeting or roundtable for the event.
 *
 * @param {MatchingContext} ctx - The event's matching data.
 * @returns {Set<string>} The appointment ids.
 */
function knownAppointmentIds(ctx: MatchingContext): Set<string> {
    return new Set(
        [...ctx.rows, ...ctx.roundtableRows]
            .map((r) => r.cventAppointmentId)
            .filter((id): id is string => !!id),
    );
}

/**
 * Builds the scheduled sponsor meetings for the event, or for one company.
 * A company's Cvent appointments that this database has no meeting for are included, with the source "cvent".
 * That matches the company's meeting page.
 *
 * @param {MatchingContext} ctx - The event's matching data.
 * @param {string} [sponsorId] - One company's Account id. Leave it out for every company.
 * @returns {SponsorMeetingExportRow[]} The meetings, sorted by company and then time.
 */
export function sponsorMeetingRows(ctx: MatchingContext, sponsorId?: string): SponsorMeetingExportRow[] {
    const companies = sponsorCompaniesByAccountId(ctx.attendees);
    const byId = new Map(ctx.attendees.map((a) => [a.salesforceId, a]));
    const known = knownAppointmentIds(ctx);
    const out: SponsorMeetingExportRow[] = [];

    const meetings: ScheduledMeetingRow[] = ctx.rows.filter(
        (r) => r.kind !== "delegate_delegate" && (!sponsorId || r.attendeeA === sponsorId),
    );
    for (const r of meetings) {
        // The company is always attendeeA, so the delegate is attendeeB.
        const delegate = byId.get(r.attendeeB);
        out.push({
            ...placeOf(ctx, r),
            meetingId: r.id,
            sponsorCompany: companies.get(r.attendeeA)?.name ?? r.attendeeA,
            sponsorAccountId: r.attendeeA,
            delegateName: delegate?.name ?? r.attendeeB,
            delegateTitle: delegate?.title ?? "",
            delegateCompany: delegate?.company ?? "",
            delegateEmail: delegate?.email ?? "",
            delegateId: r.attendeeB,
            delegateNotRegistered: !!delegate?.cventCancelled,
            matchKind: MATCH_KIND_LABELS[r.matchKind] ?? r.matchKind,
            mutual: r.mutual,
            rank: r.rank,
            source: r.source,
            syncStatus: SYNC_LABELS[getSyncStatus(r)],
            cventAppointmentId: r.cventAppointmentId,
        });
    }

    // Appointments only in Cvent. Another environment pushed them, or someone made them in Cvent.
    const accountIds = sponsorId ? [sponsorId] : [...companies.keys()];
    for (const accountId of accountIds) {
        const company = companies.get(accountId);
        if (!company) continue;
        const cventOnly = companyAppointmentsNotInPortal({
            appointments: ctx.appointments ?? [],
            attendees: ctx.attendees,
            accountId,
            knownAppointmentIds: known,
        });
        for (const a of cventOnly) {
            const appointment = (ctx.appointments ?? []).find((x) => x.id === a.appointmentId);
            out.push({
                day: null,
                startTime: a.startTime,
                endTime: appointment?.endTime ?? null,
                location: a.locationName,
                meetingId: "",
                sponsorCompany: company.name,
                sponsorAccountId: accountId,
                delegateName: a.delegates.map((d) => d.name).join(", "),
                delegateTitle: a.delegates.map((d) => d.title).join(", "),
                delegateCompany: a.delegates.map((d) => d.company).join(", "),
                delegateEmail: a.delegates.map((d) => d.email).join(", "),
                delegateId: a.delegates.map((d) => d.salesforceId).join(", "),
                delegateNotRegistered: false,
                matchKind: "",
                mutual: null,
                rank: null,
                source: "cvent",
                syncStatus: SYNC_LABELS.synced,
                cventAppointmentId: a.appointmentId,
            });
        }
    }

    return out.sort((a, b) => a.sponsorCompany.localeCompare(b.sponsorCompany) || byPlace(a, b));
}

/**
 * Builds the delegate details list, with every delegate for the event.
 * Delegates who aren't registered in Cvent are included, and a column marks them.
 * A requested sponsor that isn't in the attendee list shows as its Account id.
 *
 * @param {Attendee[]} attendees - The event's attendees.
 * @returns {DelegateDetailExportRow[]} The delegates, sorted by name.
 */
export function delegateDetailRows(attendees: Attendee[]): DelegateDetailExportRow[] {
    const companies = sponsorCompaniesByAccountId(attendees);
    return attendees
        .filter((a) => a.role === "delegate")
        .map((delegate) => ({
            delegate,
            requestedSponsors: delegate.scheduling.requestedSponsorAccountIds.map(
                (id) => companies.get(id)?.name ?? id,
            ),
        }))
        .sort((a, b) => a.delegate.name.localeCompare(b.delegate.name));
}

/**
 * Builds the band orders the D2D run uses, from the delegates it can match.
 * Using the same delegates keeps the download's scores in line with the run report.
 *
 * @param {MatchingContext} ctx - The event's matching data.
 * @returns {AnswerScales} The ordered answers per band.
 */
function d2dScales(ctx: MatchingContext): AnswerScales {
    const seated = seatedDelegateIds(ctx.seatRows);
    return buildAnswerScales(
        ctx.attendees
            .filter((a) => a.role === "delegate" && !!a.salesforceId && !d2dExclusion(a) && !seated.has(a.salesforceId))
            .map((a) => a.profile),
    );
}

/**
 * Works out why two delegates were matched.
 * Scores aren't stored, so this uses their current profile answers and the event's current question priorities.
 *
 * @param {MatchingContext} ctx - The event's matching data.
 * @param {AnswerScales} scales - The event's band orders.
 * @param {Attendee | undefined} host - The host delegate.
 * @param {Attendee | undefined} guest - The other delegate.
 * @returns {Pick<DelegateMeetingExportRow, "score" | "weak" | "reason">} The match details, all null when either delegate is unknown.
 */
function matchDetails(
    ctx: MatchingContext,
    scales: AnswerScales,
    host: Attendee | undefined,
    guest: Attendee | undefined,
): Pick<DelegateMeetingExportRow, "score" | "weak" | "reason"> {
    if (!host || !guest) return { score: null, weak: null, reason: null };
    const { score, shared } = scorePair(host.profile, guest.profile, ctx.settings.d2d.questions, scales);
    return { score, weak: score < ctx.settings.d2d.minScore, reason: explainMatch(shared) };
}

/**
 * Builds the event's scheduled delegate to delegate meetings.
 * Each portal meeting has its match score and what the two delegates share.
 * D2D appointments only in Cvent are included, with the source "cvent" and no match details.
 *
 * @param {MatchingContext} ctx - The event's matching data.
 * @returns {DelegateMeetingExportRow[]} The meetings, sorted by time.
 */
export function delegateMeetingRows(ctx: MatchingContext): DelegateMeetingExportRow[] {
    const byId = new Map(ctx.attendees.map((a) => [a.salesforceId, a]));
    const scales = d2dScales(ctx);
    const out: DelegateMeetingExportRow[] = [];

    for (const r of ctx.rows) {
        if (r.kind !== "delegate_delegate") continue;
        // On a D2D meeting attendee_a is the host delegate and attendee_b the other delegate.
        const host = byId.get(r.attendeeA);
        const guest = byId.get(r.attendeeB);
        out.push({
            ...placeOf(ctx, r),
            meetingId: r.id,
            host,
            hostId: r.attendeeA,
            guest,
            guestId: r.attendeeB,
            ...matchDetails(ctx, scales, host, guest),
            source: r.source,
            syncStatus: SYNC_LABELS[getSyncStatus(r)],
            cventAppointmentId: r.cventAppointmentId,
        });
    }

    for (const c of ctx.cventOnly) {
        if (c.hasSponsor) continue;
        // The host is the delegate Cvent lists as host, when it lists one.
        const people = c.delegateIds.map((id) => byId.get(id));
        const hostIndex = Math.max(
            0,
            people.findIndex((p) => !!p && c.appointment.hostContactIds.includes(p.cventContactId)),
        );
        const host = people[hostIndex];
        const guests = people.filter((_, i) => i !== hostIndex);
        out.push({
            day: null,
            startTime: c.appointment.startTime,
            endTime: c.appointment.endTime,
            location: c.appointment.locationName,
            meetingId: "",
            host,
            hostId: c.delegateIds[hostIndex] ?? "",
            guest: guests[0],
            guestId: c.delegateIds.filter((_, i) => i !== hostIndex).join(", "),
            score: null,
            weak: null,
            reason: null,
            source: "cvent",
            syncStatus: SYNC_LABELS.synced,
            cventAppointmentId: c.appointment.id,
        });
    }

    return out.sort(byPlace);
}

/**
 * Builds the event's roundtables, one row per seated delegate or alternate.
 *
 * @param {MatchingContext} ctx - The event's matching data.
 * @returns {RoundtableExportRow[]} The seats, sorted by table time and location, then seated before alternates.
 */
export function roundtableRows(ctx: MatchingContext): RoundtableExportRow[] {
    const byId = new Map(ctx.attendees.map((a) => [a.salesforceId, a]));
    const out: RoundtableExportRow[] = [];

    for (const t of ctx.roundtableRows) {
        const table = {
            ...placeOf(ctx, t),
            roundtableId: t.id,
            theme: t.themeTitle,
            syncStatus: SYNC_LABELS[getSyncStatus(t)],
            cventAppointmentId: t.cventAppointmentId,
        };
        const seats = ctx.seatRows
            .filter((s) => s.roundtableId === t.id)
            .sort((a, b) => (a.role === b.role ? a.position - b.position : a.role === "seated" ? -1 : 1));
        if (seats.length === 0) {
            out.push({ ...table, role: "", position: null, delegate: undefined, delegateId: "", score: null, reason: null });
        }
        for (const s of seats) {
            out.push({
                ...table,
                role: s.role === "seated" ? "Seated" : "Alternate",
                position: s.position,
                delegate: byId.get(s.delegateId),
                delegateId: s.delegateId,
                score: s.score,
                reason: s.reason,
            });
        }
    }

    // Array sort is stable, so seats keep their order within a table.
    return out.sort((a, b) => byPlace(a, b) || a.roundtableId.localeCompare(b.roundtableId));
}

/**
 * The date and time columns every scheduled download starts with.
 *
 * @param {string} timeZone - The event's IANA timezone.
 * @returns {CsvColumn<Place>[]} The Day, Date, Start, End and Location columns.
 */
function placeColumns(timeZone: string): CsvColumn<Place>[] {
    return [
        { header: "Day", value: (r) => r.day },
        { header: "Date", value: (r) => csvDate(r.startTime, timeZone) },
        { header: "Start", value: (r) => csvTime(r.startTime, timeZone) },
        { header: "End", value: (r) => csvTime(r.endTime, timeZone) },
        { header: "Location", value: (r) => r.location },
    ];
}

/** Columns of the requests download. Dates are UTC. */
export const REQUEST_COLUMNS: CsvColumn<RequestRow>[] = [
    { header: "Requester", value: (r) => r.requesterName },
    { header: "Requester ID", value: (r) => r.requesterId },
    { header: "Requester Not Registered", value: (r) => r.requesterCancelled },
    { header: "Target", value: (r) => r.targetName },
    { header: "Target Company", value: (r) => r.targetCompany },
    { header: "Target ID", value: (r) => r.targetId },
    { header: "Target Not Registered", value: (r) => r.targetCancelled },
    { header: "Interest Level", value: (r) => r.rank },
    { header: "Created (UTC)", value: (r) => r.createdAt.toISOString() },
    { header: "Updated (UTC)", value: (r) => r.updatedAt.toISOString() },
];

/** Columns of the sponsor overview download. */
export const SPONSOR_OVERVIEW_COLUMNS: CsvColumn<SponsorRow>[] = [
    { header: "Company", value: (r) => r.company },
    { header: "Account ID", value: (r) => r.accountId },
    { header: "Tier", value: (r) => (r.sponsorTier === "diamond" ? "Diamond" : "Standard") },
    { header: "Purchased", value: (r) => r.purchased },
    { header: "Bonus", value: (r) => r.bonus },
    { header: "Maximum", value: (r) => r.maximum },
    { header: "Maximum From Tier", value: (r) => r.maximumFromTier },
    { header: "Requests", value: (r) => r.requestCount },
    { header: "Scheduled", value: (r) => r.scheduledCount },
];

/** Columns of the delegate overview download. */
export const DELEGATE_OVERVIEW_COLUMNS: CsvColumn<DelegateRow>[] = [
    { header: "Delegate", value: (r) => r.name },
    { header: "Company", value: (r) => r.company },
    { header: "Delegate ID", value: (r) => r.delegateId },
    { header: "S2D Meetings", value: (r) => r.s2dCount },
    { header: "D2D Meetings", value: (r) => r.d2dCount },
    { header: "D2D Cap", value: (r) => r.d2dCap },
    { header: "D2D Synced", value: (r) => r.sync.synced },
    { header: "D2D Modified", value: (r) => r.sync.modified },
    { header: "D2D Not Pushed", value: (r) => r.sync.notPushed },
    { header: "Can't Be Matched Because", value: (r) => (r.exclusion ? EXCLUSION_LABELS[r.exclusion] : "") },
];

/**
 * Joins a delegate's answers into one cell.
 * Some answers contain commas, so they are split by semicolons, as in Salesforce.
 *
 * @param {string[]} values - The answers.
 * @returns {string} The answers in one cell.
 */
function listCell(values: string[]): string {
    return values.join("; ");
}

/**
 * Writes a delegate's seniority level, in the same words as the Delegates page.
 *
 * @param {Attendee | undefined} delegate - The delegate.
 * @returns {string} The level, "Needs review" for an unclear title, or blank for an unknown delegate.
 */
function seniorityCell(delegate: Attendee | undefined): string {
    return delegate ? (delegate.profile.seniority ?? SENIORITY_NEEDS_REVIEW) : "";
}

/**
 * Columns of the delegate details download.
 * It has everything the portal loads about a delegate.
 * An answer of "Undisclosed" or "Other" is blank, because the portal drops those when it loads attendees.
 */
export const DELEGATE_DETAIL_COLUMNS: CsvColumn<DelegateDetailExportRow>[] = [
    { header: "Delegate", value: (r) => r.delegate.name },
    { header: "Title", value: (r) => r.delegate.title },
    { header: "Seniority", value: (r) => seniorityCell(r.delegate) },
    { header: "Company", value: (r) => r.delegate.company },
    { header: "Email", value: (r) => r.delegate.email },
    { header: "Phone", value: (r) => r.delegate.phone },
    { header: "Not Registered", value: (r) => !!r.delegate.cventCancelled },
    { header: "Networking Profile Complete", value: (r) => !!r.delegate.networkingProfileComplete },
    { header: "Conference Only", value: (r) => !!r.delegate.conferenceOnly },
    { header: "Company Size", value: (r) => r.delegate.profile.companySize },
    { header: "Annual Revenue", value: (r) => r.delegate.profile.annualRevenue },
    { header: "Industry", value: (r) => listCell(r.delegate.profile.industrySectors) },
    { header: "Budget Responsibility", value: (r) => r.delegate.profile.budgetaryResponsibility },
    { header: "Current Focus Topics", value: (r) => listCell(r.delegate.profile.interestAreas) },
    { header: "Transformation Stage", value: (r) => r.delegate.profile.transformationStage },
    { header: "Systems And Platforms", value: (r) => listCell(r.delegate.profile.systemsAndPlatforms) },
    { header: "One-to-One Interests", value: (r) => listCell(r.delegate.profile.meetingInterests) },
    { header: "Initiative To Fund", value: (r) => r.delegate.profile.priorityInitiative },
    { header: "Sponsors Requested", value: (r) => listCell(r.requestedSponsors) },
    { header: "Delegate ID", value: (r) => r.delegate.salesforceId },
    { header: "Account ID", value: (r) => r.delegate.accountId },
];

/**
 * Columns of the scheduled sponsor meetings download.
 *
 * @param {string} timeZone - The event's IANA timezone.
 * @returns {CsvColumn<SponsorMeetingExportRow>[]} The columns.
 */
export function sponsorMeetingColumns(timeZone: string): CsvColumn<SponsorMeetingExportRow>[] {
    return [
        { header: "Sponsor", value: (r) => r.sponsorCompany },
        { header: "Sponsor Account ID", value: (r) => r.sponsorAccountId },
        ...placeColumns(timeZone),
        { header: "Delegate", value: (r) => r.delegateName },
        { header: "Delegate Title", value: (r) => r.delegateTitle },
        { header: "Delegate Company", value: (r) => r.delegateCompany },
        { header: "Delegate Email", value: (r) => r.delegateEmail },
        { header: "Delegate ID", value: (r) => r.delegateId },
        { header: "Delegate Not Registered", value: (r) => r.delegateNotRegistered },
        { header: "Match Kind", value: (r) => r.matchKind },
        { header: "Mutual", value: (r) => r.mutual },
        { header: "Interest Level", value: (r) => r.rank },
        { header: "Source", value: (r) => r.source },
        { header: "Cvent Sync", value: (r) => r.syncStatus },
        { header: "Cvent Appointment ID", value: (r) => r.cventAppointmentId },
        { header: "Meeting ID", value: (r) => r.meetingId },
    ];
}

/**
 * Columns of the scheduled delegate meetings download.
 *
 * @param {string} timeZone - The event's IANA timezone.
 * @returns {CsvColumn<DelegateMeetingExportRow>[]} The columns.
 */
export function delegateMeetingColumns(timeZone: string): CsvColumn<DelegateMeetingExportRow>[] {
    return [
        ...placeColumns(timeZone),
        { header: "Host", value: (r) => r.host?.name ?? r.hostId },
        { header: "Host Title", value: (r) => r.host?.title },
        { header: "Host Seniority", value: (r) => seniorityCell(r.host) },
        { header: "Host Company", value: (r) => r.host?.company },
        { header: "Host Email", value: (r) => r.host?.email },
        { header: "Host ID", value: (r) => r.hostId },
        { header: "Guest", value: (r) => r.guest?.name ?? r.guestId },
        { header: "Guest Title", value: (r) => r.guest?.title },
        { header: "Guest Seniority", value: (r) => seniorityCell(r.guest) },
        { header: "Guest Company", value: (r) => r.guest?.company },
        { header: "Guest Email", value: (r) => r.guest?.email },
        { header: "Guest ID", value: (r) => r.guestId },
        { header: "Match Score", value: (r) => r.score },
        { header: "Weak Match", value: (r) => r.weak },
        { header: "Match Reason", value: (r) => r.reason },
        { header: "Source", value: (r) => r.source },
        { header: "Cvent Sync", value: (r) => r.syncStatus },
        { header: "Cvent Appointment ID", value: (r) => r.cventAppointmentId },
        { header: "Meeting ID", value: (r) => r.meetingId },
    ];
}

/**
 * Columns of the roundtables download.
 *
 * @param {string} timeZone - The event's IANA timezone.
 * @returns {CsvColumn<RoundtableExportRow>[]} The columns.
 */
export function roundtableColumns(timeZone: string): CsvColumn<RoundtableExportRow>[] {
    return [
        ...placeColumns(timeZone),
        { header: "Theme", value: (r) => r.theme },
        { header: "Role", value: (r) => r.role },
        { header: "Position", value: (r) => r.position },
        { header: "Delegate", value: (r) => r.delegate?.name ?? r.delegateId },
        { header: "Delegate Title", value: (r) => r.delegate?.title },
        { header: "Delegate Company", value: (r) => r.delegate?.company },
        { header: "Delegate Email", value: (r) => r.delegate?.email },
        { header: "Delegate ID", value: (r) => r.delegateId },
        { header: "Match Score", value: (r) => r.score },
        { header: "Match Reason", value: (r) => r.reason },
        { header: "Cvent Sync", value: (r) => r.syncStatus },
        { header: "Cvent Appointment ID", value: (r) => r.cventAppointmentId },
        { header: "Roundtable ID", value: (r) => r.roundtableId },
    ];
}
