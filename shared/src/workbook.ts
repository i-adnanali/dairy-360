/** What the "Download a month" dialog shows before the file is made. */
export interface WorkbookCheck {
  /** YYYY-MM: the month on the stepper, also while "all" is chosen. */
  month: string;
  range: "month" | "all";
  /** "October 2026", or "September to November 2026" for "all". */
  label: string;
  /** The label "all" has, or would have. */
  allLabel: string;
  /** The stepper's two ends, YYYY-MM. */
  firstMonth: string;
  currentMonth: string;
  /** `month` is the current one, so it is not finished. */
  inProgress: boolean;
  filename: string;
  /** Whole sentences. The file's Summary tab prints the same ones. */
  open: string[];
  /** Kinds of record with nothing in the range. Not a fault: there may have been nothing to record. */
  noRecord: string[];
}
