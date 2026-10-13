export type Customer = {
  id: string;
  name: string;
  phone: string;
  billed: number;
  paid: number;
  pending: number;
  visits: number;
};
export type Player = {
  id: string;
  customer_id: string;
  name: string;
  position: number;
  left_at: string | null;
  accrued_amount: number;
};
export type Frame = { id: string; loser: number | null };
export type Allocation = {
  id: string;
  customer_id: string;
  player_name: string;
  amount: number;
  paid: number;
};
export type Session = {
  id: string;
  table_id: number;
  table_name: string;
  billing: "time" | "frame";
  rate: number;
  started_at: string;
  ended_at: string | null;
  status: "running" | "billed" | "cancelled";
  revision: number;
  settlement: "split" | "ltp";
  payer: number | null;
  players: Player[];
  frames: Frame[];
  frame_count: number;
  total: number;
  paid: number;
  allocations: Allocation[];
  cancel_reason: string | null;
};
export type Table = {
  id: number;
  name: string;
  hourly_rate: number;
  frame_rate: number;
  session: Session | null;
};
export type State = {
  month: string;
  staff: boolean;
  serverTime: string;
  settings: { name: string; address: string; logo_url: string };
  tables: Table[];
  customers: Customer[];
  bills: Session[];
  summary: {
    sales: number;
    sessions: number;
    collected: number;
    cash: number;
    upi: number;
    pending: number;
    today_sales: number;
    today_collected: number;
  };
  daily: { day: string; sales: number; collected: number }[];
  tableReport: { id: number; name: string; sessions: number; sales: number }[];
  payments: {
    id: string;
    customer_id: string;
    player_name: string;
    amount: number;
    method: string;
    created_at: string;
    session_id: string;
  }[];
  billsLimited: boolean;
};
