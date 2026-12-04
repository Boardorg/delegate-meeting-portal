"use client";

import { useRef } from "react";

// ---------------------------------------------------------------------------
// DownloadMenu — a "Download ▾" button that opens a list of CSV downloads.
//
// Built on native <details> and <summary>, so it needs no dropdown library.
// Choosing a link starts its download and closes the menu.
// It sits below its table.
// ---------------------------------------------------------------------------

/** One download in the menu. */
export type DownloadMenuItem = { label: string; href: string };

/**
 * A menu of download links.
 *
 * @param {{ items: DownloadMenuItem[] }} props - The downloads, in order.
 * @returns {JSX.Element} The menu.
 */
export function DownloadMenu({ items }: { items: DownloadMenuItem[] }) {
    const ref = useRef<HTMLDetailsElement>(null);

    /** Closes the menu once a download is chosen. */
    function close() {
        ref.current?.removeAttribute("open");
    }

    return (
        <details ref={ref} className="adm-download-menu">
            <summary className="adm-new-btn adm-download-btn">Download ▾</summary>
            <ul className="adm-download-menu-list">
                {items.map((item) => (
                    <li key={item.href}>
                        <a className="adm-download-menu-item" href={item.href} download onClick={close}>
                            {item.label}
                        </a>
                    </li>
                ))}
            </ul>
        </details>
    );
}
