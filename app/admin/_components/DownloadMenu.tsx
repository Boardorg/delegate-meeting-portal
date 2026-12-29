"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { downloadAdminCsv, type AdminCsvKind } from "@/app/admin/exports/actions";

// ---------------------------------------------------------------------------
// DownloadMenu: the Download button under an admin table.
//
// With one option it is a plain button.
// With more it opens a small menu of downloads.
// The server builds the CSV text, and the browser saves it as a file.
// ---------------------------------------------------------------------------

/** One download in the menu. */
export type DownloadOption = { label: string; kind: AdminCsvKind };

type Props = {
    options: DownloadOption[];
    /** One company's Account id, for that company's meetings. */
    sponsorId?: string;
    /** Turns the button off, such as when no event is selected. */
    disabled?: boolean;
};

/**
 * Saves CSV text as a file in the browser.
 * The byte-order mark at the start tells Excel the file is UTF-8, so accented names show correctly.
 *
 * @param {string} filename - The file name.
 * @param {string} csv - The CSV text.
 */
function saveCsv(filename: string, csv: string): void {
    const blob = new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

/**
 * Renders the Download button, or a Download menu when there is more than one option.
 *
 * @param {Props} props - The downloads to offer.
 * @returns {JSX.Element} The button and any error.
 */
export default function DownloadMenu({ options, sponsorId, disabled }: Props) {
    const [open, setOpen] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [pending, startTransition] = useTransition();
    const ref = useRef<HTMLDivElement>(null);

    // Close the menu on a click outside it or on Escape.
    useEffect(() => {
        if (!open) return;
        const onClick = (e: MouseEvent) => {
            if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") setOpen(false);
        };
        document.addEventListener("mousedown", onClick);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("mousedown", onClick);
            document.removeEventListener("keydown", onKey);
        };
    }, [open]);

    /**
     * Fetches one download from the server and saves it.
     *
     * @param {AdminCsvKind} kind - Which download.
     */
    function download(kind: AdminCsvKind) {
        setOpen(false);
        setError(null);
        startTransition(async () => {
            try {
                const result = await downloadAdminCsv(kind, sponsorId);
                if (result.ok) saveCsv(result.filename, result.csv);
                else setError(result.error);
            } catch {
                setError("Error: the download couldn't be made. Try again in a few minutes.");
            }
        });
    }

    const single = options.length === 1;
    return (
        <div className="adm-download" ref={ref}>
            <button
                type="button"
                className="adm-new-btn"
                disabled={disabled || pending}
                aria-haspopup={single ? undefined : "menu"}
                aria-expanded={single ? undefined : open}
                onClick={() => (single ? download(options[0].kind) : setOpen((o) => !o))}
            >
                {pending ? "Preparing…" : single ? "Download" : "Download ▾"}
            </button>
            {open && !single && (
                <div className="adm-download-menu" role="menu">
                    {options.map((o) => (
                        <button
                            key={o.kind}
                            type="button"
                            role="menuitem"
                            className="adm-download-item"
                            onClick={() => download(o.kind)}
                        >
                            {o.label}
                        </button>
                    ))}
                </div>
            )}
            {error && <span className="adm-download-error">{error}</span>}
        </div>
    );
}
