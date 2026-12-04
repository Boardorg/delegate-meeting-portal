import { describe, test, expect } from "vitest";
import { EXPORT_KINDS, exportFilename, exportHref, fileNamePart, parseExportRequest } from "./kinds";

// ---------------------------------------------------------------------------
// The download kinds and file names, without a request.
// ---------------------------------------------------------------------------

describe("parseExportRequest", () => {
    test("knows the eight kinds from the spec", () => {
        expect([...EXPORT_KINDS]).toEqual([
            "requests",
            "sponsors",
            "sponsor-meetings",
            "delegates",
            "d2d-meetings",
            "delegate-meetings",
            "roundtables",
            "roundtables-unassigned",
        ]);
        for (const kind of EXPORT_KINDS) {
            const parsed = parseExportRequest(kind, new URLSearchParams("delegateId=d1"));
            expect(parsed.ok).toBe(true);
        }
    });

    test("AC10: refuses an unknown kind", () => {
        expect(parseExportRequest("users", new URLSearchParams())).toMatchObject({ ok: false });
    });

    test("AC10: refuses delegate-meetings with no delegateId, or a blank one", () => {
        expect(parseExportRequest("delegate-meetings", new URLSearchParams())).toMatchObject({ ok: false });
        expect(parseExportRequest("delegate-meetings", new URLSearchParams("delegateId=%20"))).toMatchObject({ ok: false });
        expect(parseExportRequest("delegate-meetings", new URLSearchParams("delegateId=d%2F1"))).toEqual({
            ok: true,
            request: { kind: "delegate-meetings", delegateId: "d/1" },
        });
    });

    test("sponsor-meetings is every sponsor without a sponsorId, and one sponsor with one", () => {
        expect(parseExportRequest("sponsor-meetings", new URLSearchParams())).toEqual({
            ok: true,
            request: { kind: "sponsor-meetings", sponsorId: null },
        });
        expect(parseExportRequest("sponsor-meetings", new URLSearchParams("sponsorId="))).toEqual({
            ok: true,
            request: { kind: "sponsor-meetings", sponsorId: null },
        });
        expect(parseExportRequest("sponsor-meetings", new URLSearchParams("sponsorId=acct-1"))).toEqual({
            ok: true,
            request: { kind: "sponsor-meetings", sponsorId: "acct-1" },
        });
    });
});

describe("exportHref", () => {
    test("builds a download URL the route parses back to the same request", () => {
        expect(exportHref("requests")).toBe("/admin/export/requests");
        const href = exportHref("delegate-meetings", { delegateId: "a&b=c" });
        const url = new URL(href, "http://localhost");
        expect(parseExportRequest("delegate-meetings", url.searchParams)).toEqual({
            ok: true,
            request: { kind: "delegate-meetings", delegateId: "a&b=c" },
        });
        expect(exportHref("sponsor-meetings", { sponsorId: "acct-1" })).toBe("/admin/export/sponsor-meetings?sponsorId=acct-1");
    });
});

describe("exportFilename", () => {
    const now = new Date("2026-12-04T18:30:00Z");

    test("AC11: is <event>-<kind>-<YYYY-MM-DD>.csv without a name", () => {
        expect(exportFilename({ eventCode: "NALES26", kind: "requests", now })).toBe("NALES26-requests-2026-12-04.csv");
    });

    test("AC11: adds the name, lowercased with anything other than letters and digits as single hyphens", () => {
        expect(exportFilename({ eventCode: "NALES26", kind: "sponsor-meetings", name: "Acme, Inc. (US)", now })).toBe(
            "NALES26-sponsor-meetings-acme-inc-us-2026-12-04.csv",
        );
    });

    test("drops accents and leaves out a name with nothing left", () => {
        expect(fileNamePart("José  Müller")).toBe("jose-muller");
        expect(exportFilename({ eventCode: "E", kind: "delegate-meetings", name: "—", now })).toBe("E-delegate-meetings-2026-12-04.csv");
    });
});
