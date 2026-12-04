import type { Attendee } from "@/types";
import type {
    MeetingMatchKind,
    MeetingSource,
    ScheduledMeetingRow,
} from "@/lib/db/schema";
import type { EventScheduleData } from "@/lib/cvent/mapper";
import type {
    CventAppointmentSummary,
    CventExistingAppointment,
} from "@/lib/cvent/client";
import { sponsorCompaniesByAccountId } from "@/lib/attendees/companies";
import { companyAppointmentsNotInPortal } from "@/lib/cvent/cventOnly";
import { getSyncStatus } from "@/lib/cvent/syncStatus";
import type { MeetingRow } from "./actions";

// ---------------------------------------------------------------------------
// Builds the rows of a sponsor company's meeting table.
//
// Pulled out of getMeetingDetail so one load of attendees, schedule data and
// Cvent appointments can build one company's rows or every company's rows.
// The company page and the "All scheduled" download both build their rows
// here, so they can't drift apart.
// Pure, so it can be tested without the database or Cvent.
// ---------------------------------------------------------------------------

/** Everything the meeting rows are built from, loaded once for the event. */
export type SponsorMeetingSources = {
    attendees: Attendee[];
    /** The event's scheduled_meetings rows. Only a company's own rows (attendeeA) are used for it. */
    meetingRows: ScheduledMeetingRow[];
    scheduleData: Pick<EventScheduleData, "timeslotById" | "locationById">;
    /** The event's Cvent appointments, from getAppointmentsByEvent. */
    appointments: CventAppointmentSummary[];
    /** The event's active Cvent appointments with their participants, from getEventAppointments. */
    activeAppointments: CventExistingAppointment[];
};

/** One row of the all-sponsors meeting list: a meeting row plus its sponsor company's name. */
export type SponsorMeetingRow = MeetingRow & { sponsorCompany: string };

/**
 * Builds one sponsor company's meeting rows, sorted by start time.
 * Rows with no start time go last.
 * The company's Cvent appointments that this database has no meeting for are added as read-only "cvent" rows.
 *
 * @param {SponsorMeetingSources} sources - The event's data, loaded once.
 * @param {string} accountId - The company's Account id.
 * @returns {{ meetings: MeetingRow[]; meetingRowCount: number; cventOnlyCount: number }}
 *   The rows, how many come from this database and how many are only in Cvent.
 */
export function buildCompanyMeetingRows(
    sources: SponsorMeetingSources,
    accountId: string,
): { meetings: MeetingRow[]; meetingRowCount: number; cventOnlyCount: number } {
    const { attendees, scheduleData, appointments, activeAppointments } = sources;
    // The company is always the A side of a sponsor meeting.
    const meetingRows = sources.meetingRows.filter((m) => m.attendeeA === accountId);

    // A pushed meeting's Cvent timeslot can be missing from listAvailableTimes, for example after it was removed.
    // Look synced meetings up by their Cvent appointment instead, which keeps the real time and location.
    const appointmentById = new Map(appointments.map((a) => [a.id, a]));

    const attendeeMap = new Map(attendees.map((a) => [a.salesforceId, a]));

    // The company's Cvent appointments this database has no meeting for.
    // Another environment pushed them, or someone made them in Cvent.
    // They count toward the maximum, so they are shown read-only.
    const cventOnly = companyAppointmentsNotInPortal({
        appointments: activeAppointments,
        attendees,
        accountId,
        knownAppointmentIds: new Set(
            meetingRows
                .map((m) => m.cventAppointmentId)
                .filter((id): id is string => !!id),
        ),
    });
    const cventOnlyRows: MeetingRow[] = cventOnly.map((a, i) => {
        const delegate = a.delegates[0];
        return {
            id: `cvent-${a.appointmentId ?? i}`,
            delegateSalesforceId: delegate?.salesforceId ?? "",
            delegateName:
                a.delegates.map((d) => d.name).join(", ") ||
                "No delegate found",
            delegateCompany: a.delegates.map((d) => d.company).join(", "),
            delegateCancelled: false,
            matchKind: "admin",
            mutual: false,
            rank: null,
            timeslotId: "",
            locationId: null,
            startTime: a.startTime,
            endTime: a.appointmentId
                ? (appointmentById.get(a.appointmentId)?.endTime.toISOString() ?? null)
                : null,
            location: a.locationName,
            syncStatus: "synced",
            source: "cvent",
            cventAppointmentId: a.appointmentId,
        };
    });

    const meetings: MeetingRow[] = meetingRows
        .map((m) => {
            // The company is always attendeeA, so the delegate is attendeeB.
            const delegateId = m.attendeeB;
            const delegate = attendeeMap.get(delegateId);
            // Once pushed, prefer the Cvent appointment itself for time/location
            // (see appointmentById above). Otherwise resolve from the event's
            // Cvent timeslots/locations, same as before.
            const appointment = m.cventAppointmentId
                ? appointmentById.get(m.cventAppointmentId)
                : undefined;
            const timeslot = scheduleData.timeslotById.get(m.timeslotId);
            const location = m.locationId
                ? scheduleData.locationById.get(m.locationId)
                : undefined;
            return {
                id: m.id,
                delegateSalesforceId: delegateId,
                delegateName: delegate?.name ?? delegateId,
                delegateCompany: delegate?.company ?? "",
                delegateCancelled: !!delegate?.cventCancelled,
                matchKind: m.matchKind as MeetingMatchKind,
                mutual: m.mutual,
                rank: m.rank,
                timeslotId: m.timeslotId,
                locationId: m.locationId,
                startTime:
                    appointment?.startTime.toISOString() ??
                    timeslot?.startTime ??
                    null,
                endTime:
                    appointment?.endTime.toISOString() ??
                    timeslot?.endTime ??
                    null,
                location: appointment?.locationName ?? location?.name ?? null,
                syncStatus: getSyncStatus(m),
                source: m.source as MeetingSource,
                cventAppointmentId: m.cventAppointmentId,
            };
        })
        .concat(cventOnlyRows)
        .sort((a, b) => {
            if (!a.startTime) return 1;
            if (!b.startTime) return -1;
            return a.startTime.localeCompare(b.startTime);
        });

    return {
        meetings,
        meetingRowCount: meetingRows.length,
        cventOnlyCount: cventOnlyRows.length,
    };
}

/**
 * Builds every sponsor company's meeting rows from one load of the event's data.
 * Each company's rows are exactly what its own page shows, including appointments only in Cvent.
 * Rows are sorted by company name and then by start time.
 *
 * @param {SponsorMeetingSources} sources - The event's data, loaded once.
 * @returns {SponsorMeetingRow[]} Every company's rows, each with its company's name.
 */
export function buildAllSponsorMeetingRows(
    sources: SponsorMeetingSources,
): SponsorMeetingRow[] {
    const companies = [...sponsorCompaniesByAccountId(sources.attendees).values()].sort(
        (a, b) => a.name.localeCompare(b.name),
    );
    return companies.flatMap((c) =>
        buildCompanyMeetingRows(sources, c.accountId).meetings.map((m) => ({
            ...m,
            sponsorCompany: c.name,
        })),
    );
}
