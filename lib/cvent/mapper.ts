import "server-only";
import { cache } from "react";
import {
    getTimeslotsByEvent,
    getLocationsByEvent,
    getAppointmentEvent,
    getAppointmentTypes,
} from "@/lib/cvent/client";
import type { CventAvailableTime, CventLocation } from "@/lib/cvent/types";
import { getEventSettings } from "@/lib/events/settings";
import {
    kindForAppointmentType,
    type AppointmentType,
    type AppointmentTypeKinds,
} from "@/lib/events/meetingKinds";
import type { Timeslot, Location } from "@/types";

/**
 * Maps Cvent's wire shapes (CventAvailableTime / CventLocation) into the app's
 * unified Timeslot / Location format, and provides loadEventScheduleData() — the
 * single entry point the engine and admin actions use to get an event's
 * availability with ready-made id → object lookup maps.
 */

/**
 * Normalizes a Cvent capacity value into a usable number. Cvent uses -1 for
 * "unlimited" and may omit the field; both become Infinity so callers can treat
 * capacity uniformly.
 *
 * @param {number | undefined} raw - The Cvent capacity (availableAppointments or location capacity).
 * @returns {number} A positive count, or Infinity for unlimited/unspecified.
 */
function normalizeCapacity(raw: number | undefined): number {
    if (raw === undefined || raw < 0) return Infinity;
    return raw;
}

/**
 * Converts Cvent available-times into unified Timeslots, deriving the event day
 * for each from the chronological order of distinct calendar dates (earliest
 * date → Day 1, next → Day 2, and so on).
 *
 * Each timeslot also gets the meeting kind its appointment type is mapped to.
 * Unmapped types get `ignore`.
 * The type's name comes from the event's appointment-type list when it has one.
 *
 * @param {CventAvailableTime[]} times - Raw available-times from the Cvent client.
 * @param {AppointmentTypeKinds | null} [kinds=null] - The event's appointment-type mapping.
 * @param {AppointmentType[]} [types=[]] - The event's appointment types, for their names.
 * @returns {Timeslot[]} The mapped timeslots.
 */
export function toTimeslots(
    times: CventAvailableTime[],
    kinds: AppointmentTypeKinds | null = null,
    types: AppointmentType[] = [],
): Timeslot[] {
    const nameById = new Map(types.map((t) => [t.id, t.name]));

    // ISO date (YYYY-MM-DD) → 1-based day index, in chronological order.
    const dates = [...new Set(times.map((t) => t.startTime.toISOString().slice(0, 10)))].sort();
    const dayByDate = new Map(dates.map((d, i) => [d, i + 1]));

    return times.map((t) => {
        const startTime = t.startTime.toISOString();
        return {
            id: t.id,
            // Passes only use days 1 and 2; any later date maps to 3+ and is simply never scheduled.
            day: (dayByDate.get(startTime.slice(0, 10)) ?? 1) as Timeslot["day"],
            startTime,
            endTime: t.endTime.toISOString(),
            capacity: normalizeCapacity(t.availableAppointments),
            locationId: t.location?.id ?? null,
            appointmentTypeId: t.appointmentType.id,
            appointmentTypeName: nameById.get(t.appointmentType.id) ?? null,
            kind: kindForAppointmentType(kinds, t.appointmentType.id),
        };
    });
}

/**
 * Converts Cvent locations into unified Locations.
 *
 * @param {CventLocation[]} locations - Raw locations from the Cvent client.
 * @returns {Location[]} The mapped locations.
 */
export function toLocations(locations: CventLocation[]): Location[] {
    return locations.map((l) => ({
        id: l.id,
        name: l.name,
        capacity: normalizeCapacity(l.capacity),
        parentLocationId: l.parentLocation?.id ?? null,
    }));
}

/** Resolved event availability plus id → object lookup maps. */
export type EventScheduleData = {
    timeslots: Timeslot[];
    locations: Location[];
    timeslotById: Map<string, Timeslot>;
    locationById: Map<string, Location>;
    /** The event's real IANA timezone (e.g. "America/New_York"), for display formatting. */
    timezone: string;
    /** The event's Cvent appointment types. Empty when Cvent couldn't list them. */
    appointmentTypes: AppointmentType[];
    /** The event's appointment-type mapping from Event settings. Null when nothing is mapped. */
    appointmentTypeKinds: AppointmentTypeKinds | null;
    /**
     * True when Cvent's timeslots, locations or event timezone couldn't be read.
     * The lists are then empty and the timezone is "UTC", which the pages accept.
     * The CSV downloads refuse them, so a file never has its times silently in UTC.
     * Left out when everything was read.
     */
    unread?: boolean;
};

/**
 * Reads an event's appointment-type mapping from its settings row.
 * A failed read is logged and treated as no mapping.
 * The scheduler then stops before changing anything, which is the safe outcome.
 *
 * @param {string} eventCode - The event to read the mapping for.
 * @returns {Promise<AppointmentTypeKinds | null>} The mapping, or null.
 */
async function loadAppointmentTypeKinds(
    eventCode: string,
): Promise<AppointmentTypeKinds | null> {
    try {
        const settings = await getEventSettings(eventCode);
        return settings?.appointmentTypeKinds ?? null;
    } catch (err) {
        console.warn(
            `loadEventScheduleData: could not read the appointment-type mapping for "${eventCode}". ` +
                `${err instanceof Error ? err.message : String(err)}`,
        );
        return null;
    }
}

/**
 * Lists an event's appointment types for naming timeslots.
 * A failed call is logged and returns an empty list.
 * Availability still loads, and timeslots just have no type name.
 *
 * @param {string} eventCode - The event to list appointment types for.
 * @returns {Promise<AppointmentType[]>} The appointment types, or an empty list.
 */
async function loadAppointmentTypeList(
    eventCode: string,
): Promise<AppointmentType[]> {
    try {
        return await getAppointmentTypes(eventCode);
    } catch (err) {
        console.warn(
            `loadEventScheduleData: could not list appointment types for "${eventCode}". ` +
                `${err instanceof Error ? err.message : String(err)}`,
        );
        return [];
    }
}

/**
 * Loads and maps an event's timeslots and locations from Cvent (or mock
 * fixtures when USE_MOCK=true), returning them alongside id-keyed lookup maps.
 * Request-memoized (like getEventAttendees) so multiple read actions in one
 * render share a single Cvent round trip. Memoization intentionally ends with
 * the request — availability/locations/types can change in Cvent at any
 * time, so nothing here may persist across requests, or it'd keep serving
 * stale data after every such change until the server process restarted.
 *
 * It also reads the event's appointment-type mapping and Cvent's type names.
 * Each timeslot carries its type's meeting kind and name.
 *
 * @param {string} eventCode - The event to load availability for.
 * @returns {Promise<EventScheduleData>} Timeslots, locations, and their lookup maps.
 */
export const loadEventScheduleData = cache(
    async (eventCode: string): Promise<EventScheduleData> => {
        // Neither of these can fail the load. Each degrades on its own.
        const [appointmentTypeKinds, appointmentTypes] = await Promise.all([
            loadAppointmentTypeKinds(eventCode),
            loadAppointmentTypeList(eventCode),
        ]);

        let times: CventAvailableTime[];
        let locations: CventLocation[];
        let timezone: string;
        // A missing timezone counts as unread, so the downloads don't write UTC times as if they were the event's.
        let timezoneUnread = false;
        try {
            let appointmentEvent: { timezone?: string };
            [times, locations, appointmentEvent] = await Promise.all([
                getTimeslotsByEvent(eventCode),
                getLocationsByEvent(eventCode),
                getAppointmentEvent(eventCode),
            ]);
            // Appointment events should always carry their configured timezone;
            // UTC is a defensive fallback, not an expected case.
            timezone = appointmentEvent.timezone ?? "UTC";
            timezoneUnread = !appointmentEvent.timezone;
        } catch (err) {
            // The live Cvent integration is stubbed until we have real credentials.
            // When it's unavailable (missing creds, API/auth error), degrade to empty
            // availability instead of crashing every read path that resolves times or
            // locations. Mirrors the pre-integration state where availability was empty
            // with USE_MOCK=false.
            console.warn(
                `loadEventScheduleData: Cvent unavailable for event "${eventCode}"; ` +
                    `returning empty availability. ${err instanceof Error ? err.message : String(err)}`,
            );
            return {
                timeslots: [],
                locations: [],
                timeslotById: new Map(),
                locationById: new Map(),
                timezone: "UTC",
                appointmentTypes,
                appointmentTypeKinds,
                unread: true,
            };
        }

        const timeslots = toTimeslots(times, appointmentTypeKinds, appointmentTypes);
        const mappedLocations = toLocations(locations);
        return {
            timeslots,
            locations: mappedLocations,
            timeslotById: new Map(timeslots.map((t) => [t.id, t])),
            locationById: new Map(mappedLocations.map((l) => [l.id, l])),
            timezone,
            appointmentTypes,
            appointmentTypeKinds,
            ...(timezoneUnread ? { unread: true } : {}),
        };
    },
);
