export interface FeedSource {
  kind: string;
  ref_id: string | null;
}
export interface FeedLine {
  id?: string;
  item_id: string;
  quantity: number | null;
  unit: string | null;
  preparation: string;
  recipients: string;
  animal_ids: string[];
  recipients_confirmed: boolean;
  sources: FeedSource[];
  purpose: string | null;
  notes: string | null;
}
export interface FeedRecord {
  id: string;
  revision: number;
  label: string;
  category: string;
  archived: boolean;
  notes: string | null;
  plot: string | null;
  acreage: number | null;
  status: string;
  sowing_on: string | null;
  sowing_precision: string | null;
  cutting_start_on: string | null;
  cutting_start_precision: string | null;
  cutting_end_on: string | null;
  cutting_end_precision: string | null;
  crop_id: string;
  item_id: string;
  on: string;
  /** "month" where only a purchase's month is known, stored as its 1st; otherwise empty. */
  on_precision?: string | null;
  supplier: string | null;
  /** Counted in sacks: how many, and what each weighs. An item's `sack_kg` is what its sack usually weighs. */
  sacks?: number | null;
  sack_kg?: number | null;
  quantity: number | null;
  unit: string | null;
  pricing: string;
  basis_quantity: number | null;
  basis_price_minor: number | null;
  basis_unit: string | null;
  goods_minor: number | null;
  transport_minor: number;
  other_minor: number;
  total_minor: number | null;
  amount_minor: number | null;
  fresh_status: string;
  additional_status: string;
  assessment: string;
  completeness: string;
  lines: FeedLine[];
  source_form: string;
  recorded_by: string;
  source_ref: string | null;
  recorded_at: string;
  expenses?: FeedRecord[];
  supply_days?: string[];
  expense_minor?: number;
  /** Its expenses dated inside the overview's range; `expense_minor` is all it has cost. */
  expense_in_range_minor?: number;
  // A season's sale of standing fodder, and what has been paid against it.
  buyer: string;
  kanals: number | null;
  rate_minor: number | null;
  agreed_on: string | null;
  agreed_precision: string | null;
  sale_id: string;
  method: string;
  sales?: SaleView[];
  sales_summary?: SalesSummary;
}
/** One sale with the server's arithmetic. A null amount means no rate is agreed. */
export interface SaleView extends FeedRecord {
  due_minor: number | null;
  paid_minor: number;
  /** Positive: owes. Negative: in credit. */
  balance_minor: number | null;
  /** Newest first. */
  payments: FeedRecord[];
}
/** The server half is feed-sales.ts, which says what each figure counts. */
export interface SalesSummary {
  sales: number;
  unrated: number;
  kanals_sold: number;
  kanals_total: number | null;
  kanals_kept: number | null;
  kanals_over: number;
  due_minor: number;
  paid_minor: number;
  owed_minor: number;
  credit_minor: number;
  expense_minor: number;
  net_minor: number | null;
}
export const categories = ['fresh_fodder', 'silage', 'concentrate', 'addition', 'other'];
export function blankFeed(): FeedRecord {
  return {
    id: '',
    revision: 0,
    label: '',
    category: '',
    archived: false,
    notes: null,
    plot: null,
    acreage: null,
    status: 'growing',
    sowing_on: null,
    sowing_precision: null,
    cutting_start_on: null,
    cutting_start_precision: null,
    cutting_end_on: null,
    cutting_end_precision: null,
    crop_id: '',
    item_id: '',
    on: '',
    on_precision: null,
    supplier: null,
    sacks: null,
    sack_kg: null,
    quantity: null,
    unit: null,
    pricing: 'unknown',
    basis_quantity: null,
    basis_price_minor: null,
    basis_unit: null,
    goods_minor: null,
    transport_minor: 0,
    other_minor: 0,
    total_minor: null,
    amount_minor: null,
    fresh_status: '',
    additional_status: '',
    assessment: '',
    completeness: '',
    lines: [],
    source_form: '',
    recorded_by: '',
    source_ref: null,
    recorded_at: '',
    buyer: '',
    kanals: null,
    rate_minor: null,
    agreed_on: null,
    agreed_precision: null,
    sale_id: '',
    method: 'cash',
  };
}
export interface FeedDay {
  on: string;
  summary: FeedRecord | null;
}
export interface FeedOverview {
  from: string;
  to: string;
  days: FeedDay[];
  recorded: number;
  partial: number;
  unrecorded: number;
  assessments: Record<string, string[]>;
  own_days: number;
  purchased_days: number;
  mixed_days: number;
  purchase_cost_minor: number;
  unknown_costs: number;
  /** Purchases known only by a month this range covers in part: in no figure here. */
  month_only_left_out: number;
  expense_cost_minor: number;
  crops: FeedRecord[];
  quantities: {
    item_id: string;
    unit: string;
    quantity: number;
    unmeasured: number;
    cost_minor: number;
    unknown_costs: number;
    latest: { on: string; on_precision: string | null; quantity: number | null };
  }[];
}

// Wire entities have only their own fields. FeedRecord is the normalized editor
// state retained by the existing composite views, never an entity response DTO.
type FeedIdentity = Pick<FeedRecord, 'id' | 'revision' | 'notes' | 'source_form' | 'recorded_by' | 'source_ref' | 'recorded_at'>;
export type FeedItem = FeedIdentity & Pick<FeedRecord, 'label' | 'category' | 'archived' | 'sack_kg'>;
export type FeedCrop = FeedIdentity & Pick<FeedRecord, 'item_id' | 'plot' | 'acreage' | 'status' | 'sowing_on' | 'sowing_precision' | 'cutting_start_on' | 'cutting_start_precision' | 'cutting_end_on' | 'cutting_end_precision'>;
export type FeedExpense = FeedIdentity & Pick<FeedRecord, 'crop_id' | 'on' | 'category' | 'amount_minor'>;
export type FeedPurchase = FeedIdentity & Pick<FeedRecord, 'item_id' | 'on' | 'on_precision' | 'supplier' | 'sacks' | 'sack_kg' | 'quantity' | 'unit' | 'pricing' | 'basis_quantity' | 'basis_price_minor' | 'basis_unit' | 'goods_minor' | 'transport_minor' | 'other_minor' | 'total_minor'>;
export type FeedSale = FeedIdentity & Pick<FeedRecord, 'crop_id' | 'buyer' | 'kanals' | 'rate_minor' | 'agreed_on' | 'agreed_precision'>;
export type FeedSalePayment = FeedIdentity & Pick<FeedRecord, 'sale_id' | 'on' | 'amount_minor' | 'method'>;
export type FeedWireRecord = FeedItem | FeedCrop | FeedExpense | FeedPurchase | FeedSale | FeedSalePayment;
export function normalizeFeed(record: FeedWireRecord): FeedRecord {
  return { ...blankFeed(), ...structuredClone(record) };
}
