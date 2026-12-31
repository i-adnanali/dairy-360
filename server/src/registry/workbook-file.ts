// Tables to an Excel file. The only file that knows the library.
import type { Cell as ExcelCell, Row } from "write-excel-file/universal-single-thread";
import type { Cell, ColumnKind, SheetTable } from "./workbook-milk";

const TWO_DECIMALS = "#,##0.00";
/** XML cannot hold these, so one of them pasted into a note would make Excel "repair" the file. */
const UNPRINTABLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

/** Excel's own limit for one cell. The library refuses the whole file over it. */
const LONGEST = 32_767, CUT = "… (cut: too long for Excel)";

function words(value: string): ExcelCell {
  const clean = value.replace(UNPRINTABLE, "");
  return { value: clean.length > LONGEST ? clean.slice(0, LONGEST - CUT.length) + CUT : clean, type: String };
}
/** Midnight UTC, which is what Excel stores: a farm date never moves with the laptop's time zone. */
const day = (on: string, format: string): ExcelCell => ({ value: new Date(`${on}T00:00:00.000Z`), type: Date, format });

function excelCell(cell: Cell, columnKind: ColumnKind): ExcelCell {
  const { value, kind } = cell !== null && typeof cell === "object" ? cell : { value: cell, kind: columnKind };
  if (value === null || value === "") return null;
  if (typeof value === "string") {
    if (kind === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return day(value, "d mmm yyyy");
    if (kind === "month" && /^\d{4}-\d{2}$/.test(value)) return day(value + "-01", "mmm yyyy");
    return words(value);
  }
  if (kind === "money") return { value: value / 100, type: Number, format: TWO_DECIMALS };
  if (kind === "litres") return { value, type: Number, format: TWO_DECIMALS };
  return { value, type: Number };
}

export async function workbookFile(sheets: SheetTable[]): Promise<Buffer> {
  // Loaded here so that a missing package breaks the download and not the app.
  // Not "/node": that entry cannot be loaded by Node 22.3.
  const { default: writeXlsxFile } = await import("write-excel-file/universal-single-thread");
  const file = await writeXlsxFile(
    sheets.map((s) => {
      const above: Row[] = s.notes.length ? [...s.notes.map((n) => [words(n)]), []] : [];
      const headings: Row = s.columns.map((c) => ({ value: c.heading.replace(UNPRINTABLE, ""), type: String, fontWeight: "bold" }));
      const rows: Row[] = s.rows.map((r) => r.map((cell, i) => excelCell(cell, s.columns[i].kind)));
      return {
        sheet: s.name,
        data: [...above, headings, ...(rows.length ? rows : [[words("Nothing recorded")]])],
        columns: s.columns.map((c) => ({ width: c.width })),
        stickyRowsCount: above.length + 1,
        orientation: "landscape" as const,
      };
    }),
  ).toArrayBuffer();
  return Buffer.from(file);
}
