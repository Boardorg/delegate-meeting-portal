import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

// ---------------------------------------------------------------------------
// isAdminViewer, the role check shared by the admin layout and the download route.
// The current user, the events and the cookies are mocked.
// ---------------------------------------------------------------------------

const getCurrentUser = vi.fn();

vi.mock("@/lib/auth/currentUser", () => ({
    getCurrentUser: (...a: unknown[]) => getCurrentUser(...a),
}));
vi.mock("@/lib/events/settings", () => ({
    listEvents: async () => [],
    resolveActiveEventCode: async () => "EVT",
}));
vi.mock("next/headers", () => ({
    cookies: async () => ({ get: () => undefined }),
}));

import { isAdminViewer } from "./globalState";

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEXT_PUBLIC_DISABLE_LOGIN_AUTHENTICATION", "false");
});

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("isAdminViewer", () => {
    test("is true for an admin", async () => {
        getCurrentUser.mockResolvedValue({ role: "admin" });
        expect(await isAdminViewer()).toBe(true);
    });

    test("is false for a logged-in non-admin", async () => {
        getCurrentUser.mockResolvedValue({ role: "sponsor" });
        expect(await isAdminViewer()).toBe(false);
    });

    test("is false when the session has no user row", async () => {
        getCurrentUser.mockResolvedValue(null);
        expect(await isAdminViewer()).toBe(false);
    });

    test("AC12: is true with auth disabled, even with no user row, as the layout was before", async () => {
        vi.stubEnv("NEXT_PUBLIC_DISABLE_LOGIN_AUTHENTICATION", "true");
        getCurrentUser.mockResolvedValue(null);
        expect(await isAdminViewer()).toBe(true);
    });

    test("AC12: is true with auth disabled for a non-admin too", async () => {
        vi.stubEnv("NEXT_PUBLIC_DISABLE_LOGIN_AUTHENTICATION", "true");
        getCurrentUser.mockResolvedValue({ role: "sponsor" });
        expect(await isAdminViewer()).toBe(true);
    });
});
