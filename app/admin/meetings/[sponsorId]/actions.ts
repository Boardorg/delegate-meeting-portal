"use server";

import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db/client";
import {
    meetingRequests,
    scheduledMeetings,
} from "@/lib/db/schema";
import { loadAttendees, loadAttendeesWithStatus } from "@/lib/attendees/loader";
import { scheduleWasRead, type CventReads } from "@/lib/cvent/reads";
import { sponsorCompaniesByAccountId } from "@/lib/attendees/companies";
import { loadEventScheduleData } from "@/lib/cvent/mapper";
import { pushMeetingRows, needsSync, loadStoredSlots } from "@/lib/cvent/push";
import { buildSyncReport, type SyncReport } from "@/lib/cvent/syncReport";
import {
    cancelAppointment,
    getAppointmentsByEvent,
    getEventAppointments,
} from "@/lib/cvent/client";
import type { SyncStatus } from "@/lib/cvent/syncStatus";
import {
    buildAllSponsorMeetingRows,
    buildCompanyMeetingRows,
    type SponsorMeetingRow,
} from "./meetingRows";
import { companyMaximumMeetings } from "@/lib/attendees/caps";
import type { MeetingMatchKind, MeetingSource } from "@/lib/db/schema";
import {
    bookedIntervals,
    buildSlotOptions,
    isOtherCompanysBooth,
    slotOptionFromTimeslot,
    sortSlotOptions,
    sponsorBoothFilter,
    type SlotOption,
    type SponsorBoothFilter,
} from "@/lib/scheduling/slotOptions";
import { loadCompanyBooths } from "@/lib/scheduling/boothData";
import type { EventScheduleData } from "@/lib/cvent/mapper";
import type { SponsorDetail } from "@/types";

// ---------------------------------------------------------------------------
// Server actions for /admin/meetings/[sponsorId] — the per-sponsor meeting
// detail page.
//
// getMeetingDetail is the primary read action: it loads the sponsor's profile
// and their scheduled meetings for the event, resolving delegate names from
// the attendee data source.
// ---------------------------------------------------------------------------


/** One row in the per-sponsor meeting table. */
export type MeetingRow = {
    id: string;
    delegateSalesforceId: string;
    delegateName: string;
    delegateCompany: string;
    /** True when the delegate isn't registered in Cvent, such as cancelled or never registered. Push skips these meetings. */
    delegateCancelled: boolean;
    matchKind: MeetingMatchKind;
    /**
     * Whether both parties asked for this pairing — the sponsor through the
     * portal and the delegate on the event's intake form. Read straight off the
     * stored row rather than inferred from `matchKind`, so the highlight tracks
     * what the engine actually recorded. Always false for admin-created rows.
     */
    mutual: boolean;
    rank: number | null;
    timeslotId: string;
    locationId: string | null;
    /** Resolved from the event's Cvent timeslot at read time. Null if the timeslot is unknown. */
    startTime: string | null;
    /** Resolved from the event's Cvent timeslot at read time. Null if the timeslot is unknown. */
    endTime: string | null;
    /** Resolved location name from the event's Cvent locations at read time. Null if unassigned/unknown. */
    location: string | null;
    syncStatus: SyncStatus;
    source: MeetingSource;
    cventAppointmentId: string | null;
};

/** The result of saving a meeting from the Edit or Create Meeting window. */
export type MeetingSaveResult = { ok: true } | { ok: false; error: string };

/**
 * Checks a meeting save against the sponsor booths.
 * A sponsor's meeting may not go in another company's booth, even when the window is bypassed.
 * Both the chosen location and the slot's own location are checked.
 * When the booths can't be loaded the save is refused, so a meeting can't slip into another booth.
 * That includes an attendee or Cvent load that fails or comes back empty, and a sponsor missing from the booths.
 * A failed load is returned as the refusal, never thrown.
 *
 * @param {{ eventCode: string; sponsorId: string; timeslotId: string; locationId: string | null }} params - The save.
 * @returns {Promise<string | null>} Why the save is refused, or null when it may go ahead.
 */
async function otherBoothRefusal(params: {
    eventCode: string;
    sponsorId: string;
    timeslotId: string;
    locationId: string | null;
}): Promise<string | null> {
    const unchecked =
        "Error: the portal couldn't check the sponsor booths, so nothing was saved. Try again in a few minutes.";
    let attendees: Awaited<ReturnType<typeof loadAttendees>>;
    let scheduleData: Awaited<ReturnType<typeof loadEventScheduleData>>;
    try {
        [attendees, scheduleData] = await Promise.all([
            loadAttendees(false, params.eventCode),
            loadEventScheduleData(params.eventCode),
        ]);
    } catch (err) {
        console.warn(
            `otherBoothRefusal: could not load attendees or Cvent data for "${params.eventCode}". ` +
                `${err instanceof Error ? err.message : String(err)}`,
        );
        return unchecked;
    }

    // Cvent returns no locations when it is down, and no attendees when its attendee lookup fails.
    // Either would leave the booths empty, so nothing could be refused.
    if (scheduleData.locations.length === 0) return unchecked;
    const booths = await loadCompanyBooths(
        params.eventCode,
        attendees,
        scheduleData.locations,
    );
    if (!booths.ok) return booths.error;
    if (!booths.booths.has(params.sponsorId)) return unchecked;
    const filter = sponsorBoothFilter(params.sponsorId, booths.booths);
    const slotLocationId =
        scheduleData.timeslotById.get(params.timeslotId)?.locationId ?? null;
    for (const locationId of [params.locationId, slotLocationId]) {
        if (isOtherCompanysBooth({ locationId }, filter)) {
            const name = scheduleData.locationById.get(locationId!)?.name ?? "That location";
            return `Error: ${name} is another company's booth, so this meeting can't go there.`;
        }
    }
    return null;
}

/**
 * Builds the booth filter for a sponsor company's Edit and Create Meeting windows.
 * The sponsor's own booth slots come first, and other companies' booths are left out.
 * When the booth mapping can't be read, the filter is left off and every slot is offered, as before.
 *
 * @param {string} eventCode - The event.
 * @param {string} sponsorId - The sponsor company's Account id.
 * @param {EventScheduleData} scheduleData - The event's Cvent schedule data.
 * @returns {Promise<SponsorBoothFilter | undefined>} The filter, or undefined when the booths couldn't be loaded.
 */
async function boothFilterForSponsor(
    eventCode: string,
    sponsorId: string,
    scheduleData: EventScheduleData,
): Promise<SponsorBoothFilter | undefined> {
    const attendees = await loadAttendees(false, eventCode);
    const booths = await loadCompanyBooths(
        eventCode,
        attendees,
        scheduleData.locations,
    );
    return booths.ok ? sponsorBoothFilter(sponsorId, booths.booths) : undefined;
}

/**
 * Loads the sponsor profile and all of their scheduled meetings for one event,
 * with delegate names resolved from the attendee data source.
 *
 * Returns null when the sponsorId does not resolve to a known sponsor for
 * the event (triggers a 404 in the page component).
 *
 * The company's Cvent appointments that this database has no meeting for are added as read-only "cvent" rows.
 * They count toward the Scheduled number, as they do in a scheduler run.
 * When Cvent's appointments can't be read, those rows are left out.
 * That includes Cvent's full appointment list, and then pushed meetings take their time from the event's slots.
 * The page shows the rest anyway.
 *
 * @param {{ sponsorId: string; eventCode: string }} params
 * @returns {Promise<SponsorMeetingDetail | null>}
 */
export async function getMeetingDetail(params: {
    sponsorId: string;
    eventCode: string;
}): Promise<SponsorMeetingDetail | null> {
    return (await loadMeetingDetail(params)).detail;
}

/** One sponsor company's profile and meetings, as the page shows them. */
export type SponsorMeetingDetail = {
    sponsor: SponsorDetail;
    meetings: MeetingRow[];
    timezone: string;
};

/**
 * Loads the same details as getMeetingDetail, and says which Cvent reads succeeded.
 * The download refuses when any failed, since the rows would be incomplete.
 * That includes a null detail, because a failed attendee lookup leaves every sponsor unknown.
 *
 * @param {{ sponsorId: string; eventCode: string }} params - The company and event.
 * @returns {Promise<{ detail: SponsorMeetingDetail | null; reads: CventReads }>} The details or null, and which reads succeeded.
 */
export async function loadMeetingDetail(params: {
    sponsorId: string;
    eventCode: string;
}): Promise<{ detail: SponsorMeetingDetail | null; reads: CventReads }> {
    const [{ attendees, attendeesRead }, meetingRows, requestRows, scheduleData, appointments, activeAppointments] =
        await Promise.all([
            loadAttendeesWithStatus(false, params.eventCode),
            db
                .select()
                .from(scheduledMeetings)
                .where(
                    and(
                        eq(scheduledMeetings.eventCode, params.eventCode),
                        // The company is always the A side of a sponsor meeting.
                        eq(scheduledMeetings.attendeeA, params.sponsorId),
                    ),
                ),
            db
                .select({ id: meetingRequests.id })
                .from(meetingRequests)
                .where(
                    and(
                        eq(meetingRequests.eventCode, params.eventCode),
                        eq(meetingRequests.requesterId, params.sponsorId),
                    ),
                ),
            loadEventScheduleData(params.eventCode),
            // Every appointment, for each pushed meeting's time and location.
            // This is the same Cvent list as below, so the page loads without it the same way.
            getAppointmentsByEvent(params.eventCode).catch((err) => {
                console.warn(
                    `getMeetingDetail: could not load Cvent's appointment list for "${params.eventCode}". ` +
                        `${err instanceof Error ? err.message : String(err)}`,
                );
                return null;
            }),
            // The active appointments with their participants, for the ones this database has no meeting for.
            // The page still loads without them when Cvent can't be read.
            // Null says they couldn't be read, so the download can refuse.
            getEventAppointments(params.eventCode).catch((err) => {
                console.warn(
                    `getMeetingDetail: could not load Cvent appointments for "${params.eventCode}". ` +
                        `${err instanceof Error ? err.message : String(err)}`,
                );
                return null;
            }),
        ]);

    const reads: CventReads = {
        appointmentsRead: appointments !== null && activeAppointments !== null,
        attendeesRead,
        scheduleRead: scheduleWasRead(scheduleData),
    };

    // sponsorId is a company Account id; resolve the company (all its reps).
    const company = sponsorCompaniesByAccountId(attendees).get(
        params.sponsorId,
    );
    if (!company) return { detail: null, reads };
    // A representative rep supplies the base Attendee fields for SponsorDetail.
    const rep = company.reps[0];

    const max = companyMaximumMeetings(company);

    // The rows, including the company's Cvent appointments this database has no meeting for.
    // They are built in ./meetingRows.ts, which the "All scheduled" download shares.
    const { meetings, meetingRowCount, cventOnlyCount } = buildCompanyMeetingRows(
        {
            attendees,
            meetingRows,
            scheduleData,
            appointments: appointments ?? [],
            activeAppointments: activeAppointments ?? [],
        },
        company.accountId,
    );

    return {
        detail: {
            sponsor: {
                // Base Attendee fields come from a representative rep; company-level
                // fields (name/company/tier/accountId/reps) are overridden below.
                ...rep,
                name: company.name,
                company: company.name,
                accountId: company.accountId,
                reps: company.reps,
                sponsorTier: company.tier === "diamond" ? "diamond" : "standard",
                purchased: company.purchasedMeetings,
                bonus: company.bonusMeetings,
                maximum: max.maximum,
                maximumFromTier: max.source === "tier",
                requestCount: requestRows.length,
                // Appointments only in Cvent count too, the same as in a scheduler run.
                scheduledCount: meetingRowCount + cventOnlyCount,
            },
            meetings,
            timezone: scheduleData.timezone,
        },
        reads,
    };
}

/**
 * Loads every sponsor company's meeting rows for one event, for the "All scheduled" download.
 * The attendees, schedule data and Cvent appointments are loaded once for every company.
 * Each company's rows match its own page, including appointments only in Cvent.
 * Rows are sorted by company and then by start time.
 * When a Cvent read fails, reads says which, and the download refuses the rows.
 * Either of Cvent's appointment reads failing counts as the appointment list.
 *
 * @param {string} eventCode - The event.
 * @returns {Promise<{ rows: SponsorMeetingRow[]; timezone: string; reads: CventReads }>} The rows, the event's timezone, and which Cvent reads succeeded.
 */
export async function listAllSponsorMeetingRows(
    eventCode: string,
): Promise<{ rows: SponsorMeetingRow[]; timezone: string; reads: CventReads }> {
    const [{ attendees, attendeesRead }, meetingRows, scheduleData, appointments, activeAppointments] =
        await Promise.all([
            loadAttendeesWithStatus(false, eventCode),
            db
                .select()
                .from(scheduledMeetings)
                .where(eq(scheduledMeetings.eventCode, eventCode)),
            loadEventScheduleData(eventCode),
            // Null says Cvent couldn't be read, so the download can refuse.
            getAppointmentsByEvent(eventCode).catch((err) => {
                console.warn(
                    `listAllSponsorMeetingRows: could not load Cvent's appointment list for "${eventCode}". ` +
                        `${err instanceof Error ? err.message : String(err)}`,
                );
                return null;
            }),
            // Null says Cvent couldn't be read, so the download can refuse.
            getEventAppointments(eventCode).catch((err) => {
                console.warn(
                    `listAllSponsorMeetingRows: could not load Cvent appointments for "${eventCode}". ` +
                        `${err instanceof Error ? err.message : String(err)}`,
                );
                return null;
            }),
        ]);

    return {
        rows: buildAllSponsorMeetingRows({
            attendees,
            meetingRows,
            scheduleData,
            appointments: appointments ?? [],
            activeAppointments: activeAppointments ?? [],
        }),
        timezone: scheduleData.timezone,
        reads: {
            appointmentsRead: appointments !== null && activeAppointments !== null,
            attendeesRead,
            scheduleRead: scheduleWasRead(scheduleData),
        },
    };
}

/**
 * Returns the available timeslot options for a meeting edit and the meeting's
 * current assignment. Used to populate the Time Slot dropdown in the edit
 * modal — each option carries its own native location, so there's no separate
 * location picker to keep in sync.
 *
 * Timeslots whose time overlaps another meeting for either attendee are
 * excluded — including a different Cvent location at the same time — so an edit
 * can't move the meeting into a slot that double-books the requester or target.
 * The current meeting's own timeslot is always included so the admin can save
 * without changing the time.
 *
 * The sponsor's own booth slots come first, and slots at another company's booth are never offered.
 * That includes the current slot, when it is at another company's booth.
 *
 * @param {{ meetingId: string; eventCode: string }} params
 * @returns {Promise<{ current: SlotOption | null; options: SlotOption[] }>}
 */
export async function getSlotOptions(params: {
    meetingId: string;
    eventCode: string;
}): Promise<{
    current: SlotOption | null;
    options: SlotOption[];
}> {
    const [meetingRows, otherMeetings, scheduleData] = await Promise.all([
        db
            .select()
            .from(scheduledMeetings)
            .where(eq(scheduledMeetings.id, params.meetingId))
            .limit(1),
        db
            .select()
            .from(scheduledMeetings)
            .where(
                and(
                    eq(scheduledMeetings.eventCode, params.eventCode),
                    ne(scheduledMeetings.id, params.meetingId),
                ),
            ),
        loadEventScheduleData(params.eventCode),
    ]);

    const meeting = meetingRows[0];
    if (!meeting) return { current: null, options: [] };

    const { timeslots, locationById } = scheduleData;
    // Stored meetings' slots, for their busy time and the current slot.
    // A pushed meeting whose time Cvent no longer lists gets its slot from its Cvent appointment.
    // Only the two parties' meetings are sent, so Cvent's appointment list is read only when one of theirs needs it.
    const parties = [meeting.attendeeA, meeting.attendeeB];
    const partyMeetings = otherMeetings.filter((m) => parties.includes(m.attendeeA) || parties.includes(m.attendeeB));
    const timeslotById = await loadStoredSlots(params.eventCode, scheduleData, [meeting, ...partyMeetings]);

    // The company is always the A side of a sponsor meeting.
    const booth = await boothFilterForSponsor(
        params.eventCode,
        meeting.attendeeA,
        scheduleData,
    );

    const bookedA = bookedIntervals(
        otherMeetings,
        meeting.attendeeA,
        timeslotById,
    );
    const bookedB = bookedIntervals(
        otherMeetings,
        meeting.attendeeB,
        timeslotById,
    );
    const options = buildSlotOptions(
        timeslots,
        locationById,
        bookedA,
        bookedB,
        booth,
    );

    // The current timeslot, resolved for display. Always included so the admin
    // can save without changing the time even if it's otherwise filtered out.
    // Its appointment type is unknown when Cvent no longer lists the slot.
    const currentTs = timeslotById.get(meeting.timeslotId);
    const currentType = currentTs
        ? slotOptionFromTimeslot(currentTs, locationById, booth)
        : null;
    const current: SlotOption = {
        ...(currentType?.ownBooth !== undefined
            ? { ownBooth: currentType.ownBooth }
            : {}),
        timeslotId: meeting.timeslotId,
        day: currentTs?.day ?? (meeting.day as 1 | 2),
        startTime: currentTs?.startTime ?? "",
        endTime: currentTs?.endTime ?? "",
        locationId: meeting.locationId,
        locationName: meeting.locationId
            ? (locationById.get(meeting.locationId)?.name ?? null)
            : null,
        appointmentTypeId: currentType?.appointmentTypeId ?? null,
        appointmentTypeName: currentType?.appointmentTypeName ?? null,
        kind: currentType?.kind ?? null,
    };

    // Never offer another company's booth, even as the current slot.
    if (isOtherCompanysBooth({ locationId: meeting.locationId }, booth)) {
        return { current, options };
    }

    // Re-sort after adding the current slot, so it lands in its type's group.
    if (!options.some((o) => o.timeslotId === current.timeslotId)) {
        return { current, options: sortSlotOptions([...options, current]) };
    }

    return { current, options };
}

/**
 * Updates a portal meeting's timeslot and location assignment, recording the
 * edit time for sync status tracking. `day` comes from the chosen timeslot's
 * SlotOption so the stored day stays consistent with the timeslot.
 *
 * A slot at another company's booth is refused with an error, and nothing is saved.
 *
 * @param {{ id: string; timeslotId: string; day: 1 | 2; locationId: string | null }} params
 * @returns {Promise<MeetingSaveResult>} Success, or why nothing was saved.
 */
export async function editMeeting(params: {
    id: string;
    timeslotId: string;
    day: 1 | 2;
    locationId: string | null;
}): Promise<MeetingSaveResult> {
    // The meeting's event and company, to check the new slot against the booths.
    const [meeting] = await db
        .select({
            eventCode: scheduledMeetings.eventCode,
            attendeeA: scheduledMeetings.attendeeA,
        })
        .from(scheduledMeetings)
        .where(
            and(
                eq(scheduledMeetings.id, params.id),
                eq(scheduledMeetings.source, "portal"),
                // Only sponsor meetings. D2D meetings are changed from the Delegate Meetings pages.
                eq(scheduledMeetings.kind, "sponsor_delegate"),
            ),
        )
        .limit(1);
    if (!meeting) return { ok: false, error: "Error: meeting not found" };

    const refusal = await otherBoothRefusal({
        eventCode: meeting.eventCode,
        sponsorId: meeting.attendeeA,
        timeslotId: params.timeslotId,
        locationId: params.locationId,
    });
    if (refusal) return { ok: false, error: refusal };

    await db
        .update(scheduledMeetings)
        .set({
            timeslotId: params.timeslotId,
            day: params.day,
            locationId: params.locationId,
            lastModifiedAt: new Date(),
        })
        .where(
            and(
                eq(scheduledMeetings.id, params.id),
                eq(scheduledMeetings.source, "portal"),
                // Only sponsor meetings. D2D meetings are changed from the Delegate Meetings pages.
                eq(scheduledMeetings.kind, "sponsor_delegate"),
            ),
        );
    revalidatePath("/admin/meetings", "layout");
    return { ok: true };
}

/**
 * Deletes a portal meeting. The source guard prevents accidentally deleting
 * Cvent-native meetings, which are read-only in the portal.
 *
 * If the meeting was already pushed to Cvent, its appointment is cancelled
 * there first — otherwise Cvent is left with an orphaned appointment holding
 * this meeting's id as its `code`, and since Cvent never frees a `code` even
 * after cancellation, that id could never be reused by a future scheduler run
 * (it would fail to push with APPT_CODE_ALREADY_EXISTS). If the cancel call
 * fails, the DB row is left in place rather than deleted, so the meeting
 * doesn't silently become an untracked orphan.
 *
 * @param {{ id: string }} params
 */
export async function removeMeeting(params: { id: string }): Promise<void> {
    const [row] = await db
        .select({
            eventCode: scheduledMeetings.eventCode,
            cventAppointmentId: scheduledMeetings.cventAppointmentId,
        })
        .from(scheduledMeetings)
        .where(
            and(
                eq(scheduledMeetings.id, params.id),
                eq(scheduledMeetings.source, "portal"),
                // Only sponsor meetings. D2D meetings are changed from the Delegate Meetings pages.
                eq(scheduledMeetings.kind, "sponsor_delegate"),
            ),
        )
        .limit(1);

    if (row?.cventAppointmentId) {
        await cancelAppointment(row.eventCode, row.cventAppointmentId);
    }

    await db
        .delete(scheduledMeetings)
        .where(
            and(
                eq(scheduledMeetings.id, params.id),
                eq(scheduledMeetings.source, "portal"),
                // Only sponsor meetings. D2D meetings are changed from the Delegate Meetings pages.
                eq(scheduledMeetings.kind, "sponsor_delegate"),
            ),
        );
    revalidatePath("/admin/meetings", "layout");
}

/**
 * Pushes a single portal meeting to Cvent (create, or update if already synced)
 * and returns a sync report so the UI can render the same result panel as the
 * event-wide push. The meeting is always attempted, so "already synced" is 0.
 *
 * @param {{ id: string; eventCode: string }} params
 * @returns {Promise<SyncReport>} The push outcome as a (single-meeting) report.
 */
export async function pushMeeting(params: {
    id: string;
    eventCode: string;
}): Promise<SyncReport> {
    const rows = await db
        .select()
        .from(scheduledMeetings)
        .where(
            and(
                eq(scheduledMeetings.id, params.id),
                eq(scheduledMeetings.source, "portal"),
                // Only sponsor meetings. D2D meetings are changed from the Delegate Meetings pages.
                eq(scheduledMeetings.kind, "sponsor_delegate"),
            ),
        );

    // The company's other portal meetings decide the host split when two are at the same time.
    const companyRows = rows[0]
        ? await db
              .select()
              .from(scheduledMeetings)
              .where(
                  and(
                      eq(scheduledMeetings.eventCode, params.eventCode),
                      eq(scheduledMeetings.source, "portal"),
                      eq(scheduledMeetings.kind, "sponsor_delegate"),
                      eq(scheduledMeetings.attendeeA, rows[0].attendeeA),
                  ),
              )
        : rows;

    const summary = await pushMeetingRows(params.eventCode, rows, companyRows);
    revalidatePath("/admin/meetings", "layout");

    return buildSyncReport({
        eventCode: params.eventCode,
        generatedAt: new Date().toISOString(),
        totalPortalMeetings: rows.length,
        alreadySynced: 0,
        results: summary.results,
    });
}

/**
 * Pushes all un-synced portal meetings for a single sponsor to Cvent. Covers
 * both not-yet-pushed meetings (create) and meetings edited since their last
 * push (update), and returns a sync report scoped to that sponsor — so the UI
 * can render the same result panel as the event-wide push, including how many
 * of the sponsor's meetings were already synced.
 *
 * @param {{ sponsorId: string; eventCode: string }} params
 * @returns {Promise<SyncReport>} A DB-friendly summary of the sponsor's push.
 */
export async function pushAllForSponsor(params: {
    sponsorId: string;
    eventCode: string;
}): Promise<SyncReport> {
    // Load every portal meeting for this sponsor, then partition in memory so
    // the untouched (already-synced) ones are still counted in the report.
    const sponsorRows = await db
        .select()
        .from(scheduledMeetings)
        .where(
            and(
                eq(scheduledMeetings.eventCode, params.eventCode),
                eq(scheduledMeetings.source, "portal"),
                eq(scheduledMeetings.kind, "sponsor_delegate"),
                // The company (account id) is always the A side of its meetings.
                eq(scheduledMeetings.attendeeA, params.sponsorId),
            ),
        );

    const toPush = sponsorRows.filter(needsSync);
    const alreadySynced = sponsorRows.length - toPush.length;

    // Every one of the sponsor's portal meetings goes in, so the host split counts synced ones too.
    const summary = await pushMeetingRows(params.eventCode, toPush, sponsorRows);
    revalidatePath("/admin/meetings", "layout");

    return buildSyncReport({
        eventCode: params.eventCode,
        generatedAt: new Date().toISOString(),
        totalPortalMeetings: sponsorRows.length,
        alreadySynced,
        results: summary.results,
    });
}

/** One selectable delegate in the create meeting modal. */
export type DelegateOption = {
    salesforceId: string;
    name: string;
    company: string;
};

/**
 * Returns all delegates for an event, sorted by name. Used to populate the
 * delegate picker in the create meeting modal.
 *
 * @param {{ eventCode: string }} params
 * @returns {Promise<DelegateOption[]>}
 */
export async function listDelegates(params: {
    eventCode: string;
}): Promise<DelegateOption[]> {
    const attendees = await loadAttendees(false, params.eventCode);
    return attendees
        .filter((a) => a.role === "delegate" && a.salesforceId)
        .map((a) => ({
            salesforceId: a.salesforceId,
            name: a.name,
            company: a.company,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Returns the available timeslot options for a new sponsor-delegate meeting.
 * Timeslots already taken by either attendee's existing meetings are
 * excluded. Each option carries its own native location — there's no separate
 * location picker to keep in sync.
 * The sponsor's own booth slots come first, and slots at another company's booth are never offered.
 *
 * @param {{ sponsorId: string; delegateId: string; eventCode: string }} params
 * @returns {Promise<{ options: SlotOption[] }>}
 */
export async function getNewMeetingSlots(params: {
    sponsorId: string;
    delegateId: string;
    eventCode: string;
}): Promise<{ options: SlotOption[] }> {
    const [allMeetings, scheduleData] = await Promise.all([
        db
            .select()
            .from(scheduledMeetings)
            .where(eq(scheduledMeetings.eventCode, params.eventCode)),
        loadEventScheduleData(params.eventCode),
    ]);

    const { timeslots, locationById } = scheduleData;
    // Stored meetings' slots, for their busy time.
    // A pushed meeting whose time Cvent no longer lists gets its slot from its Cvent appointment.
    // Only the two parties' meetings are sent, so Cvent's appointment list is read only when one of theirs needs it.
    const parties = [params.sponsorId, params.delegateId];
    const partyMeetings = allMeetings.filter((m) => parties.includes(m.attendeeA) || parties.includes(m.attendeeB));
    const timeslotById = await loadStoredSlots(params.eventCode, scheduleData, partyMeetings);
    const bookedSponsor = bookedIntervals(
        allMeetings,
        params.sponsorId,
        timeslotById,
    );
    const bookedDelegate = bookedIntervals(
        allMeetings,
        params.delegateId,
        timeslotById,
    );

    const booth = await boothFilterForSponsor(
        params.eventCode,
        params.sponsorId,
        scheduleData,
    );

    return {
        options: buildSlotOptions(
            timeslots,
            locationById,
            bookedSponsor,
            bookedDelegate,
            booth,
        ),
    };
}

/**
 * Inserts an admin-created meeting. The sponsor becomes attendeeA and the
 * delegate attendeeB. matchKind is always "admin". The meeting ID is a UUID
 * so it doesn't collide with engine-generated "mtg-NNN" ids.
 *
 * A slot at another company's booth is refused with an error, and nothing is saved.
 *
 * @param {{ eventCode: string; sponsorId: string; delegateId: string; timeslotId: string; day: 1 | 2; locationId: string | null }} params
 * @returns {Promise<MeetingSaveResult>} Success, or why nothing was saved.
 */
export async function createMeeting(params: {
    eventCode: string;
    sponsorId: string;
    delegateId: string;
    timeslotId: string;
    day: 1 | 2;
    locationId: string | null;
}): Promise<MeetingSaveResult> {
    const refusal = await otherBoothRefusal({
        eventCode: params.eventCode,
        sponsorId: params.sponsorId,
        timeslotId: params.timeslotId,
        locationId: params.locationId,
    });
    if (refusal) return { ok: false, error: refusal };

    const { randomUUID } = await import("crypto");
    await db.insert(scheduledMeetings).values({
        id: randomUUID(),
        eventCode: params.eventCode,
        attendeeA: params.sponsorId,
        attendeeB: params.delegateId,
        day: params.day,
        timeslotId: params.timeslotId,
        passNumber: 0,
        mutual: false,
        matchKind: "admin",
        rank: null,
        source: "portal",
        locationId: params.locationId,
        cventAppointmentId: null,
        lastModifiedAt: null,
        lastPushedAt: null,
    });
    revalidatePath("/admin/meetings", "layout");
    return { ok: true };
}
