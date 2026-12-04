import path from "path";
import { cache } from "react";
import { loadMockData } from "@/lib/scheduling/loader";
import { formatProfile } from "@/lib/attendees/formatProfile";
import { getMeetingDataByEvent } from "@/lib/salesforce/client";
import { meetingDataToAttendees } from "@/lib/salesforce/attendeeMapper";
import { getEventCode } from "@/lib/helpers/getEventCode";
import { getEventAttendees } from "@/lib/cvent/client";
import {
    dropSponsorDelegateRecords,
    matchCventAttendees,
} from "@/lib/attendees/cventMatch";
import { isTestingMode } from "@/lib/helpers/testingMode";
import { Attendee } from "@/types";

// In TESTING_MODE, Cvent email addresses are obfuscated so real contacts can't
// receive real communications on non-prod events. Two schemes are recognized,
// both case-insensitive:
//   - wrapped:  "xxmary@site.comxx"  (an "xx" marker on both ends)
//   - suffixed: "mary@site.comx"     (a single trailing "x")
// We strip whichever is present before matching against Salesforce.
const EMAIL_SAFE_WRAP = "xx";
const EMAIL_SAFE_SUFFIX = "x";

/**
 * Normalizes a Cvent contact email for matching against Salesforce: lowercased,
 * and (in TESTING_MODE) with obfuscation stripped so "xxmary@site.comxx" or
 * "mary@site.comx" both match Salesforce's "mary@site.com".
 *
 * @param {string} email - The raw Cvent contact email.
 * @returns {string} The comparison key.
 */
function normalizeCventEmail(email: string): string {
    const lower = email.trim().toLowerCase();
    if (!isTestingMode()) return lower;

    // Wrapped scheme: only unwrap when the marker is present on both ends, so a
    // stray un-obfuscated address still compares correctly. Checked first, since
    // a wrapped address also ends in "x" and would be mis-stripped by the
    // suffix rule below.
    if (
        lower.startsWith(EMAIL_SAFE_WRAP) &&
        lower.endsWith(EMAIL_SAFE_WRAP) &&
        lower.length > EMAIL_SAFE_WRAP.length * 2
    ) {
        return lower.slice(
            EMAIL_SAFE_WRAP.length,
            lower.length - EMAIL_SAFE_WRAP.length,
        );
    }

    // Suffixed scheme: a single trailing "x".
    if (
        lower.endsWith(EMAIL_SAFE_SUFFIX) &&
        lower.length > EMAIL_SAFE_SUFFIX.length
    ) {
        return lower.slice(0, lower.length - EMAIL_SAFE_SUFFIX.length);
    }

    return lower;
}

/**
 * Loads the full attendee list (delegates + sponsors) for the event and
 * applies display-layer profile formatting.
 *
 * Data source is controlled by the USE_MOCK env var:
 *   - `true`: reads from data/mock/attendees.json
 *   - anything else: queries Salesforce using `eventCode` when provided (the
 *     login flow, which has no session yet), otherwise the code resolved by
 *     getEventCode() (env var → session).
 *
 * This is a thin front door: it resolves the effective data source and event
 * code, then delegates to the request-memoized core. Resolving here means every
 * caller in a request shares one cache entry regardless of how they spelled the
 * arguments — `loadAttendees()`, `loadAttendees(false, undefined)`, and
 * `loadAttendees(false, "BMWS")` all collapse to the same normalized key.
 *
 * @param {boolean} [mock] - Force the mock JSON source.
 * @param {string} [eventCode] - Explicit event code override for the SF query.
 */
export async function loadAttendees(
    mock: boolean = false,
    eventCode?: string,
): Promise<Attendee[]> {
    return (await loadAttendeesWithStatus(mock, eventCode)).attendees;
}

/** The attendee list, and whether Cvent's attendee lookup behind it was read. */
export type AttendeeLoad = {
    attendees: Attendee[];
    /**
     * False when Cvent's attendee lookup failed, so the list is empty rather than complete.
     * The pages ignore this. The CSV downloads refuse a list that comes from a failed lookup.
     */
    attendeesRead: boolean;
};

/**
 * Loads the same attendee list as {@link loadAttendees}, and says whether Cvent's attendee lookup was read.
 * Both share one request-memoized call, so the flag always describes the list it comes with.
 *
 * @param {boolean} [mock] - Force the mock JSON source.
 * @param {string} [eventCode] - Explicit event code override for the SF query.
 * @returns {Promise<AttendeeLoad>} The attendees, and whether the Cvent lookup was read.
 */
export async function loadAttendeesWithStatus(
    mock: boolean = false,
    eventCode?: string,
): Promise<AttendeeLoad> {
    const useMock = process.env.USE_MOCK === "true" || mock;

    // Resolve the code once. Mock mode reads a static file and ignores the code,
    // so key it empty; otherwise use the explicit code (login, pre-session) or
    // fall back to the env var / session cookie via getEventCode().
    const resolvedEventCode = useMock
        ? ""
        : (eventCode ?? (await getEventCode()));

    return loadAttendeesCached(useMock, resolvedEventCode);
}

/**
 * Request-memoized core of {@link loadAttendees}, keyed on the already-resolved
 * (useMock, eventCode) so multiple callers in one render share a single
 * Salesforce + Cvent round-trip.
 *
 * NOTE: React's `cache` hands every caller the *same* array instance within a
 * request. Treat the result as read-only — filter/map to derive, never sort or
 * splice it in place, or you'll corrupt other callers' view.
 * The attendees come with whether Cvent's lookup was read, so the flag is from the same call as the list.
 *
 * @param {boolean} useMock - Whether to read the mock JSON source.
 * @param {string} eventCode - Resolved event code ("" in mock mode).
 * @returns {Promise<AttendeeLoad>} The formatted attendee list, and whether Cvent's lookup was read.
 */
const loadAttendeesCached = cache(
    async (useMock: boolean, eventCode: string): Promise<AttendeeLoad> => {
        let attendees: Attendee[];

        // Are we using mock data?
        if (useMock) {
            // Load from the mock JSON file.
            const base = path.join(process.cwd(), "data", "mock");
            attendees = await loadMockData(path.join(base, "attendees.json"));

            // Not using mock data, so load from Salesforce.
        } else {
            // Load from Salesforce using the event code.
            const data = await getMeetingDataByEvent(eventCode);
            attendees = meetingDataToAttendees(data, false);

            // Cross-check against Cvent: keep only attendees who also exist in Cvent
            // for this event (matched by email), and enrich each with its real Cvent
            // contact id (needed to push appointments). Cvent presence is required —
            // if the lookup can't run (no Cvent Event ID, or the API fails), return
            // no attendees rather than exposing/scheduling people we can't push.
            let cventAttendees;
            try {
                cventAttendees = await getEventAttendees(eventCode);
            } catch (err) {
                console.warn(
                    `loadAttendees: Cvent attendee lookup failed for "${eventCode}" — ` +
                        `returning no attendees. ${err instanceof Error ? err.message : String(err)}`,
                );
                return { attendees: [], attendeesRead: false };
            }

            const cventAttendeesNormalized = cventAttendees.map((c) => ({
                email: normalizeCventEmail(c.email),
                contactId: c.contactId,
                cancelled: c.cancelled,
            }));

            attendees = dropSponsorDelegateRecords(
                matchCventAttendees(attendees, cventAttendeesNormalized),
            );
        }

        // Apply display-layer formatting to the profile data for each attendee.
        return {
            attendees: attendees.map((a) => ({
                ...a,
                profile: formatProfile(a.profile),
            })),
            attendeesRead: true,
        };
    },
);
