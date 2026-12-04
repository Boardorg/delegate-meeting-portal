// ---------------------------------------------------------------------------
// DownloadButton — a link that downloads one admin CSV file.
//
// It points at the download route, /admin/export/[kind], which serves the
// whole list for the active event. It sits below its table.
// ---------------------------------------------------------------------------

/**
 * A "Download" link styled as an admin button.
 *
 * @param {{ href: string; label?: string }} props - The download URL, and the label when it isn't "Download".
 * @returns {JSX.Element} The link.
 */
export function DownloadButton({ href, label = "Download" }: { href: string; label?: string }) {
    return (
        <a className="adm-new-btn adm-download-btn" href={href} download>
            {label}
        </a>
    );
}
