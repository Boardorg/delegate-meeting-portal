import { describe, test, expect } from "vitest";
import { toCsv, type CsvColumn, type CsvValue } from "./csv";

// ---------------------------------------------------------------------------
// toCsv, the writer behind every admin download.
// ---------------------------------------------------------------------------

type Row = { value: CsvValue };

const ONE_COLUMN: CsvColumn<Row>[] = [{ header: "Value", value: (r) => r.value }];

/**
 * Writes one value as a one-column CSV and returns its data cell as written.
 *
 * @param {CsvValue} value - The value to write.
 * @returns {string} The cell's text in the file.
 */
function cellOf(value: CsvValue): string {
    const csv = toCsv([{ value }], ONE_COLUMN);
    return csv.slice("\uFEFFValue\r\n".length, -2);
}

describe("toCsv layout", () => {
    test("AC1: writes a byte-order mark, a header row and one CRLF line per row", () => {
        const rows = [
            { name: "Ann", count: 1 },
            { name: "Bob", count: 2 },
        ];
        const columns: CsvColumn<(typeof rows)[number]>[] = [
            { header: "Name", value: (r) => r.name },
            { header: "Count", value: (r) => r.count },
        ];

        expect(toCsv(rows, columns)).toBe("\uFEFFName,Count\r\nAnn,1\r\nBob,2\r\n");
    });

    test("AC1: writes only the header row when there are no rows", () => {
        expect(toCsv([], ONE_COLUMN)).toBe("\uFEFFValue\r\n");
    });
});

describe("toCsv quoting", () => {
    test("AC2: quotes a field with a comma, a quote, CR or LF, and doubles quotes inside it", () => {
        expect(cellOf("Smith, Ann")).toBe('"Smith, Ann"');
        expect(cellOf('The "Big" Co')).toBe('"The ""Big"" Co"');
        expect(cellOf("line one\nline two")).toBe('"line one\nline two"');
        expect(cellOf("line one\rline two")).toBe('"line one\rline two"');
    });

    test("AC2: leaves other fields unquoted, including accented names", () => {
        expect(cellOf("José Müller")).toBe("José Müller");
        expect(cellOf("Plain text")).toBe("Plain text");
    });
});

describe("toCsv formula guard", () => {
    test("AC3: prefixes a text cell that starts with =, +, -, @, tab or CR with a quote mark", () => {
        expect(cellOf("=SUM(A1)")).toBe("'=SUM(A1)");
        expect(cellOf("+1 555")).toBe("'+1 555");
        expect(cellOf("-dash")).toBe("'-dash");
        expect(cellOf("@handle")).toBe("'@handle");
        expect(cellOf("\tTabbed")).toBe("'\tTabbed");
        // A CR also needs quoting, after the prefix.
        expect(cellOf("\rReturn")).toBe("\"'\rReturn\"");
    });

    test("AC3: writes a negative number as a number", () => {
        expect(cellOf(-5)).toBe("-5");
        expect(cellOf(0)).toBe("0");
    });

    test("AC3: leaves text with those characters later on alone", () => {
        expect(cellOf("A-B")).toBe("A-B");
    });
});

describe("toCsv empty and true or false values", () => {
    test("AC4: writes null and undefined as empty cells", () => {
        expect(cellOf(null)).toBe("");
        expect(cellOf(undefined)).toBe("");
    });

    test("AC4: writes true as Yes and false as an empty cell", () => {
        expect(cellOf(true)).toBe("Yes");
        expect(cellOf(false)).toBe("");
    });
});
