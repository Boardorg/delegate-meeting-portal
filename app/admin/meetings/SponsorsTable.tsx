"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
    getCoreRowModel,
    useReactTable,
    type ColumnDef,
    type OnChangeFn,
    type PaginationState,
    type SortingState,
} from "@tanstack/react-table";
import { useDebounce } from "use-debounce";
import { SortableHeaders } from "../_components/SortableHeaders";
import { TablePagination } from "../_components/TablePagination";
import { DownloadMenu } from "../_components/DownloadMenu";
import { exportHref } from "@/lib/admin/exports/kinds";
import { TierPill } from "./_components/TierPill";
import { ConfirmModal } from "./_components/ConfirmModal";
import { ProgressCell } from "./_components/ProgressCell";
import SchedulerReportPanel from "./SchedulerReportPanel";
import SyncReportPanel from "./SyncReportPanel";
import MaintenanceReportPanel from "./MaintenanceReportPanel";
import {
    clearUnsyncedForEvent,
    pushAllForEvent,
    runSchedulerForEvent,
    unpushAllForEvent,
} from "./actions";
import type {
    MaintenanceReport,
    SponsorRow,
    SponsorSortField,
    SponsorsPage,
} from "./actions";
import type { SchedulerReport } from "@/lib/scheduling/report";
import { runBoothWarning } from "@/lib/scheduling/booths";
import type { SyncReport } from "@/lib/cvent/syncReport";

// ---------------------------------------------------------------------------
// SponsorsTable — sponsor list for /admin/meetings.
//
// Mirrors the RequestsTable pattern: all view state (event, q, sort, dir,
// page) lives in the URL via hrefWith(). TanStack Table runs in manual mode
// and only owns the header sort UI and pagination controls.
// ---------------------------------------------------------------------------

type Props = {
    selectedEvent: string | null;
    query: string;
    sortField: SponsorSortField;
    sortDir: "asc" | "desc";
    data: SponsorsPage;
    /** How many sponsor companies have a booth problem. Null when it couldn't be checked. */
    boothProblemCount: number | null;
};

const COL_COUNT = 8;

export default function SponsorsTable({
    selectedEvent,
    query,
    sortField,
    sortDir,
    data,
    boothProblemCount,
}: Props) {
    const router = useRouter();
    const pathname = usePathname();

    const [showRunModal, setShowRunModal] = useState(false);
    const [runError, setRunError] = useState<string | null>(null);
    const [showPushAllModal, setShowPushAllModal] = useState(false);
    const [pushAllError, setPushAllError] = useState<string | null>(null);
    const [showClearModal, setShowClearModal] = useState(false);
    const [clearError, setClearError] = useState<string | null>(null);
    const [showUnpushModal, setShowUnpushModal] = useState(false);
    const [unpushError, setUnpushError] = useState<string | null>(null);
    const [report, setReport] = useState<SchedulerReport | null>(null);
    const [syncReport, setSyncReport] = useState<SyncReport | null>(null);
    const [maintenanceReport, setMaintenanceReport] =
        useState<MaintenanceReport | null>(null);
    const [isPending, startTransition] = useTransition();

    // Handler for running the scheduling engine for the selected event.
    function handleRunEngine() {
        if (!selectedEvent) return;
        startTransition(async () => {
            try {
                setRunError(null);
                const result = await runSchedulerForEvent(selectedEvent);
                // A stopped run changed nothing. Keep the modal open with its message.
                if (!result.ok) {
                    setRunError(result.error);
                    return;
                }
                setReport(result.report);
                setShowRunModal(false);
                router.refresh();
            } catch (e) {
                setRunError(e instanceof Error ? e.message : "An unexpected error occurred.");
            }
        });
    }

    // Handler for pushing all meetings for the selected event.
    function handlePushAll() {
        if (!selectedEvent) return;
        startTransition(async () => {
            try {
                setPushAllError(null);
                const result = await pushAllForEvent(selectedEvent);
                setSyncReport(result);
                setShowPushAllModal(false);
                router.refresh();
            } catch (e) {
                setPushAllError(e instanceof Error ? e.message : "An unexpected error occurred.");
            }
        });
    }

    // Handler for clearing all un-synced meetings for the selected event.
    function handleClearUnsynced() {
        if (!selectedEvent) return;
        startTransition(async () => {
            try {
                setClearError(null);
                const result = await clearUnsyncedForEvent(selectedEvent);
                setMaintenanceReport(result);
                setShowClearModal(false);
                router.refresh();
            } catch (e) {
                setClearError(e instanceof Error ? e.message : "An unexpected error occurred.");
            }
        });
    }

    // Handler for unpushing (cancelling in Cvent) all synced meetings for the
    // selected event. The meetings stay in the DB but become un-synced.
    function handleUnpushAll() {
        if (!selectedEvent) return;
        startTransition(async () => {
            try {
                setUnpushError(null);
                const result = await unpushAllForEvent(selectedEvent);
                setMaintenanceReport(result);
                setShowUnpushModal(false);
                router.refresh();
            } catch (e) {
                setUnpushError(e instanceof Error ? e.message : "An unexpected error occurred.");
            }
        });
    }

    // Generates a URL with the given query parameter overrides.
    function hrefWith(overrides: {
        q?: string;
        sort?: SponsorSortField;
        dir?: "asc" | "desc";
        page?: number;
    }): string {
        // Get current parameters from the URL.
        const params = new URLSearchParams();

        // For search, only include the parameter if it's non-empty after trimming.
        const q = overrides.q !== undefined ? overrides.q : query;
        if (q.trim()) params.set("q", q.trim());

        // Always include sort and dir since they have defaults.
        params.set("sort", overrides.sort ?? sortField);
        params.set("dir", overrides.dir ?? sortDir);

        // Include the page parameter if it's greater than 1 since the default is 1.
        const page = overrides.page ?? data.page;
        if (page > 1) params.set("page", String(page));

        // Construct the final URL with the updated query string.
        const qs = params.toString();
        return qs ? `${pathname}?${qs}` : pathname;
    }

    // Turn live search input into a query parameter update.
    const [searchInput, setSearchInput] = useState(query);
    useEffect(() => setSearchInput(query), [query]);
    const [debouncedSearch] = useDebounce(searchInput, 300); // Debounce to avoid spamming the URL on every keystroke.
    useEffect(() => {
        if (debouncedSearch.trim() === query.trim()) return;
        router.push(hrefWith({ q: debouncedSearch, page: 1 }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [debouncedSearch]);

    // TanStack table manual sorting.
    const sorting = useMemo<SortingState>(
        () => [{ id: sortField, desc: sortDir === "desc" }],
        [sortField, sortDir],
    );

    // TanskStack table manual pagination.
    const pagination = useMemo<PaginationState>(
        () => ({ pageIndex: data.page - 1, pageSize: data.pageSize }),
        [data.page, data.pageSize],
    );

    // Set up the table columns.
    const columns = useMemo<ColumnDef<SponsorRow>[]>(
        () => [
            { id: "company", header: "Company" },
            { id: "tier", header: "Tier" },
            { id: "purchased", header: "Purchased", enableSorting: false },
            { id: "bonus", header: "Bonus", enableSorting: false },
            { id: "maximum", header: "Maximum", enableSorting: false },
            { id: "requestCount", header: "Requests" },
            { id: "scheduledCount", header: "Scheduled" },
        ],
        [],
    );

    // Handle sorting changes.
    const onSortingChange: OnChangeFn<SortingState> = (updater) => {
        const next = typeof updater === "function" ? updater(sorting) : updater;
        const s = next[0] ?? { id: sortField, desc: false };
        router.push(
            hrefWith({
                sort: s.id as SponsorSortField,
                dir: s.desc ? "desc" : "asc",
                page: 1,
            }),
        );
    };

    // Handle pagination changes.
    const onPaginationChange: OnChangeFn<PaginationState> = (updater) => {
        const next =
            typeof updater === "function" ? updater(pagination) : updater;
        router.push(hrefWith({ page: next.pageIndex + 1 }));
    };

    // Set up the table instance.
    const table = useReactTable({
        data: data.rows,
        columns,
        getCoreRowModel: getCoreRowModel(),
        manualSorting: true,
        manualPagination: true,
        enableSortingRemoval: false,
        pageCount: data.pageCount,
        state: { sorting, pagination },
        onSortingChange,
        onPaginationChange,
    });

    // Handler for changing the selected event.
    // Handler for navigating to a company's detail page. The active event is
    // global (cookie-backed), so no event param is needed on the URL.
    function goToSponsor(accountId: string) {
        router.push(`/admin/meetings/${encodeURIComponent(accountId)}`);
    }

    // Render the table with toolbar and modals.
    return (
        <div className="adm-page">
            <div className="adm-page-head">
                <h1 className="adm-page-title">Sponsor Meetings</h1>
            </div>

            <div className="adm-toolbar">
                <input
                    type="search"
                    className="adm-input adm-search"
                    placeholder="Search sponsors…"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                />
                <button
                    className="adm-new-btn adm-new-btn-primary"
                    disabled={!selectedEvent || isPending}
                    onClick={() => { setRunError(null); setShowRunModal(true); }}
                >
                    {isPending ? "Running…" : "Run Scheduling Engine"}
                </button>
                <button
                    className="adm-new-btn adm-new-btn-primary"
                    disabled={!selectedEvent || isPending}
                    onClick={() => { setPushAllError(null); setShowPushAllModal(true); }}
                >
                    {isPending ? "Working…" : "Push All to Cvent"}
                </button>
                <button
                    className="adm-new-btn adm-new-btn-danger"
                    disabled={!selectedEvent || isPending}
                    onClick={() => { setClearError(null); setShowClearModal(true); }}
                >
                    {isPending ? "Working…" : "Clear All Unsynced"}
                </button>
                <button
                    className="adm-new-btn adm-new-btn-danger-solid"
                    disabled={!selectedEvent || isPending}
                    onClick={() => { setUnpushError(null); setShowUnpushModal(true); }}
                >
                    {isPending ? "Working…" : "Unpush All Synced"}
                </button>
            </div>

            {showRunModal && selectedEvent && (
                <RunEngineModal
                    eventCode={selectedEvent}
                    isPending={isPending}
                    error={runError}
                    boothProblemCount={boothProblemCount}
                    onConfirm={handleRunEngine}
                    onCancel={() => setShowRunModal(false)}
                />
            )}

            {showPushAllModal && selectedEvent && (
                <PushAllModal
                    eventCode={selectedEvent}
                    isPending={isPending}
                    error={pushAllError}
                    onConfirm={handlePushAll}
                    onCancel={() => setShowPushAllModal(false)}
                />
            )}

            {showClearModal && selectedEvent && (
                <ClearUnsyncedModal
                    eventCode={selectedEvent}
                    isPending={isPending}
                    error={clearError}
                    onConfirm={handleClearUnsynced}
                    onCancel={() => setShowClearModal(false)}
                />
            )}

            {showUnpushModal && selectedEvent && (
                <UnpushAllModal
                    eventCode={selectedEvent}
                    isPending={isPending}
                    error={unpushError}
                    onConfirm={handleUnpushAll}
                    onCancel={() => setShowUnpushModal(false)}
                />
            )}

            {report && (
                <SchedulerReportPanel
                    report={report}
                    onDismiss={() => setReport(null)}
                />
            )}

            {syncReport && (
                <SyncReportPanel
                    report={syncReport}
                    onDismiss={() => setSyncReport(null)}
                />
            )}

            {maintenanceReport && (
                <MaintenanceReportPanel
                    report={maintenanceReport}
                    onDismiss={() => setMaintenanceReport(null)}
                />
            )}

            <table className="adm-table">
                <SortableHeaders table={table} actionsColumnId="__none__" />
                <tbody>
                    {data.rows.length === 0 ? (
                        <tr>
                            <td colSpan={COL_COUNT} className="adm-empty">
                                {query
                                    ? "No sponsors match your search."
                                    : selectedEvent
                                      ? "No sponsors found for this event."
                                      : "No events found. Add meeting requests first."}
                            </td>
                        </tr>
                    ) : (
                        data.rows.map((row) => (
                            <SponsorRow
                                key={row.accountId}
                                row={row}
                                onView={() => goToSponsor(row.accountId)}
                            />
                        ))
                    )}
                </tbody>
            </table>

            <TablePagination
                table={table}
                total={data.total}
                noun="sponsor"
                busy={false}
            />

            {/* Every sponsor, request or scheduled meeting for the event, whatever the search, sort and page. */}
            {selectedEvent && (
                <div className="adm-download-row">
                    <DownloadMenu
                        items={[
                            { label: "Overview", href: exportHref("sponsors") },
                            { label: "All requests", href: exportHref("requests") },
                            { label: "All scheduled", href: exportHref("sponsor-meetings") },
                        ]}
                    />
                </div>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// SponsorRow — one row in the sponsor list.
// ---------------------------------------------------------------------------

function SponsorRow({
    row,
    onView,
}: {
    row: SponsorRow;
    onView: () => void;
}) {
    // The target for both progress bars is the company's maximum, the same number the scheduler uses.
    const total = row.maximum;
    const requestPercent = total > 0 ? Math.round((row.requestCount / total) * 100) : 0;
    const scheduledPercent = total > 0 ? Math.round((row.scheduledCount / total) * 100) : 0;

    // Render the sponsor row with company, tier, purchased, bonus and maximum meetings, and
    // progress bars for requested vs. scheduled meetings against the maximum.
    return (
        <tr className="adm-row adm-row-clickable" onClick={onView}>
            <td>
                <div className="adm-party-name">{row.company}</div>
            </td>
            <td>
                <TierPill tier={row.sponsorTier} />
            </td>
            <td className="adm-mono">{row.purchased ?? "—"}</td>
            <td className="adm-mono-dim">
                {row.bonus !== null && row.bonus > 0 ? `+${row.bonus}` : "—"}
            </td>
            <td className="adm-mono">
                {row.maximum}
                {row.maximumFromTier && (
                    <span className="adm-mono-dim" title="All three Salesforce meeting counts are blank, so this is the tier count.">
                        {" "}from tier
                    </span>
                )}
            </td>
            <td>
                <ProgressCell count={row.requestCount} total={total} percent={requestPercent} />
            </td>
            <td>
                <ProgressCell count={row.scheduledCount} total={total} percent={scheduledPercent} />
            </td>
        </tr>
    );
}

// ---------------------------------------------------------------------------
// PushAllModal — confirmation dialog for the event-wide bulk push.
// ---------------------------------------------------------------------------

function PushAllModal({
    eventCode,
    isPending,
    error,
    onConfirm,
    onCancel,
}: {
    eventCode: string;
    isPending: boolean;
    error: string | null;
    onConfirm: () => void;
    onCancel: () => void;
}) {
    return (
        <ConfirmModal
            title="Push All to Cvent?"
            confirmLabel="Push All"
            pendingLabel="Pushing…"
            isPending={isPending}
            error={error}
            onConfirm={onConfirm}
            onCancel={onCancel}
        >
            <p className="adm-modal-body">
                This will push all un-synced portal meetings for{" "}
                <strong>{eventCode}</strong>{" "}
                to Cvent, including meetings that have been modified since their
                last push.
            </p>
        </ConfirmModal>
    );
}

// ---------------------------------------------------------------------------
// ClearUnsyncedModal — confirmation dialog for deleting all un-synced meetings.
// ---------------------------------------------------------------------------

function ClearUnsyncedModal({
    eventCode,
    isPending,
    error,
    onConfirm,
    onCancel,
}: {
    eventCode: string;
    isPending: boolean;
    error: string | null;
    onConfirm: () => void;
    onCancel: () => void;
}) {
    return (
        <ConfirmModal
            title="Clear All Unsynced Meetings?"
            confirmLabel="Clear Unsynced"
            pendingLabel="Clearing…"
            tone="danger"
            isPending={isPending}
            error={error}
            onConfirm={onConfirm}
            onCancel={onCancel}
        >
            <p className="adm-modal-body">
                This permanently deletes every sponsor meeting for{" "}
                <strong>{eventCode}</strong>{" "}
                that has not been pushed to Cvent. Meetings already synced to
                Cvent are kept. This cannot be undone.
            </p>
        </ConfirmModal>
    );
}

// ---------------------------------------------------------------------------
// UnpushAllModal — confirmation dialog for cancelling all synced Cvent
// appointments while keeping the meetings in the DB.
// ---------------------------------------------------------------------------

function UnpushAllModal({
    eventCode,
    isPending,
    error,
    onConfirm,
    onCancel,
}: {
    eventCode: string;
    isPending: boolean;
    error: string | null;
    onConfirm: () => void;
    onCancel: () => void;
}) {
    return (
        <ConfirmModal
            title="Unpush All Synced Meetings?"
            confirmLabel="Unpush All"
            pendingLabel="Unpushing…"
            tone="danger"
            isPending={isPending}
            error={error}
            onConfirm={onConfirm}
            onCancel={onCancel}
        >
            <p className="adm-modal-body">
                This cancels the Cvent appointment behind every synced sponsor meeting
                for <strong>{eventCode}</strong>. The meetings stay in the
                portal but return to un-synced. This cannot be undone.
            </p>
        </ConfirmModal>
    );
}

// ---------------------------------------------------------------------------
// RunEngineModal — confirmation dialog for the scheduling engine run.
// ---------------------------------------------------------------------------

function RunEngineModal({
    eventCode,
    isPending,
    error,
    boothProblemCount,
    onConfirm,
    onCancel,
}: {
    eventCode: string;
    isPending: boolean;
    error: string | null;
    boothProblemCount: number | null;
    onConfirm: () => void;
    onCancel: () => void;
}) {
    const boothWarning = runBoothWarning(boothProblemCount);
    return (
        <ConfirmModal
            title="Run Scheduling Engine?"
            confirmLabel="Run Engine"
            pendingLabel="Running…"
            isPending={isPending}
            error={error}
            onConfirm={onConfirm}
            onCancel={onCancel}
        >
            <p className="adm-modal-body">
                This will replace all un-pushed sponsor meetings for{" "}
                <strong>{eventCode}</strong>{" "}
                with fresh engine output. Meetings already pushed to Cvent are
                preserved and count against per-sponsor caps.
            </p>
            {/* Companies with a booth problem get no meetings, so say so before running. */}
            {boothWarning && (
                <div className="adm-modal-warn-at" role="alert" style={{ marginBottom: 16 }}>
                    {boothWarning} See the{" "}
                    <Link href="/admin/booths">Sponsor Booths</Link> page.
                </div>
            )}
        </ConfirmModal>
    );
}
