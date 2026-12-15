// ---------------------------------------------------------------------------
// CSV writing for the admin downloads.
//
// Pure, so it can be tested without the database or Cvent.
// Each download declares its columns as a header plus a function that reads the cell from a row.
// ---------------------------------------------------------------------------

/** A value that can go in one CSV cell. */
export type CsvCell = string | number | boolean | null | undefined;

/** One column of a download: its header and how to read its cell from a row. */
export type CsvColumn<T> = { header: string; value: (row: T) => CsvCell };

/** Text a spreadsheet would run as a formula when it starts a cell. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * Writes one value as a CSV cell.
 * Blank values are empty, and true and false are written as Yes and No.
 * Text that a spreadsheet would run as a formula gets a leading apostrophe, so a name can't run code in Excel.
 * Cells with a comma, quote or line break are quoted.
 *
 * @param {CsvCell} value - The value.
 * @returns {string} The cell text.
 */
export function csvCell(value: CsvCell): string {
    if (value === null || value === undefined) return "";
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (typeof value === "number") return String(value);
    const text = FORMULA_START.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Writes rows as CSV text, with a header line first.
 * Lines end with CRLF, which Excel and Google Sheets both read.
 *
 * @param {CsvColumn<T>[]} columns - The columns, in order.
 * @param {T[]} rows - The rows.
 * @returns {string} The CSV text.
 */
export function toCsv<T>(columns: CsvColumn<T>[], rows: T[]): string {
    const lines = [columns.map((c) => csvCell(c.header)).join(",")];
    for (const row of rows) {
        lines.push(columns.map((c) => csvCell(c.value(row))).join(","));
    }
    return lines.join("\r\n") + "\r\n";
}

/**
 * Formats an ISO time as a YYYY-MM-DD date in the event's timezone.
 *
 * @param {string | null} iso - The ISO 8601 time, or null.
 * @param {string} timeZone - The event's IANA timezone.
 * @returns {string} The date, or an empty string for null.
 */
export function csvDate(iso: string | null, timeZone: string): string {
    if (!iso) return "";
    return new Date(iso).toLocaleDateString("en-CA", { timeZone });
}

/**
 * Formats an ISO time as a clock time like "9:00 AM" in the event's timezone.
 * Node puts a narrow no-break space before AM and PM, so it is swapped for a plain space.
 *
 * @param {string | null} iso - The ISO 8601 time, or null.
 * @param {string} timeZone - The event's IANA timezone.
 * @returns {string} The time, or an empty string for null.
 */
export function csvTime(iso: string | null, timeZone: string): string {
    if (!iso) return "";
    return new Date(iso)
        .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone })
        .replace(/\s/g, " ");
}

/**
 * Builds a download's file name from the event, the download's name and today's date.
 * Characters that don't belong in a file name are swapped for dashes, and dashes at the end are dropped.
 *
 * @param {string} eventCode - The event.
 * @param {string} name - The download's name, such as "requests".
 * @param {Date} [now] - Today. Defaults to the current time.
 * @returns {string} The file name, such as "EVT1-requests-2026-12-04.csv".
 */
export function csvFilename(eventCode: string, name: string, now: Date = new Date()): string {
    const safe = `${eventCode}-${name}`.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/-+$/, "");
    return `${safe}-${now.toISOString().slice(0, 10)}.csv`;
}
