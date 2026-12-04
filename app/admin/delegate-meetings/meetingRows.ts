import type { Attendee } from "@/types";
import type { MeetingSource, ScheduledMeetingRow } from "@/lib/db/schema";
import type { CventExistingAppointment } from "@/lib/cvent/client";
import type { MatchingContext } from "@/lib/matching/data";
import { getSyncStatus, type SyncStatus } from "@/lib/cvent/syncStatus";
import { sponsorCompaniesByAccountId } from "@/lib/attendees/companies";
import { startMs } from "@/lib/matching/d2d";
import { buildAnswerScales } from "@/lib/matching/questions";
import { explainMatch, scorePair } from "@/lib/matching/score";
import type { DelegateMeetingRow } from "./[delegateId]/actions";

// ---------------------------------------------------------------------------
// Builds the rows of the delegate meeting tables from an event's matching data.
//
// Pulled out of getDelegateMeetingDetail so the delegate page and the CSV
// downloads build their rows the same way.
// Pure, so it can be tested without the database or Cvent.
// ---------------------------------------------------------------------------

/** One D2D meeting in the event-wide list. Each meeting appears once. */
export type D2DMeetingRow = {
    id: string;
    /** The delegate on the A side, who hosts in Cvent. The first known delegate for an appointment only in Cvent. */
    delegateAName: string;
    delegateACompany: string;
    /** The delegate on the B side. Every other known delegate for an appointment only in Cvent. */
    delegateBName: string;
    delegateBCompany: string;
    /** What the two share, for a portal D2D meeting with both delegates known. Empty otherwise. */
    shared: string;
    startTime: string | null;
    location: string | null;
    syncStatus: SyncStatus;
    source: MeetingSource;
};

/**
 * Indexes the event's Cvent appointments by id.
 *
 * @param {MatchingContext} ctx - The event's matching data.
 * @returns {Map<string, CventExistingAppointment>} The appointments by id.
 */
function appointmentsById(ctx: MatchingContext): Map<string, CventExistingAppointment> {
    return new Map((ctx.appointments ?? []).filter((a) => a.id).map((a) => [a.id!, a]));
}

/**
 * Resolves a stored meeting's time, location and sync state.
 *
 * @param {MatchingContext} ctx - The event's matching data.
 * @param {ScheduledMeetingRow} r - The meeting.
 * @param {Map<string, CventExistingAppointment>} appointmentById - The event's Cvent appointments by id.
 * @returns The fields every meeting row shares.
 */
function meetingBase(
    ctx: MatchingContext,
    r: ScheduledMeetingRow,
    appointmentById: Map<string, CventExistingAppointment>,
) {
    const { locationById } = ctx.scheduleData;
    const timeslotById = ctx.slotById;
    const ts = timeslotById.get(r.timeslotId);
    // A pushed meeting's slot can be missing from Cvent's list, so fall back to its appointment.
    const appt = r.cventAppointmentId ? appointmentById.get(r.cventAppointmentId) : undefined;
    return {
        id: r.id,
        timeslotId: r.timeslotId,
        startTime: ts?.startTime ?? appt?.startTime ?? null,
        endTime: ts?.endTime ?? null,
        location: (r.locationId ? locationById.get(r.locationId)?.name : undefined) ?? appt?.locationName ?? null,
        syncStatus: getSyncStatus(r),
        source: r.source as MeetingSource,
    };
}

/**
 * Sorts rows by start time. Rows with no start time go last.
 *
 * @param {{ startTime: string | null }} a - One row.
 * @param {{ startTime: string | null }} b - The other row.
 * @returns {number} The sort order.
 */
function byStartTime(a: { startTime: string | null }, b: { startTime: string | null }): number {
    if (!a.startTime) return 1;
    if (!b.startTime) return -1;
    return startMs(a.startTime) - startMs(b.startTime);
}

/**
 * Builds one delegate's meeting rows, D2D and S2D, sorted by start time.
 * Appointments only in Cvent that the delegate is in are added read-only.
 *
 * @param {MatchingContext} ctx - The event's matching data.
 * @param {Attendee} me - The delegate.
 * @returns {DelegateMeetingRow[]} The rows.
 */
export function buildDelegateMeetingRows(ctx: MatchingContext, me: Attendee): DelegateMeetingRow[] {
    const byId = new Map(ctx.attendees.map((a) => [a.salesforceId, a]));
    const companies = sponsorCompaniesByAccountId(ctx.attendees);
    const appointmentById = appointmentsById(ctx);
    const scales = buildAnswerScales(ctx.attendees.filter((a) => a.role === "delegate").map((a) => a.profile));

    const meetings: DelegateMeetingRow[] = [];
    for (const r of ctx.rows) {
        const isD2D = r.kind === "delegate_delegate";
        const mine = isD2D ? r.attendeeA === me.salesforceId || r.attendeeB === me.salesforceId : r.attendeeB === me.salesforceId;
        if (!mine) continue;
        const base = meetingBase(ctx, r, appointmentById);
        if (isD2D) {
            const other = byId.get(r.attendeeA === me.salesforceId ? r.attendeeB : r.attendeeA);
            const score = other ? scorePair(me.profile, other.profile, ctx.settings.d2d.questions, scales) : null;
            meetings.push({
                ...base,
                kind: "d2d",
                otherName: other?.name ?? (r.attendeeA === me.salesforceId ? r.attendeeB : r.attendeeA),
                otherCompany: other?.company ?? "",
                otherCancelled: !!other?.cventCancelled,
                isHost: r.attendeeA === me.salesforceId,
                shared: score ? explainMatch(score.shared) : "",
                score: score?.score ?? null,
                weak: !!score && score.score < ctx.settings.d2d.minScore,
                readOnly: false,
            });
        } else {
            const company = companies.get(r.attendeeA);
            meetings.push({
                ...base,
                kind: "s2d",
                otherName: company?.name ?? r.attendeeA,
                otherCompany: "Sponsor",
                otherCancelled: false,
                isHost: null,
                shared: "",
                score: null,
                weak: false,
                readOnly: true,
            });
        }
    }

    // Appointments only in Cvent that this delegate is in. They count, but can only be changed in Cvent.
    for (const c of ctx.cventOnly) {
        if (!c.delegateIds.includes(me.salesforceId)) continue;
        const others = c.appointment.participantContactIds
            .map((id) => ctx.attendees.find((a) => a.cventContactId === id))
            .filter((a): a is NonNullable<typeof a> => !!a && a.salesforceId !== me.salesforceId);
        meetings.push({
            id: `cvent-${c.appointment.id ?? c.appointment.startTime}`,
            kind: c.hasSponsor ? "s2d" : "d2d",
            otherName: others.map((a) => a.name).join(", ") || "No one the portal knows",
            otherCompany: [...new Set(others.map((a) => a.company))].join(", "),
            otherCancelled: false,
            isHost: null,
            shared: "",
            score: null,
            weak: false,
            timeslotId: "",
            startTime: c.appointment.startTime,
            endTime: null,
            location: c.appointment.locationName,
            syncStatus: "synced",
            source: "cvent",
            readOnly: true,
        });
    }

    meetings.sort(byStartTime);
    return meetings;
}

/**
 * Builds every D2D meeting for the event, each once rather than once per delegate.
 * D2D appointments only in Cvent are included, read from the appointments with no sponsor in them.
 * Rows are sorted by start time, then by the A side's name.
 *
 * @param {MatchingContext} ctx - The event's matching data.
 * @returns {D2DMeetingRow[]} The rows.
 */
export function buildAllD2DMeetingRows(ctx: MatchingContext): D2DMeetingRow[] {
    const byId = new Map(ctx.attendees.map((a) => [a.salesforceId, a]));
    const appointmentById = appointmentsById(ctx);
    const scales = buildAnswerScales(ctx.attendees.filter((a) => a.role === "delegate").map((a) => a.profile));

    const rows: D2DMeetingRow[] = [];
    for (const r of ctx.rows) {
        if (r.kind !== "delegate_delegate") continue;
        const base = meetingBase(ctx, r, appointmentById);
        const a = byId.get(r.attendeeA);
        const b = byId.get(r.attendeeB);
        const score = a && b ? scorePair(a.profile, b.profile, ctx.settings.d2d.questions, scales) : null;
        rows.push({
            id: base.id,
            delegateAName: a?.name ?? r.attendeeA,
            delegateACompany: a?.company ?? "",
            delegateBName: b?.name ?? r.attendeeB,
            delegateBCompany: b?.company ?? "",
            shared: score ? explainMatch(score.shared) : "",
            startTime: base.startTime,
            location: base.location,
            syncStatus: base.syncStatus,
            source: base.source,
        });
    }

    // D2D appointments only in Cvent. A sponsor rep in it makes it an S2D meeting, which the sponsor pages list.
    for (const c of ctx.cventOnly) {
        if (c.hasSponsor) continue;
        const [first, ...rest] = c.delegateIds.map((id) => byId.get(id)).filter((a): a is Attendee => !!a);
        rows.push({
            id: `cvent-${c.appointment.id ?? c.appointment.startTime}`,
            delegateAName: first?.name ?? "",
            delegateACompany: first?.company ?? "",
            delegateBName: rest.map((a) => a.name).join(", "),
            delegateBCompany: [...new Set(rest.map((a) => a.company))].join(", "),
            shared: "",
            startTime: c.appointment.startTime,
            location: c.appointment.locationName,
            syncStatus: "synced",
            source: "cvent",
        });
    }

    // Rows with no start time go last. Two of them compare as NaN, which falls through to the name.
    /**
     * A row's start in milliseconds, or Infinity when it has no start time.
     *
     * @param {D2DMeetingRow} r - The row.
     * @returns {number} The start.
     */
    const startOf = (r: D2DMeetingRow): number => (r.startTime ? startMs(r.startTime) : Infinity);
    return rows.sort((x, y) => startOf(x) - startOf(y) || x.delegateAName.localeCompare(y.delegateAName));
}
