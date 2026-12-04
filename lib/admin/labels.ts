import type { MeetingMatchKind } from "@/lib/db/schema";
import type { SyncStatus } from "@/lib/cvent/syncStatus";
import type { D2DExclusion } from "@/lib/matching/d2d";

// ---------------------------------------------------------------------------
// Labels the admin tables show in their chips.
// The chips and the CSV downloads both read them, so a download says what the table says.
// The chip components are client components, so the labels live here where server code can read them too.
// ---------------------------------------------------------------------------

/** The MatchKindChip label for each match kind. */
export const MATCH_KIND_LABEL: Record<MeetingMatchKind, string> = {
    mutual:          "Mutual",
    sponsor_choice:  "Sponsor choice",
    delegate_choice: "Delegate choice",
    admin:           "Admin created",
    profile_match:   "Profile match",
};

/** The SyncChip label for each sync status. */
export const SYNC_STATUS_LABEL: Record<SyncStatus, string> = {
    synced:     "Synced",
    modified:   "Modified",
    not_pushed: "Not pushed",
};

/** Plain words for why a delegate can't be matched. */
export const DELEGATE_EXCLUSION_LABEL: Record<D2DExclusion, string> = {
    conference_only: "Conference only",
    incomplete_profile: "Profile not complete",
    cancelled: "Not registered in Cvent",
    seated_at_roundtable: "Seated at a roundtable",
};
