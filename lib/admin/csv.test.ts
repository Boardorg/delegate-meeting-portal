import { describe, test, expect } from "vitest";
import { csvCell, csvDate, csvFilename, csvTime, toCsv } from "./csv";

// ---------------------------------------------------------------------------
// The CSV writer for the admin downloads.
// ---------------------------------------------------------------------------

describe("csvCell", () => {
    test("writes blanks as empty, booleans as Yes and No, and numbers as they are", () => {
        expect(csvCell(null)).toBe("");
        expect(csvCell(undefined)).toBe("");
        expect(csvCell(true)).toBe("Yes");
        expect(csvCell(false)).toBe("No");
        expect(csvCell(0)).toBe("0");
        expect(csvCell(-3)).toBe("-3");
    });

    test("quotes a cell with a comma, quote or line break", () => {
        expect(csvCell("Acme, Inc.")).toBe('"Acme, Inc."');
        expect(csvCell('The "Best" Co')).toBe('"The ""Best"" Co"');
        expect(csvCell("line one\nline two")).toBe('"line one\nline two"');
        expect(csvCell("plain")).toBe("plain");
    });

    test("stops text from running as a spreadsheet formula", () => {
        expect(csvCell("=HYPERLINK(\"x\")")).toBe('"\'=HYPERLINK(""x"")"');
        expect(csvCell("+1 555")).toBe("'+1 555");
        expect(csvCell("-dash")).toBe("'-dash");
        expect(csvCell("@handle")).toBe("'@handle");
    });
});

describe("toCsv", () => {
    test("writes a header line and one line per row, ending each with CRLF", () => {
        const csv = toCsv(
            [
                { header: "Name", value: (r: { name: string; n: number }) => r.name },
                { header: "Count", value: (r: { name: string; n: number }) => r.n },
            ],
            [
                { name: "Ada", n: 2 },
                { name: "Lin, Bo", n: 0 },
            ],
        );
        expect(csv).toBe('Name,Count\r\nAda,2\r\n"Lin, Bo",0\r\n');
    });

    test("writes only the header when there are no rows", () => {
        expect(toCsv([{ header: "Name", value: () => "" }], [])).toBe("Name\r\n");
    });
});

describe("csvDate and csvTime", () => {
    test("format in the event's timezone, not UTC", () => {
        // 02:30 UTC on the 21st is 9:30 PM on the 20th in New York.
        const iso = "2027-01-21T02:30:00.000Z";
        expect(csvDate(iso, "America/New_York")).toBe("2027-01-20");
        expect(csvTime(iso, "America/New_York")).toBe("9:30 PM");
        expect(csvTime(iso, "UTC")).toBe("2:30 AM");
    });

    test("leave a missing time empty", () => {
        expect(csvDate(null, "UTC")).toBe("");
        expect(csvTime(null, "UTC")).toBe("");
    });
});

describe("csvFilename", () => {
    test("names the file after the event, the download and the date", () => {
        const now = new Date("2026-12-04T15:00:00.000Z");
        expect(csvFilename("EVT1", "requests", now)).toBe("EVT1-requests-2026-12-04.csv");
        expect(csvFilename("EVT1", "meetings-Acme, Inc.", now)).toBe("EVT1-meetings-Acme-Inc-2026-12-04.csv");
    });
});
