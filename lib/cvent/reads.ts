// ---------------------------------------------------------------------------
// Which of Cvent's reads succeeded for a set of rows.
//
// The pages still load when one of these fails, with the failed part left empty.
// The CSV downloads refuse such rows, because a file is easy to share as if it were complete.
// These helpers are pure, so they can be tested without Cvent.
// ---------------------------------------------------------------------------

/** Whether each Cvent read behind some rows succeeded. */
export type CventReads = {
    /** Cvent's appointment list, from both getEventAppointments and getAppointmentsByEvent. */
    appointmentsRead: boolean;
    /** Cvent's attendee lookup behind loadAttendees. */
    attendeesRead: boolean;
    /** The event schedule behind loadEventScheduleData, including its timezone. */
    scheduleRead: boolean;
};

/**
 * Checks that every read some rows depend on succeeded.
 * A read the rows don't depend on is left out, and doesn't count.
 *
 * @param {Partial<CventReads>} reads - The reads behind the rows.
 * @returns {boolean} True when none of them failed.
 */
export function allCventRead(reads: Partial<CventReads>): boolean {
    return reads.appointmentsRead !== false && reads.attendeesRead !== false && reads.scheduleRead !== false;
}

/**
 * Says whether an event schedule was read, from the flag loadEventScheduleData sets when it wasn't.
 *
 * @param {{ unread?: boolean }} scheduleData - The schedule data the rows were built from.
 * @returns {boolean} True when the schedule was read.
 */
export function scheduleWasRead(scheduleData: { unread?: boolean }): boolean {
    return !scheduleData.unread;
}

/**
 * Reads the three flags off an event's matching data, so they describe the very data the rows were built from.
 *
 * @param {{ appointments: unknown[] | null; attendeesRead: boolean; scheduleData: { unread?: boolean } }} ctx - The event's matching data.
 * @returns {CventReads} Which reads succeeded.
 */
export function contextReads(ctx: {
    appointments: unknown[] | null;
    attendeesRead: boolean;
    scheduleData: { unread?: boolean };
}): CventReads {
    return {
        appointmentsRead: ctx.appointments !== null,
        attendeesRead: ctx.attendeesRead,
        scheduleRead: scheduleWasRead(ctx.scheduleData),
    };
}
