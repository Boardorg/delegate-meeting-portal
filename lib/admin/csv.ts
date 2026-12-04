// ---------------------------------------------------------------------------
// CSV writer for the admin downloads.
//
// Each download declares its columns as an array of CsvColumn in lib/admin/exports/.
// This file turns rows and columns into one RFC 4180 CSV string.
// It is pure, so it can be tested without the database or Cvent.
// ---------------------------------------------------------------------------

/** A value one cell can hold. */
export type CsvValue = string | number | boolean | null | undefined;

/** One column of a download: its header and how to read its value from a row. */
export type CsvColumn<T> = {
    header: string;
    value: (row: T) => CsvValue;
};

/** The UTF-8 byte-order mark, so Excel reads accented names correctly. */
const BOM = "\uFEFF";

/** Lines end with CRLF, as RFC 4180 asks. */
const CRLF = "\r\n";

/** First characters that make a spreadsheet read a text cell as a formula. */
const FORMULA_STARTS = ["=", "+", "-", "@", "\t", "\r"];

/**
 * Turns one value into the text of a cell, before quoting.
 * Null and undefined become empty cells.
 * True becomes "Yes" and false becomes an empty cell.
 * Numbers are written as they are.
 * A text cell that starts like a formula gets a leading quote mark, so a spreadsheet shows it as text.
 *
 * @param {CsvValue} value - The cell's value.
 * @returns {string} The cell's text.
 */
function cellText(value: CsvValue): string {
    if (value === null || value === undefined) return "";
    if (value === true) return "Yes";
    if (value === false) return "";
    if (typeof value === "number") return String(value);
    if (FORMULA_STARTS.some((c) => value.startsWith(c))) return `'${value}`;
    return value;
}

/**
 * Quotes a cell when it holds a comma, a quote, CR or LF.
 * Quotes inside the cell are doubled.
 *
 * @param {string} text - The cell's text.
 * @returns {string} The cell as it goes in the file.
 */
function quoteField(text: string): string {
    if (!/[",\r\n]/.test(text)) return text;
    return `"${text.replace(/"/g, '""')}"`;
}

/**
 * Writes rows as a CSV file, with a header row first.
 * The output starts with a byte-order mark, and every line ends with CRLF.
 *
 * @param {T[]} rows - The rows, in the order they should appear.
 * @param {CsvColumn<T>[]} columns - The columns, in order.
 * @returns {string} The CSV text.
 */
export function toCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
    const lines = [
        columns.map((c) => quoteField(cellText(c.header))),
        ...rows.map((row) => columns.map((c) => quoteField(cellText(c.value(row))))),
    ];
    return BOM + lines.map((cells) => cells.join(",") + CRLF).join("");
}
