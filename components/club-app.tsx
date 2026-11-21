"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  SquaresFour,
  Users,
  Receipt,
  ChartBar,
  LockSimple,
  LockSimpleOpen,
  ArrowUpRight,
  Plus,
  MagnifyingGlass,
  Wallet,
  Check,
  WarningCircle,
  ArrowsClockwise,
  DownloadSimple,
  GearSix,
  Printer,
  Phone,
  ArrowRight,
  CurrencyInr,
  Clock,
} from "@phosphor-icons/react";
import type { State, Customer, Session } from "@/lib/types";
import { money } from "@/lib/billing";
import TableCard, { type Act } from "./table-card";
import Modal, { ActionErrorContext } from "./dialog";
type Tab = "floor" | "customers" | "bills" | "reports";
const tabs = [
  { id: "floor" as Tab, label: "Floor", icon: SquaresFour },
  { id: "customers" as Tab, label: "Customers", icon: Users },
  { id: "bills" as Tab, label: "Bills", icon: Receipt },
  { id: "reports" as Tab, label: "Reports", icon: ChartBar },
];
const date = (value: string, short = false) =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    ...(short ? {} : { hour: "numeric", minute: "2-digit" }),
  }).format(new Date(value));
const monthLabel = (month: string) =>
  new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(month + "-01T00:00:00Z"));
const getMonth = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  return (
    parts.find((p) => p.type === "year")!.value +
    "-" +
    parts.find((p) => p.type === "month")!.value
  );
};
export default function ClubApp() {
  const [state, setState] = useState<State | null>(null),
    [tab, setTab] = useState<Tab>("floor"),
    [month, setMonth] = useState(getMonth),
    [now, setNow] = useState(Date.now()),
    [lastSync, setLastSync] = useState(0),
    [offset, setOffset] = useState(0),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [toast, setToast] = useState(""),
    [modal, setModal] = useState<"login" | "customer" | "settings" | null>(
      null,
    ),
    [profile, setProfile] = useState<Customer | null>(null),
    [receipt, setReceipt] = useState<Session | null>(null),
    [search, setSearch] = useState("");
  const [connected, setConnected] = useState(false);
  const etag = useRef("");
  const lockPending = useRef(false);
  const inFlight = useRef(false);
  const requestEpoch = useRef(0);
  const activeFetch = useRef<AbortController | null>(null);
  const retry = useRef<{ input: Record<string, unknown>; id: string } | null>(
    null,
  );
  const [retryVisible, setRetryVisible] = useState(false);
  const refresh = useCallback(
    async (force = false) => {
      if (force) {
        activeFetch.current?.abort();
        requestEpoch.current++;
        inFlight.current = false;
        etag.current = "";
      }
      if (inFlight.current) return;
      inFlight.current = true;
      const epoch = requestEpoch.current;
      const controller = new AbortController();
      activeFetch.current = controller;
      try {
        if (lockPending.current) {
          const logout = await fetch("/api/auth", {
            method: "DELETE",
            signal: controller.signal,
          });
          if (!logout.ok)
            throw new Error(
              "The desk is hidden. Retry locking before leaving this device.",
            );
          lockPending.current = false;
        }
        const response = await fetch("/api/state?month=" + month, {
          cache: "no-store",
          signal: controller.signal,
          headers: etag.current ? { "If-None-Match": etag.current } : {},
        });
        if (epoch !== requestEpoch.current) return;
        if (response.status === 304) {
          setLastSync(Date.now());
          setConnected(true);
          setError((previous) => (retry.current ? previous : ""));
          return;
        }
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error ?? "Could not load club data");
        etag.current = response.headers.get("etag") ?? "";
        if (!data.staff) {
          setProfile(null);
          setReceipt(null);
          setModal((previous) => (previous === "login" ? previous : null));
          setTab("floor");
          setSearch("");
        }
        setState(data);
        setOffset(new Date(data.serverTime).getTime() - Date.now());
        setLastSync(Date.now());
        setConnected(true);
        setError((previous) => (retry.current ? previous : ""));
        return data as State;
      } catch (e) {
        if (epoch === requestEpoch.current && !controller.signal.aborted) {
          setConnected(false);
          setError(e instanceof Error ? e.message : "Connection failed");
        }
      } finally {
        if (epoch === requestEpoch.current) {
          inFlight.current = false;
          activeFetch.current = null;
        }
      }
    },
    [month],
  );
  useEffect(() => {
    refresh();
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 3000);
    const onFocus = () => refresh();
    const onOffline = () => {
      setConnected(false);
      setError("Connection lost. Reconnect before making changes.");
    };
    const onOnline = () => {
      setConnected(false);
      refresh(true);
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      clearInterval(interval);
      activeFetch.current?.abort();
      requestEpoch.current++;
      inFlight.current = false;
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [refresh]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(timeout);
  }, [toast]);
  const act: Act = async (input, success) => {
    if (busy) return false;
    if (
      !navigator.onLine ||
      !connected ||
      !lastSync ||
      Date.now() - lastSync > 12000
    ) {
      setError("Reconnect and sync the desk before making changes.");
      return false;
    }
    setBusy(true);
    setError("");
    const pending = retry.current;
    if (pending && JSON.stringify(pending.input) !== JSON.stringify(input)) {
      setError("Retry the previous action first so it is not saved twice");
      setBusy(false);
      return false;
    }
    const id = pending?.id ?? crypto.randomUUID();
    try {
      retry.current = { input, id };
      const response = await fetch("/api/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...input }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status < 500) {
          retry.current = null;
          setRetryVisible(false);
        }
        if (response.status === 401) {
          setModal("login");
          setProfile(null);
          setReceipt(null);
          setTab("floor");
          setState(null);
        }
        throw new Error(data.error ?? "Could not save changes");
      }
      retry.current = null;
      setRetryVisible(false);
      await refresh(true);
      if (success) setToast(success);
      else if (typeof data.playerBill === "number")
        setToast(data.playerName + " left · Bill " + money(data.playerBill));
      return true;
    } catch (e) {
      if (retry.current) setRetryVisible(true);
      setError(e instanceof Error ? e.message : "Could not save changes");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const staff = !!state?.staff;
  const stale = !connected || (!!lastSync && now - lastSync > 12000);
  const disabled = busy || stale || retryVisible || !!error;
  const active = state?.tables.filter((t) => !!t.session).length ?? 0;
  const customers = (state?.customers ?? []).filter((c) =>
    (c.name + " " + c.phone).toLowerCase().includes(search.toLowerCase()),
  );
  const bills = (state?.bills ?? []).filter((b) =>
    (b.table_name + " " + b.players.map((p) => p.name).join(" "))
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const navigate = (next: Tab) => {
    setTab(next);
    setSearch("");
  };
  return (
    <ActionErrorContext.Provider value={error}>
      <header className="app-header">
        <div className="header-inner">
          <a className="brand" href="/" aria-label="Club floor">
            {state?.settings.logo_url ? (
              <img
                src={state.settings.logo_url}
                alt="Club logo"
                className="brand-logo"
              />
            ) : (
              <span className="brand-badge">8</span>
            )}
            <span>
              <strong>{state?.settings.name ?? "Snooker's Club"}</strong>
              <span className="brand-location">
                {state?.settings.address || "Shadnagar, Telangana"}
              </span>
            </span>
          </a>
          <nav className="desktop-nav" aria-label="Main navigation">
            {tabs.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                aria-current={tab === id ? "page" : undefined}
                className={tab === id ? "nav-current" : ""}
                disabled={!staff && id !== "floor"}
                onClick={() => navigate(id)}
              >
                <Icon size={19} weight={tab === id ? "fill" : "regular"} />
                {label}
              </button>
            ))}
          </nav>
          <div className="header-actions">
            {staff && (
              <button
                className="icon-button settings-trigger"
                aria-label="Club and table settings"
                onClick={() => setModal("settings")}
              >
                <GearSix size={21} />
              </button>
            )}
            <button
              className={
                "button staff-button " + (staff ? "subtle" : "outline")
              }
              onClick={async () => {
                if (staff) {
                  activeFetch.current?.abort();
                  requestEpoch.current++;
                  inFlight.current = false;
                  lockPending.current = true;
                  setState(null);
                  setConnected(false);
                  setError("");
                  setTab("floor");
                  setSearch("");
                  setProfile(null);
                  setReceipt(null);
                  await refresh(true);
                } else setModal("login");
              }}
            >
              {staff ? <LockSimpleOpen size={17} /> : <LockSimple size={17} />}
              <span>{staff ? "Lock desk" : "Staff access"}</span>
            </button>
          </div>
        </div>
      </header>
      <main id="main" className="main">
        <div className="page-heading">
          <div>
            <div className="eyebrow page-kicker">
              THE CLUB DESK <span> / </span> SHADNAGAR
            </div>
            <h1>
              {tab === "floor"
                ? "On the floor"
                : tab === "customers"
                  ? "Your regulars"
                  : tab === "bills"
                    ? "The bill book"
                    : "The month, at a glance"}
            </h1>
            <p>
              {tab === "floor"
                ? staff
                  ? "Start a game. Keep the score. Leave the maths to us."
                  : "Three tables. Check what’s free before you come in."
                : tab === "customers"
                  ? "Every player, every visit, every balance."
                  : tab === "bills"
                    ? "A clear record of every game and what’s been paid."
                    : "Sales, collections and outstanding balances, kept separate."}
            </p>
          </div>
          <div className="heading-side">
            {tab === "floor" ? (
              <>
                <div
                  className={
                    "sync-indicator " + (stale || error ? "sync-stale" : "")
                  }
                >
                  <i />
                  {!lastSync
                    ? "Connecting"
                    : stale || error
                      ? "Connection interrupted"
                      : "Live across devices"}
                </div>
                <span className="muted heading-date">
                  {new Intl.DateTimeFormat("en-IN", {
                    weekday: "short",
                    day: "numeric",
                    month: "long",
                    timeZone: "Asia/Kolkata",
                  }).format(new Date(now))}
                </span>
              </>
            ) : tab === "customers" ? (
              <button
                className="button primary"
                onClick={() => setModal("customer")}
              >
                <Plus size={18} />
                Add customer
              </button>
            ) : (
              <label className="month-picker">
                <span className="sr-only">Report month</span>
                <input
                  type="month"
                  value={month}
                  min="2020-01"
                  max="2100-12"
                  onChange={(e) => {
                    if (e.target.value) setMonth(e.target.value);
                  }}
                />
              </label>
            )}
          </div>
        </div>
        {error && (
          <div className="error-banner" role="alert">
            <WarningCircle size={20} />
            <span>
              {error}
              {stale ? " Changes are disabled until the desk reconnects." : ""}
            </span>
            <button
              className="text-button"
              disabled={busy}
              onClick={() =>
                retry.current
                  ? act(retry.current.input, "Saved successfully")
                  : refresh()
              }
            >
              <ArrowsClockwise size={16} />
              Retry
            </button>
          </div>
        )}
        {!state ? (
          <div className="loading-floor" aria-label="Loading club desk">
            {[1, 2, 3].map((i) => (
              <div className="skeleton-card" key={i}>
                <div />
                <div />
                <div />
              </div>
            ))}
          </div>
        ) : (
          <>
            {tab === "floor" && (
              <>
                <div className="floor-overview">
                  <div className="floor-capacity">
                    <span className="capacity-dot" />
                    <strong>
                      {3 - active}
                      <span> / 3</span>
                    </strong>
                    <span>tables available</span>
                    <span className="capacity-divider" />
                    <span>{active} in play</span>
                  </div>
                  {staff && (
                    <div className="quick-stats">
                      <div>
                        <span>Today’s sales</span>
                        <strong>{money(state.summary.today_sales)}</strong>
                      </div>
                      <div>
                        <span>Collected today</span>
                        <strong>{money(state.summary.today_collected)}</strong>
                      </div>
                      <button onClick={() => navigate("customers")}>
                        <span>
                          Pending balances <ArrowUpRight size={14} />
                        </span>
                        <strong
                          className={
                            state.summary.pending ? "amount-pending" : ""
                          }
                        >
                          {money(state.summary.pending)}
                        </strong>
                      </button>
                    </div>
                  )}
                </div>
                <section className="table-grid" aria-label="Club tables">
                  {state.tables.map((table) => (
                    <TableCard
                      key={table.id}
                      table={table}
                      customers={state.customers ?? []}
                      staff={staff}
                      now={now + offset}
                      disabled={disabled}
                      act={act}
                    />
                  ))}
                </section>
                <div className="floor-note">
                  <Check size={17} />
                  <span>
                    {staff
                      ? "Leave bills that player. Stop saves the remaining bills."
                      : "Staff manage table timing and billing from the same desk."}
                  </span>
                  {staff && (
                    <button
                      className="text-button"
                      onClick={() => setModal("settings")}
                    >
                      Edit tables <ArrowRight size={15} />
                    </button>
                  )}
                </div>
              </>
            )}
            {tab === "customers" && staff && (
              <>
                <div className="section-toolbar">
                  <div className="search-field">
                    <MagnifyingGlass size={18} />
                    <input
                      aria-label="Search customers"
                      placeholder="Find a name or phone number"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                  <span className="muted">
                    {state.customers.length} customer
                    {state.customers.length === 1 ? "" : "s"}
                  </span>
                </div>
                {!customers.length ? (
                  <Empty
                    icon={Users}
                    title={
                      search
                        ? "No matching customers"
                        : "Your first regular is next"
                    }
                    text={
                      search
                        ? "Try a different name or number."
                        : "Add a customer here, or enter a new name when starting a table."
                    }
                  />
                ) : (
                  <div className="list-panel">
                    <div className="customer-table-head">
                      <span>Customer</span>
                      <span>Visits</span>
                      <span>Total paid</span>
                      <span>Pending</span>
                      <span />
                    </div>
                    {customers.map((c) => (
                      <div className="customer-row" key={c.id}>
                        <button
                          className="customer-name"
                          onClick={() => setProfile(c)}
                        >
                          <span className="avatar">{c.name.slice(0, 1)}</span>
                          <span>
                            <strong>{c.name}</strong>
                            <small>{c.phone || "No phone added"}</small>
                          </span>
                        </button>
                        <span className="customer-visits">{c.visits}</span>
                        <span className="customer-paid">{money(c.paid)}</span>
                        <strong className={c.pending ? "amount-pending" : ""}>
                          {money(c.pending)}
                        </strong>
                        <button
                          className="button small outline"
                          onClick={() => setProfile(c)}
                        >
                          {c.pending ? "Record payment" : "View profile"}
                          <ArrowRight size={15} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
            {tab === "bills" && staff && (
              <>
                <div className="section-toolbar">
                  <div className="search-field">
                    <MagnifyingGlass size={18} />
                    <input
                      aria-label="Search bills"
                      placeholder="Find a player or table"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                  <span className="muted">{monthLabel(month)}</span>
                </div>
                {!bills.length ? (
                  <Empty
                    icon={Receipt}
                    title={
                      search
                        ? "No matching bills"
                        : "A fresh page in the bill book"
                    }
                    text={
                      search
                        ? "Try a different name or table."
                        : "Completed games will appear here with each player’s share."
                    }
                  />
                ) : (
                  <div className="bill-list">
                    {bills.map((b) => (
                      <article className="bill-row" key={b.id}>
                        <div className="bill-icon">
                          <Receipt size={22} />
                        </div>
                        <button
                          className="bill-title"
                          onClick={() => setReceipt(b)}
                        >
                          <strong>
                            {b.table_name}
                            <span className="bill-code">
                              #{b.id.slice(0, 6).toUpperCase()}
                            </span>
                          </strong>
                          <span>
                            {b.players.map((p) => p.name).join(" · ")}
                          </span>
                          <small>
                            {date(b.ended_at!)} ·{" "}
                            {b.billing === "frame"
                              ? b.frame_count + " frames"
                              : Math.ceil(
                                  (new Date(b.ended_at!).getTime() -
                                    new Date(b.started_at).getTime()) /
                                    60000,
                                ) + " min"}{" "}
                            ·{" "}
                            {b.settlement === "ltp"
                              ? "Loser pays"
                              : "Split equally"}
                          </small>
                        </button>
                        <div className="bill-amount">
                          <strong>{money(b.total)}</strong>
                          <span
                            className={
                              "bill-status " +
                              (b.status === "cancelled"
                                ? "cancelled"
                                : b.total > b.paid
                                  ? "pending"
                                  : "paid")
                            }
                          >
                            {b.status === "cancelled"
                              ? "Cancelled"
                              : b.total > b.paid
                                ? money(b.total - b.paid) + " pending"
                                : "Paid"}
                          </span>
                        </div>
                        <div className="bill-actions">
                          {b.status === "billed" && b.total > b.paid && (
                            <>
                              <button
                                className="button small primary"
                                disabled={disabled}
                                onClick={() =>
                                  act(
                                    {
                                      type: "pay_bill",
                                      sessionId: b.id,
                                      method: "cash",
                                    },
                                    "Cash payment recorded",
                                  )
                                }
                              >
                                Paid cash
                              </button>
                              <button
                                className="button small outline"
                                disabled={disabled}
                                onClick={() =>
                                  act(
                                    {
                                      type: "pay_bill",
                                      sessionId: b.id,
                                      method: "upi",
                                    },
                                    "UPI payment recorded",
                                  )
                                }
                              >
                                Paid UPI
                              </button>
                            </>
                          )}
                          <button
                            className="icon-button"
                            aria-label={"View bill " + b.id.slice(0, 6)}
                            onClick={() => setReceipt(b)}
                          >
                            <ArrowUpRight size={20} />
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
                {state.billsLimited && (
                  <p className="muted">
                    Showing the latest 1,000 bills. Monthly report totals
                    include all bills.
                  </p>
                )}
              </>
            )}
            {tab === "reports" && staff && (
              <Reports state={state} month={month} />
            )}
          </>
        )}
        <footer className="app-footer">
          <span>
            Snooker’s Club Shadnagar <span className="footer-dot">·</span>{" "}
            {staff ? "Staff desk" : "Public floor"}
          </span>
          <span>
            {lastSync
              ? "Synced " +
                new Intl.DateTimeFormat("en-IN", {
                  hour: "numeric",
                  minute: "2-digit",
                  timeZone: "Asia/Kolkata",
                }).format(new Date(lastSync))
              : "Connecting"}{" "}
            <span className="footer-dot">·</span> India time
          </span>
        </footer>
      </main>
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            className={tab === id ? "nav-current" : ""}
            aria-current={tab === id ? "page" : undefined}
            disabled={!staff && id !== "floor"}
            onClick={() => navigate(id)}
          >
            <Icon size={22} weight={tab === id ? "fill" : "regular"} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      {toast && (
        <div className="toast" role="status">
          <Check size={19} />
          {toast}
        </div>
      )}
      {modal === "login" && (
        <Login
          onClose={() => setModal(null)}
          onSuccess={async () => {
            lockPending.current = false;
            setModal(null);
            await refresh(true);
            setToast("Staff desk unlocked");
          }}
        />
      )}
      {modal === "customer" && (
        <CustomerEditor
          disabled={disabled}
          act={act}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "settings" && state?.staff && (
        <Settings
          state={state}
          act={act}
          disabled={disabled}
          onClose={() => setModal(null)}
        />
      )}
      {profile && state?.staff && (
        <Profile
          customer={state.customers.find((c) => c.id === profile.id) ?? profile}
          state={state}
          act={act}
          disabled={disabled}
          onClose={() => setProfile(null)}
        />
      )}
      {receipt && state?.staff && (
        <BillReceipt
          bill={state.bills.find((b) => b.id === receipt.id) ?? receipt}
          clubName={state.settings.name}
          onClose={() => setReceipt(null)}
        />
      )}
    </ActionErrorContext.Provider>
  );
}
function Empty({
  icon: Icon,
  title,
  text,
}: {
  icon: typeof Users;
  title: string;
  text: string;
}) {
  return (
    <div className="empty-state">
      <span>
        <Icon size={32} />
      </span>
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  );
}
function Login({
  onClose,
  onSuccess,
}: {
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [password, setPassword] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <Modal
      title="Unlock the staff desk"
      description="Manage tables, customers and club accounts."
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            const r = await fetch("/api/auth", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ password }),
            });
            const d = await r.json();
            if (!r.ok) throw new Error(d.error);
            onSuccess();
          } catch (e) {
            setError(e instanceof Error ? e.message : "Could not sign in");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="form-field">
          Staff password
          <input
            required
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="button primary full" disabled={busy}>
          {busy ? "Unlocking…" : "Unlock desk"}
          <ArrowRight size={18} />
        </button>
        <p className="fine-print">
          This device stays unlocked for 12 hours. Lock it when you’re done.
        </p>
      </form>
    </Modal>
  );
}
function CustomerEditor({
  act,
  onClose,
  disabled,
  customer,
}: {
  act: Act;
  onClose: () => void;
  disabled: boolean;
  customer?: Customer;
}) {
  const [name, setName] = useState(customer?.name ?? ""),
    [phone, setPhone] = useState(customer?.phone ?? "");
  return (
    <Modal
      title={customer ? "Edit customer" : "Add a customer"}
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await act(
              {
                type: "customer",
                ...(customer ? { customerId: customer.id } : {}),
                name,
                phone,
              },
              "Customer saved",
            )
          )
            onClose();
        }}
      >
        <label className="form-field">
          Name
          <input
            required
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="form-field">
          Phone <span className="muted">Optional</span>
          <input
            type="tel"
            maxLength={20}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </label>
        <button className="button primary full" disabled={disabled}>
          Save customer
          <Check size={18} />
        </button>
      </form>
    </Modal>
  );
}
function Profile({
  customer: c,
  state,
  act,
  disabled,
  onClose,
}: {
  customer: Customer;
  state: State;
  act: Act;
  disabled: boolean;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(""),
    [edit, setEdit] = useState(false);
  const [adjAmount, setAdjAmount] = useState("");
  const [adjDirection, setAdjDirection] = useState<"add" | "subtract">("add");
  const [adjReason, setAdjReason] = useState("");
  const [historyLimit, setHistoryLimit] = useState(50);
  const [historyError, setHistoryError] = useState("");
  const [history, setHistory] = useState<{
    games: {
      id: string;
      table_name: string;
      ended_at: string;
      status: string;
      amount: number;
      paid: number;
    }[];
    payments: {
      id: string;
      amount: number;
      method: string;
      created_at: string;
    }[];
    adjustments: {
      id: string;
      amount: number;
      reason: string;
      created_at: string;
    }[];
    gameCount: number;
    paymentCount: number;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setHistoryError("");
    fetch(
      "/api/customer?id=" +
        c.id +
        "&month=" +
        state.month +
        "&limit=" +
        historyLimit,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error);
        setHistory(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setHistoryError(e.message);
      });
    return () => controller.abort();
  }, [c.id, c.paid, c.visits, state.month, historyLimit]);
  const billRows = history?.games ?? [];
  if (edit)
    return (
      <CustomerEditor
        customer={c}
        act={act}
        disabled={disabled}
        onClose={() => setEdit(false)}
      />
    );
  return (
    <Modal
      title={c.name}
      description={c.phone || "Customer profile"}
      onClose={onClose}
      wide
    >
      <div className="profile-summary">
        <div>
          <span>Total billed</span>
          <strong>{money(c.billed)}</strong>
        </div>
        <div>
          <span>Paid</span>
          <strong>{money(c.paid)}</strong>
        </div>
        <div>
          <span>Pending</span>
          <strong className="amount-pending">{money(c.pending)}</strong>
        </div>
      </div>
      {c.pending > 0 && (
        <section className="collection-panel">
          <h3>Record a payment</h3>
          <p>Applied to oldest pending bills first.</p>
          <label className="inline-field">
            Amount ₹
            <input
              type="number"
              aria-label="Amount received"
              min={1}
              max={c.pending}
              step={1}
              placeholder={String(c.pending)}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <div className="two-buttons">
            <button
              className="button primary"
              disabled={disabled}
              onClick={async () => {
                if (
                  await act(
                    {
                      type: "collect",
                      customerId: c.id,
                      amount: Number(amount || c.pending),
                      method: "cash",
                    },
                    "Cash received",
                  )
                )
                  setAmount("");
              }}
            >
              Received cash
            </button>
            <button
              className="button outline"
              disabled={disabled}
              onClick={async () => {
                if (
                  await act(
                    {
                      type: "collect",
                      customerId: c.id,
                      amount: Number(amount || c.pending),
                      method: "upi",
                    },
                    "UPI received",
                  )
                )
                  setAmount("");
              }}
            >
              Received UPI
            </button>
          </div>
        </section>
      )}
      <div className="profile-section-heading">
        <h3>Games in {monthLabel(state.month)}</h3>
        <button className="text-button" onClick={() => setEdit(true)}>
          Edit profile
        </button>
      </div>
      {historyError && (
        <p className="form-error" role="alert">
          {historyError}
        </p>
      )}
      {!history && <p className="muted">Loading history…</p>}
      {billRows.length ? (
        billRows.map((b) => {
          return (
            <div className="profile-bill" key={b.id}>
              <span>
                <strong>{b.table_name}</strong>
                <small>
                  {date(b.ended_at!)}
                  {b.status === "cancelled" ? " · Cancelled" : ""}
                </small>
              </span>
              <span>
                {money(b.amount)}
                <small>
                  {b.status === "cancelled"
                    ? "No charge"
                    : money(b.amount - b.paid) + " pending"}
                </small>
              </span>
            </div>
          );
        })
      ) : (
        <p className="muted">No games in the selected month.</p>
      )}
      <h3 className="profile-payments-heading">
        Payments in the selected month
      </h3>
      {(history?.payments ?? []).map((p) => (
        <div className="profile-bill" key={p.id}>
          <span>
            {date(p.created_at)}
            <small>{p.method.toUpperCase()}</small>
          </span>
          <strong>{money(p.amount)}</strong>
        </div>
      ))}
      <h3 className="profile-payments-heading">Khata Ledger Entries</h3>
      {(history?.adjustments ?? []).map((ad) => (
        <div className="profile-bill" key={ad.id}>
          <span>
            {date(ad.created_at)}
            <small>{ad.reason}</small>
          </span>
          <strong className={ad.amount > 0 ? "amount-pending" : ""}>
            {ad.amount > 0 ? "+" + money(ad.amount) : money(ad.amount)}
          </strong>
        </div>
      ))}
      <section className="collection-panel khata-panel" style={{ marginTop: "1rem" }}>
        <h3>Khata Book / Ledger Adjustment</h3>
        <p>Add or subtract amount (Udhar / Payment / Adjustment)</p>
        <div className="segmented" style={{ marginBottom: "0.75rem" }}>
          <button
            type="button"
            className={adjDirection === "add" ? "selected" : ""}
            onClick={() => setAdjDirection("add")}
          >
            Add (+) Give / Udhar
          </button>
          <button
            type="button"
            className={adjDirection === "subtract" ? "selected" : ""}
            onClick={() => setAdjDirection("subtract")}
          >
            Subtract (-) Get / Credit
          </button>
        </div>
        <label className="inline-field">
          Amount ₹
          <input
            type="number"
            aria-label="Adjustment amount"
            min={1}
            max={1000000}
            step={1}
            placeholder="Amount"
            value={adjAmount}
            onChange={(e) => setAdjAmount(e.target.value)}
          />
        </label>
        <label className="inline-field" style={{ marginTop: "0.5rem" }}>
          Reason / Note
          <input
            type="text"
            aria-label="Adjustment reason"
            maxLength={80}
            placeholder="e.g. Snacks, Advance, Discount"
            value={adjReason}
            onChange={(e) => setAdjReason(e.target.value)}
          />
        </label>
        <button
          className="button outline full"
          style={{ marginTop: "0.75rem" }}
          disabled={disabled || !adjAmount || !adjReason.trim()}
          onClick={async () => {
            if (
              await act(
                {
                  type: "adjustment",
                  customerId: c.id,
                  amount: Number(adjAmount),
                  direction: adjDirection,
                  reason: adjReason,
                },
                "Khata ledger entry saved",
              )
            ) {
              setAdjAmount("");
              setAdjReason("");
            }
          }}
        >
          Save Khata Entry
        </button>
      </section>
      {history &&
        (history.gameCount > historyLimit ||
          history.paymentCount > historyLimit) && (
          <button
            className="button outline full"
            onClick={() => setHistoryLimit(historyLimit + 50)}
            disabled={historyLimit >= 5000}
          >
            Show earlier records
          </button>
        )}
    </Modal>
  );
}
function BillReceipt({
  bill: b,
  clubName,
  onClose,
}: {
  bill: Session;
  clubName: string;
  onClose: () => void;
}) {
  return (
    <Modal title="Game receipt" onClose={onClose}>
      <div className="receipt">
        <div className="receipt-brand">
          <span className="brand-badge">8</span>
          <h2>{clubName}</h2>
          <p>#{b.id.slice(0, 8).toUpperCase()}</p>
        </div>
        <div className="receipt-meta">
          <span>{b.table_name}</span>
          <span>{date(b.ended_at!)}</span>
        </div>
        <p>
          {b.billing === "frame"
            ? `${b.frame_count} frames × ${money(b.rate)}`
            : `${Math.ceil((new Date(b.ended_at!).getTime() - new Date(b.started_at).getTime()) / 60000)} minutes at ${money(b.rate)} / hour`}{" "}
          · {b.settlement === "ltp" ? "Loser pays" : "Split equally"}
        </p>
        {b.allocations.map((a) => (
          <div className="receipt-line" key={a.id}>
            <span>
              {a.player_name}
              <small>{money(a.amount - a.paid)} pending</small>
            </span>
            <strong>{money(a.amount)}</strong>
          </div>
        ))}
        <div className="receipt-total">
          <span>Total</span>
          <strong>{money(b.total)}</strong>
        </div>
        <div className="receipt-line">
          <span>Paid</span>
          <span>{money(b.paid)}</span>
        </div>
        <div className="receipt-line">
          <span>Pending</span>
          <strong>{money(b.total - b.paid)}</strong>
        </div>
        {b.status === "cancelled" && (
          <p className="form-error">Cancelled: {b.cancel_reason}</p>
        )}
        <p className="fine-print">
          Time bills calculated per minute.
        </p>
      </div>
      <button
        className="button outline full print-button"
        onClick={() => window.print()}
      >
        <Printer size={18} />
        Print receipt
      </button>
    </Modal>
  );
}
function Reports({ state: s, month }: { state: State; month: string }) {
  const max = Math.max(...s.daily.map((d) => d.sales), 1);
  return (
    <>
      <div className="report-summary">
        <div>
          <span className="eyebrow">Billed sales</span>
          <strong>{money(s.summary.sales)}</strong>
          <small>{s.summary.sessions} completed games</small>
        </div>
        <div>
          <span className="eyebrow">Collected this month</span>
          <strong>{money(s.summary.collected)}</strong>
          <small>
            Cash {money(s.summary.cash)} · UPI {money(s.summary.upi)}
          </small>
        </div>
        <div>
          <span className="eyebrow">Currently outstanding</span>
          <strong className="amount-pending">{money(s.summary.pending)}</strong>
          <small>All months combined</small>
        </div>
      </div>
      <div className="reports-grid">
        <section className="report-panel sales-chart">
          <div className="report-panel-heading">
            <div>
              <h2>Daily sales</h2>
              <p>{monthLabel(month)}</p>
            </div>
            <a
              className="button small outline"
              href={"/api/export?month=" + month}
            >
              <DownloadSimple size={17} />
              Export CSV
            </a>
          </div>
          {s.daily.length ? (
            <>
              <div
                className="chart"
                role="img"
                aria-label={"Daily billed sales for " + monthLabel(month)}
              >
                {s.daily.map((d) => (
                  <div className="chart-column" key={d.day}>
                    <span className="chart-value">{money(d.sales)}</span>
                    <div
                      className="chart-bar"
                      style={{ height: Math.max((d.sales / max) * 144, 2) }}
                    />
                    <span>{Number(d.day.slice(-2))}</span>
                  </div>
                ))}
              </div>
              <div className="daily-table">
                <div className="daily-header">
                  <span>Date</span>
                  <span>Sales</span>
                  <span>Collected</span>
                </div>
                {s.daily.map((d) => (
                  <div key={d.day}>
                    <span>{date(d.day + "T06:00:00Z", true)}</span>
                    <strong>{money(d.sales)}</strong>
                    <span>{money(d.collected)}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="chart-empty">
              <ChartBar size={32} />
              <h3>No games billed this month</h3>
              <p>Sales and collections will appear as you use the desk.</p>
            </div>
          )}
        </section>
        <section className="report-panel table-performance">
          <div className="report-panel-heading">
            <div>
              <h2>By table</h2>
              <p>Sales in {monthLabel(month)}</p>
            </div>
          </div>
          {s.tableReport.map((t) => (
            <div className="performance-row" key={t.id}>
              <span className="table-number">
                {String(t.id).padStart(2, "0")}
              </span>
              <span>
                <strong>{t.name}</strong>
                <small>{t.sessions} games</small>
              </span>
              <strong>{money(t.sales)}</strong>
            </div>
          ))}
          <div className="report-explainer">
            <Wallet size={20} />
            <p>
              Sales count games billed this month. Collections count money
              received this month, including older credit.
            </p>
          </div>
        </section>
      </div>
    </>
  );
}
function Settings({
  state,
  act,
  onClose,
  disabled,
}: {
  state: State;
  act: Act;
  onClose: () => void;
  disabled: boolean;
}) {
  const [name, setName] = useState(state.settings.name),
    [address, setAddress] = useState(state.settings.address),
    [logo, setLogo] = useState(state.settings.logo_url),
    [tables, setTables] = useState(state.tables.map((t) => ({ ...t }))),
    [error, setError] = useState(""),
    [cancelReason, setCancelReason] = useState("");
  return (
    <Modal
      title="Club & table settings"
      description="Rate changes apply to new games. Running games keep their original rate."
      onClose={onClose}
      wide
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          for (const t of tables)
            if (
              !(await act(
                {
                  type: "table",
                  tableId: t.id,
                  name: t.name,
                  hourlyRate: Number(t.hourly_rate),
                  frameRate: Number(t.frame_rate),
                },
                "Table settings saved",
              ))
            )
              return;
          if (
            await act(
              { type: "settings", name, address, logoUrl: logo },
              "Club settings saved",
            )
          )
            onClose();
        }}
      >
        <label className="form-field">
          Club name
          <input
            required
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="form-field">
          Address <span className="muted">Optional</span>
          <input
            maxLength={300}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </label>
        <label className="form-field">
          Club logo
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (file.size > 200000) {
                setError("Choose a logo smaller than 200 KB");
                return;
              }
              const reader = new FileReader();
              reader.onload = () => {
                setLogo(String(reader.result));
                setError("");
              };
              reader.readAsDataURL(file);
            }}
          />
        </label>
        {logo && (
          <div className="logo-preview">
            <img src={logo} alt="Selected club logo" />
            <button
              type="button"
              className="text-button"
              onClick={() => setLogo("")}
            >
              Remove logo
            </button>
          </div>
        )}
        <div className="settings-table-head">
          <span>Table name</span>
          <span>₹ / hour</span>
          <span>₹ / frame</span>
        </div>
        {tables.map((t, i) => (
          <div className="settings-table-row" key={t.id}>
            <input
              aria-label={"Table " + t.id + " name"}
              required
              maxLength={60}
              value={t.name}
              onChange={(e) =>
                setTables(
                  tables.map((x, j) =>
                    j === i ? { ...x, name: e.target.value } : x,
                  ),
                )
              }
            />
            <input
              aria-label={"Table " + t.id + " hourly rate"}
              required
              type="number"
              min="1"
              max="100000"
              step="1"
              value={t.hourly_rate}
              onChange={(e) =>
                setTables(
                  tables.map((x, j) =>
                    j === i ? { ...x, hourly_rate: Number(e.target.value) } : x,
                  ),
                )
              }
            />
            <input
              aria-label={"Table " + t.id + " frame rate"}
              required
              type="number"
              min="1"
              max="100000"
              step="1"
              value={t.frame_rate}
              onChange={(e) =>
                setTables(
                  tables.map((x, j) =>
                    j === i ? { ...x, frame_rate: Number(e.target.value) } : x,
                  ),
                )
              }
            />
          </div>
        ))}
        {error && <p className="form-error">{error}</p>}
        <button className="button primary full" disabled={disabled}>
          Save settings
          <Check size={18} />
        </button>
      </form>
      {state.tables.some((t) => t.session) && (
        <section className="cancel-section">
          <h3>Started a game by mistake?</h3>
          <label className="form-field">
            Reason
            <input
              maxLength={80}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="For example: selected the wrong table"
            />
          </label>
          {state.tables
            .filter((t) => t.session)
            .map((t) => (
              <button
                key={t.id}
                className="button small outline"
                disabled={disabled || !cancelReason.trim()}
                onClick={async () => {
                  if (
                    await act(
                      {
                        type: "cancel",
                        sessionId: t.session!.id,
                        revision: t.session!.revision,
                        reason: cancelReason,
                      },
                      "Session cancelled. Record kept in Bills.",
                    )
                  )
                    onClose();
                }}
              >
                Cancel {t.name}
              </button>
            ))}
        </section>
      )}
    </Modal>
  );
}
