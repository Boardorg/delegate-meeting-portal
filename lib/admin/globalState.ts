import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { listEvents, resolveActiveEventCode } from "@/lib/events/settings";
import { SPOOF_SPONSOR_COOKIE } from "@/lib/auth/session";
import type { EventSettingsRow, User } from "@/lib/db/schema";

// ---------------------------------------------------------------------------
// Admin global state
//
// The single home for admin-wide global state that server components read.
// Today it merges the current user (previously the only piece of "global"
// state, via getCurrentUser) with the active event selection. Add future
// admin-wide globals to AdminState + getAdminState() rather than scattering
// new accessors around the app.
//
// The active event is stored in a cookie so both the sidebar switcher and
// every page resolve the same selection. getAdminState is request-memoized via
// React's `cache`, so repeated reads in one render share the work.
// ---------------------------------------------------------------------------

/** Everything the admin shell needs about "who + which event" in one shape. */
export type AdminState = {
    /** The logged-in admin user (null when auth is disabled / no row). */
    user: User | null;
    /** All configured events — the registry that drives the event dropdown. */
    events: EventSettingsRow[];
    /** The active event's code, or null when there are no events. */
    activeEventCode: string | null;
    /**
     * Testing-mode only: the Salesforce id of the sponsor the admin is spoofing
     * on the frontend, or null when none is chosen. Ignored outside testing mode.
     */
    spoofSponsorId: string | null;
};

/**
 * Assembles the admin global state for the current request: the current user,
 * the list of configured events, and the resolved active event code.
 *
 * The active code comes from the `admin_event` cookie, validated against the
 * known events; if the cookie is missing or stale it falls back to the first
 * event (or null when none exist).
 *
 * @returns {Promise<AdminState>} The merged global state.
 */
export const getAdminState = cache(async (): Promise<AdminState> => {
    const [user, events, activeEventCode, cookieStore] = await Promise.all([
        getCurrentUser(),
        listEvents(),
        resolveActiveEventCode(),
        cookies(),
    ]);

    const spoofSponsorId = cookieStore.get(SPOOF_SPONSOR_COOKIE)?.value ?? null;

    return { user, events, activeEventCode, spoofSponsorId };
});

/**
 * Convenience wrapper returning just the resolved active event code.
 *
 * @returns {Promise<string | null>} The active event code, or null.
 */
export async function getActiveEventCode(): Promise<string | null> {
    return (await getAdminState()).activeEventCode;
}

/**
 * Whether the current viewer may use the admin area.
 * The admin layout and the admin download route both check it.
 * Route handlers don't run inside the layout, so the route can't rely on the layout's check.
 *
 * @returns {Promise<boolean>} True for an admin, or for anyone when login is turned off.
 */
export async function isAdminViewer(): Promise<boolean> {
    // proxy.ts already enforces "must be logged in" — this is the role check.
    // A missing user row means the phone-only session has no admin grant, so
    // they get the same treatment as a logged-in non-admin: redirect home.
    //
    // NEXT_PUBLIC_DISABLE_LOGIN_AUTHENTICATION mirrors the proxy's bypass:
    // when it's "true" (local dev / preview environments) we skip the role
    // check too, so the admin area is reachable without any users-table row.
    const authDisabled =
        process.env.NEXT_PUBLIC_DISABLE_LOGIN_AUTHENTICATION === "true";
    const { user } = await getAdminState();
    return authDisabled || (!!user && user.role === "admin");
}
