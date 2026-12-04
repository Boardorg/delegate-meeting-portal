"use server";

import { and, eq, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db/client";
import { scheduledMeetings, type MeetingSource } from "@/lib/db/schema";
import { cancelAppointment } from "@/lib/cvent/client";
import { needsSync, pushDelegateMeetingRows } from "@/lib/cvent/push";
import {
    buildSyncReport,
    isAppointmentAlreadyGone,
    parseCventError,
    type SyncReport,
} from "@/lib/cvent/syncReport";
import type { SyncStatus } from "@/lib/cvent/syncStatus";
import { contextReads, type CventReads } from "@/lib/cvent/reads";
import { loadMatchingContext, type MatchingContext } from "@/lib/matching/data";
import { d2dExclusion, startMs, totalMeetingCap, type D2DExclusion } from "@/lib/matching/d2d";
import { seatedDelegateIds } from "@/lib/matching/delegateMeetings";
import { buildDelegateMeetingRows } from "../meetingRows";
import {
    bookedIntervals,
    buildSlotOptions,
    overlapsBooked,
    slotOptionFromTimeslot,
    sortSlotOptions,
    type BookedInterval,
    type SlotOption,
} from "@/lib/scheduling/slotOptions";

// ---------------------------------------------------------------------------
// Server actions for /admin/delegate-meetings/[delegateId], one delegate's meetings.
//
// They mirror the per-sponsor actions in app/admin/meetings/[sponsorId]/actions.ts.
// Admins can move a D2D meeting to another D2D slot, remove it, or push it.
// They can't pair two delegates by hand in this version.
// S2D meetings and appointments only in Cvent are shown read-only for context.
// ---------------------------------------------------------------------------

/** One row in a delegate's meeting table. */
export type DelegateMeetingRow = {
    id: string;
    /** D2D meetings can be changed here. S2D meetings are shown for context only. */
    kind: "d2d" | "s2d";
    /** The other delegate on a D2D meeting, or the sponsor company on an S2D meeting. */
    otherName: string;
    otherCompany: string;
    /** True when the other delegate isn't registered in Cvent, such as cancelled or never registered. */
    otherCancelled: boolean;
    /** True when this delegate hosts the D2D meeting in Cvent. Null for S2D and Cvent-only rows. */
    isHost: boolean | null;
    /** What the two share, for a D2D meeting. Empty otherwise. */
    shared: string;
    /** The pair's match score, for a portal D2D meeting. Null otherwise. */
    score: number | null;
    /** True when the score is below the event's minimum. */
    weak: boolean;
    timeslotId: string;
    startTime: string | null;
    endTime: string | null;
    location: string | null;
    syncStatus: SyncStatus;
    source: MeetingSource;
    /** True for S2D meetings and appointments only in Cvent. They can't be changed here. */
    readOnly: boolean;
};

/** One delegate's header details. */
export type DelegateDetail = {
    delegateId: string;
    name: string;
    title: string;
    company: string;
    s2dCount: number;
    d2dCount: number;
    /** The most D2D meetings they may have, their total cap minus their S2D meetings. */
    d2dCap: number;
    /** Why they can't be matched for D2D. Null when they can. */
    exclusion: D2DExclusion | null;
};

/** The result of a save or remove from the delegate page. */
export type DelegateMeetingResult = { ok: true } | { ok: false; error: string };

/** One delegate's details and meetings, as the page shows them. */
export type DelegateMeetingDetail = {
    delegate: DelegateDetail;
    meetings: DelegateMeetingRow[];
    timezone: string;
};

/**
 * Loads one delegate's details and meetings for an event.
 * Returns null when the id isn't a known delegate, which the page turns into a 404.
 * When a Cvent read fails, the page shows what it has anyway.
 *
 * @param {{ delegateId: string; eventCode: string }} params - The delegate and event.
 * @returns {Promise<DelegateMeetingDetail | null>} The details, or null for an unknown delegate.
 */
export async function getDelegateMeetingDetail(params: {
    delegateId: string;
    eventCode: string;
}): Promise<DelegateMeetingDetail | null> {
    return (await loadDelegateMeetingDetail(params)).detail;
}

/**
 * Loads the same details as getDelegateMeetingDetail, and says which Cvent reads succeeded.
 * The download refuses when any failed, since the rows would be incomplete.
 * That includes a null detail, because a failed attendee lookup leaves every delegate unknown.
 *
 * @param {{ delegateId: string; eventCode: string }} params - The delegate and event.
 * @returns {Promise<{ detail: DelegateMeetingDetail | null; reads: CventReads }>} The details or null, and which reads succeeded.
 */
export async function loadDelegateMeetingDetail(params: {
    delegateId: string;
    eventCode: string;
}): Promise<{ detail: DelegateMeetingDetail | null; reads: CventReads }> {
    const ctx = await loadMatchingContext(params.eventCode);
    const reads = contextReads(ctx);
    const me = ctx.attendees.find((a) => a.salesforceId === params.delegateId && a.role === "delegate");
    if (!me) return { detail: null, reads };

    // The rows are built in ../meetingRows.ts, which the CSV downloads share.
    const meetings = buildDelegateMeetingRows(ctx, me);

    const counts = ctx.counts.get(me.salesforceId) ?? { s2d: 0, d2d: 0 };
    return {
        detail: {
            delegate: {
                delegateId: me.salesforceId,
                name: me.name,
                title: me.title,
                company: me.company,
                s2dCount: counts.s2d,
                d2dCount: counts.d2d,
                d2dCap: Math.max(0, totalMeetingCap(counts.s2d, ctx.settings.d2d) - counts.s2d),
                exclusion:
                    d2dExclusion(me) ??
                    (seatedDelegateIds(ctx.seatRows).has(me.salesforceId) ? "seated_at_roundtable" : null),
            },
            meetings,
            timezone: ctx.scheduleData.timezone,
        },
        reads,
    };
}

/**
 * The times a party is busy, from portal meetings other than one, their roundtable seat, and Cvent appointments.
 * Cvent appointments carry no end time, so each blocks the instant it starts.
 *
 * @param {MatchingContext} ctx - The event's matching data.
 * @param {string} partyId - The delegate's Salesforce id.
 * @param {string} exceptMeetingId - The meeting being moved, which doesn't count.
 * @returns {BookedInterval[]} The busy spans.
 */
function busyIntervals(ctx: MatchingContext, partyId: string, exceptMeetingId: string): BookedInterval[] {
    const out = bookedIntervals(
        ctx.rows.filter((r) => r.id !== exceptMeetingId),
        partyId,
        ctx.slotById,
    );
    const me = ctx.attendees.find((a) => a.salesforceId === partyId);
    const moving = ctx.rows.find((r) => r.id === exceptMeetingId);
    for (const appt of ctx.appointments ?? []) {
        if (!me?.cventContactId || !appt.participantContactIds.includes(me.cventContactId)) continue;
        // The moving meeting's own appointment doesn't block it.
        if (moving?.cventAppointmentId && appt.id === moving.cventAppointmentId) continue;
        const ms = startMs(appt.startTime);
        out.push({ start: ms, end: ms + 1 });
    }
    // A roundtable seat is a meeting at the table's whole slot.
    const slotByTable = new Map(ctx.roundtableRows.map((r) => [r.id, r.timeslotId]));
    for (const seat of ctx.seatRows) {
        if (seat.delegateId !== partyId || seat.role !== "seated") continue;
        const ts = ctx.slotById.get(slotByTable.get(seat.roundtableId) ?? "");
        if (ts) out.push({ start: startMs(ts.startTime), end: startMs(ts.endTime) });
    }
    return out;
}

/**
 * Returns the D2D slots a meeting can move to, and its current slot.
 * Only delegate_delegate slots where both delegates are free are offered.
 * The current slot is always included so the admin can save without changing the time.
 *
 * @param {{ meetingId: string; eventCode: string }} params - The meeting and event.
 * @returns {Promise<{ current: SlotOption | null; options: SlotOption[] }>} The options.
 */
export async function getD2DSlotOptions(params: {
    meetingId: string;
    eventCode: string;
}): Promise<{ current: SlotOption | null; options: SlotOption[] }> {
    const ctx = await loadMatchingContext(params.eventCode);
    const meeting = ctx.rows.find((r) => r.id === params.meetingId && r.kind === "delegate_delegate");
    if (!meeting) return { current: null, options: [] };
    const { timeslots, locationById } = ctx.scheduleData;

    const options = buildSlotOptions(
        timeslots.filter((t) => t.kind === "delegate_delegate"),
        locationById,
        busyIntervals(ctx, meeting.attendeeA, meeting.id),
        busyIntervals(ctx, meeting.attendeeB, meeting.id),
    );
    const currentTs = ctx.slotById.get(meeting.timeslotId);
    const current = currentTs ? slotOptionFromTimeslot(currentTs, locationById) : null;
    if (current && !options.some((o) => o.timeslotId === current.timeslotId)) {
        return { current, options: sortSlotOptions([...options, current]) };
    }
    return { current, options };
}

/**
 * Moves a D2D meeting to another D2D slot, at that slot's location, and marks it modified.
 * The slot must be a delegate_delegate slot where both delegates are free.
 * Choosing the meeting's own slot succeeds without saving anything.
 *
 * @param {{ id: string; eventCode: string; timeslotId: string }} params - The meeting, event and new slot.
 * @returns {Promise<DelegateMeetingResult>} Success, or why nothing was saved.
 */
export async function moveD2DMeeting(params: {
    id: string;
    eventCode: string;
    timeslotId: string;
}): Promise<DelegateMeetingResult> {
    const ctx = await loadMatchingContext(params.eventCode);
    const meeting = ctx.rows.find(
        (r) => r.id === params.id && r.kind === "delegate_delegate" && r.source === "portal",
    );
    if (!meeting) return { ok: false, error: "Error: meeting not found" };
    // Keeping the meeting in its own slot changes nothing.
    // That slot can be missing from Cvent's list once it is booked, so this comes before the list check.
    // Saving it would also mark the meeting Modified for no change.
    if (params.timeslotId === meeting.timeslotId) return { ok: true };
    const slot = ctx.scheduleData.timeslotById.get(params.timeslotId);
    if (!slot) return { ok: false, error: "Error: that time slot isn't in Cvent any more" };
    if (slot.kind !== "delegate_delegate") {
        return { ok: false, error: "Error: D2D meetings can only use Delegate to Delegate slots" };
    }
    for (const party of [meeting.attendeeA, meeting.attendeeB]) {
        if (overlapsBooked(slot, busyIntervals(ctx, party, meeting.id))) {
            const name = ctx.attendees.find((a) => a.salesforceId === party)?.name ?? party;
            return { ok: false, error: `Error: ${name} already has a meeting at that time` };
        }
    }

    await db
        .update(scheduledMeetings)
        .set({
            timeslotId: slot.id,
            day: slot.day,
            locationId: slot.locationId,
            lastModifiedAt: new Date(),
        })
        .where(and(eq(scheduledMeetings.id, meeting.id), eq(scheduledMeetings.kind, "delegate_delegate")));
    revalidatePath("/admin/delegate-meetings", "layout");
    return { ok: true };
}

/**
 * Removes a D2D meeting.
 * A pushed meeting's Cvent appointment is cancelled first, with notifications suppressed when CVENT_SUPPRESS_NOTIFICATIONS is set.
 * When the cancel fails the meeting is kept, so Cvent isn't left with an appointment the portal forgot.
 * An appointment already gone in Cvent doesn't stop the removal.
 *
 * @param {{ id: string }} params - The meeting.
 * @returns {Promise<DelegateMeetingResult>} Success, or why nothing was removed.
 */
export async function removeD2DMeeting(params: { id: string }): Promise<DelegateMeetingResult> {
    const [row] = await db
        .select()
        .from(scheduledMeetings)
        .where(
            and(
                eq(scheduledMeetings.id, params.id),
                eq(scheduledMeetings.source, "portal"),
                eq(scheduledMeetings.kind, "delegate_delegate"),
            ),
        )
        .limit(1);
    if (!row) return { ok: false, error: "Error: meeting not found" };

    if (row.cventAppointmentId) {
        try {
            await cancelAppointment(row.eventCode, row.cventAppointmentId);
        } catch (err) {
            if (!isAppointmentAlreadyGone(err)) {
                const message =
                    parseCventError((err as { body?: string }).body).message ??
                    (err instanceof Error ? err.message : String(err));
                return { ok: false, error: `Error: Cvent didn't cancel the appointment, so the meeting was kept. ${message}` };
            }
        }
    }

    await db.delete(scheduledMeetings).where(eq(scheduledMeetings.id, row.id));
    revalidatePath("/admin/delegate-meetings", "layout");
    return { ok: true };
}

/**
 * Pushes one D2D meeting to Cvent and returns a one-meeting sync report.
 *
 * @param {{ id: string; eventCode: string }} params - The meeting and event.
 * @returns {Promise<SyncReport>} The push report.
 */
export async function pushD2DMeeting(params: { id: string; eventCode: string }): Promise<SyncReport> {
    const rows = await db
        .select()
        .from(scheduledMeetings)
        .where(
            and(
                eq(scheduledMeetings.id, params.id),
                eq(scheduledMeetings.source, "portal"),
                eq(scheduledMeetings.kind, "delegate_delegate"),
            ),
        );
    const summary = await pushDelegateMeetingRows(params.eventCode, rows);
    revalidatePath("/admin/delegate-meetings", "layout");
    return buildSyncReport({
        eventCode: params.eventCode,
        generatedAt: new Date().toISOString(),
        totalPortalMeetings: rows.length,
        alreadySynced: 0,
        results: summary.results,
    });
}

/**
 * Pushes every D2D meeting of one delegate that is not pushed or was changed since its last push.
 *
 * @param {{ delegateId: string; eventCode: string }} params - The delegate and event.
 * @returns {Promise<SyncReport>} The push report.
 */
export async function pushAllForDelegate(params: { delegateId: string; eventCode: string }): Promise<SyncReport> {
    const rows = await db
        .select()
        .from(scheduledMeetings)
        .where(
            and(
                eq(scheduledMeetings.eventCode, params.eventCode),
                eq(scheduledMeetings.source, "portal"),
                eq(scheduledMeetings.kind, "delegate_delegate"),
                or(
                    eq(scheduledMeetings.attendeeA, params.delegateId),
                    eq(scheduledMeetings.attendeeB, params.delegateId),
                ),
            ),
        );
    const toPush = rows.filter(needsSync);
    const summary = await pushDelegateMeetingRows(params.eventCode, toPush);
    revalidatePath("/admin/delegate-meetings", "layout");
    return buildSyncReport({
        eventCode: params.eventCode,
        generatedAt: new Date().toISOString(),
        totalPortalMeetings: rows.length,
        alreadySynced: rows.length - toPush.length,
        results: summary.results,
    });
}
