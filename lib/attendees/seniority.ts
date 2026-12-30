import type { Attendee } from "@/types";

// ---------------------------------------------------------------------------
// A delegate's seniority level, worked out from their job title.
//
// Titles are free text, so fixed keyword rules decide the level.
// The same title always gets the same level, and every level can be explained.
// A title no rule recognizes gets no level, and admins see it as "Needs review".
//
// Pure, so it can be tested without Salesforce.
// ---------------------------------------------------------------------------

/** The seniority levels, from lowest to highest. Matching measures closeness in this order. */
export const SENIORITY_LEVELS = [
    "Individual contributor",
    "Manager",
    "Senior Manager",
    "Director",
    "Senior Director",
    "VP",
    "SVP/EVP",
    "CXO",
] as const;

/** One seniority level. */
export type SeniorityLevel = (typeof SENIORITY_LEVELS)[number];

/** What admins see for a title no rule recognizes. */
export const SENIORITY_NEEDS_REVIEW = "Needs review";

/**
 * The rules, checked in order from the highest level down.
 * The first match wins, so a title with two levels gets the higher one.
 * They run on the text from normalizeTitle, which is lowercase with no punctuation.
 */
const RULES: { level: SeniorityLevel; pattern: RegExp }[] = [
    // "Chief" needs "Officer" after it, so a Chief of Staff isn't a CXO.
    { level: "CXO", pattern: /\bchief\b.*\bofficer\b|\bc[adefhilmoprst]o\b|\bchro\b|(?<!\bvice )\bpresident\b/ },
    { level: "SVP/EVP", pattern: /\b(svp|evp)\b|\b(senior|sr|executive|exec) (vice president|vp)\b/ },
    // This also covers Assistant and Associate Vice Presidents.
    { level: "VP", pattern: /\b(vp|avp)\b|\bvice president\b/ },
    // "Senior Leadership" is a topic, not the person's level, so "senior" before it doesn't count.
    { level: "Senior Director", pattern: /\b(senior|sr)\b(?! leader).*\bdirector\b|\bexecutive director\b/ },
    // A Managing Director can be far more senior, so that title is left for review.
    { level: "Director", pattern: /(?<!\bmanaging )\bdirector\b/ },
    { level: "Senior Manager", pattern: /\b(senior|sr)\b(?! leader).*(?<!\bgeneral )\b(manager|mgr)\b/ },
    // A General Manager often runs a business unit, so that title is left for review.
    { level: "Manager", pattern: /(?<!\bgeneral )\b(manager|mgr)\b/ },
    {
        level: "Individual contributor",
        pattern:
            /\b(coordinator|specialist|analyst|consultant|advisor|adviser|designer|trainer|facilitator|instructor|generalist|administrator|assistant|business partner)\b/,
    },
];

/**
 * Prepares a title for the rules.
 * It is lowercased, dots are dropped so "V.P." reads as "vp", and other punctuation becomes a space.
 * Anything after "to the", "office of the" or "assistant to" is dropped, since it names someone else's level.
 *
 * @param {string} title - The job title.
 * @returns {string} The text to check.
 */
function normalizeTitle(title: string): string {
    return title
        .toLowerCase()
        .replace(/\./g, "")
        .replace(/[^a-z0-9]+/g, " ")
        .replace(/\b(to the|office of the)\b.*/, "")
        .replace(/\b(assistant|advisor|adviser|partner|chief of staff) to\b.*/, "$1")
        .trim();
}

/**
 * Works out a seniority level from a job title.
 *
 * @param {string | null | undefined} title - The job title.
 * @returns {SeniorityLevel | null} The level, or null when the title is blank or unclear.
 */
export function seniorityFromTitle(title: string | null | undefined): SeniorityLevel | null {
    const text = normalizeTitle(title ?? "");
    return RULES.find((r) => r.pattern.test(text))?.level ?? null;
}

/**
 * The seniority level to store on an attendee's profile.
 * Sponsor reps aren't matched with delegates, so they get none.
 *
 * @param {Pick<Attendee, "role" | "title">} attendee - The attendee.
 * @returns {SeniorityLevel | null} The level, or null.
 */
export function attendeeSeniority(attendee: Pick<Attendee, "role" | "title">): SeniorityLevel | null {
    return attendee.role === "delegate" ? seniorityFromTitle(attendee.title) : null;
}

/**
 * A level's place in the order, for sorting.
 * An unclear title comes before every level, so those are easy to find.
 *
 * @param {string | null} level - The level, or null.
 * @returns {number} The place, from -1.
 */
export function seniorityRank(level: string | null): number {
    return (SENIORITY_LEVELS as readonly string[]).indexOf(level ?? "");
}
