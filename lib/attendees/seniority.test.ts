import { describe, expect, test } from "vitest";
import { SENIORITY_LEVELS, attendeeSeniority, seniorityFromTitle, seniorityRank } from "./seniority";

// ---------------------------------------------------------------------------
// Seniority levels from job titles.
// ---------------------------------------------------------------------------

describe("seniorityFromTitle", () => {
    test.each([
        ["Chief Learning Officer", "CXO"],
        ["CHRO", "CXO"],
        ["President & CEO", "CXO"],
        ["Executive Vice President of Organizational Development and Innovation", "SVP/EVP"],
        ["Sr. V.P., Talent", "SVP/EVP"],
        ["AVP Performance and Career Mobility", "VP"],
        ["Assistant Vice President & HR Business Partner", "VP"],
        ["VP - Head of Learning", "VP"],
        ["Vice President, Talent Development", "VP"],
        ["Development Senior Director, Learning", "Senior Director"],
        ["Executive Director, Learning", "Senior Director"],
        ["Director Instructional Design", "Director"],
        ["Associate Director, Patient Support Services Training - Rare Diseases", "Director"],
        ["Director, Senior Leadership Development", "Director"],
        ["Sr. Commercial Leadership Development Mgr.", "Senior Manager"],
        ["Manager, Talent Management & Development", "Manager"],
        ["Senior Leadership Development Manager", "Manager"],
        ["Training Coordinator", "Individual contributor"],
        ["Learning and Development Business Partner", "Individual contributor"],
        ["Principal Consultant - Executive Development", "Individual contributor"],
    ])("criterion 1: %s is %s", (title, level) => {
        expect(seniorityFromTitle(title)).toBe(level);
    });

    test("criterion 2: a title with two levels gets the higher one", () => {
        expect(seniorityFromTitle("SVP, Director of Organizational Development")).toBe("SVP/EVP");
        expect(seniorityFromTitle("Director, Program Manager")).toBe("Director");
    });

    test.each([
        "Global Head of Talent Development",
        "Professional Development Officer",
        "Global B.E. Engagement & Operations Lead",
        "Global Performance, Learning & Culture - Data Center Segment Lead",
        "Managing Director",
        "General Manager",
        "Senior General Manager",
        "Managing Partner",
        "Chief of Staff",
        "",
    ])("criterion 3: %j is left for review", (title) => {
        expect(seniorityFromTitle(title)).toBeNull();
    });

    test("criterion 3: a missing title is left for review", () => {
        expect(seniorityFromTitle(null)).toBeNull();
    });

    test("criterion 4: someone else's level doesn't count", () => {
        expect(seniorityFromTitle("Executive Assistant to the CEO")).toBe("Individual contributor");
        expect(seniorityFromTitle("Executive Assistant to CEO")).toBe("Individual contributor");
        expect(seniorityFromTitle("Director, Office of the President")).toBe("Director");
        expect(seniorityFromTitle("Chief of Staff to the Chief People Officer")).toBeNull();
    });
});

describe("attendeeSeniority", () => {
    test("gives delegates a level and sponsor reps none", () => {
        expect(attendeeSeniority({ role: "delegate", title: "Director" })).toBe("Director");
        expect(attendeeSeniority({ role: "sponsor", title: "Director" })).toBeNull();
    });
});

describe("seniorityRank", () => {
    test("orders the levels, with unclear titles first", () => {
        expect(SENIORITY_LEVELS.map(seniorityRank)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
        expect(seniorityRank(null)).toBe(-1);
    });
});
