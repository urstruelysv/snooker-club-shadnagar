"use client";
import { useEffect, useState } from "react";
import { money } from "@/lib/billing";
import type { Act } from "./table-card";
import RecordControls, { type EditableRecord } from "./record-controls";
type HistoryEntry = EditableRecord & {
  id: string;
  kind: string;
  created_at: string;
  balance: number;
  voided?: boolean;
};
export default function AccountHistory({
  customerId,
  tableId,
  month,
  balance,
  refreshKey = 0,
  act,
  disabled,
  defaultOpen = false,
}: {
  customerId?: string;
  tableId?: number;
  month: string;
  balance: number;
  refreshKey?: number;
  act: Act;
  disabled: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen),
    [limit, setLimit] = useState(50),
    [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<{
    entries: HistoryEntry[];
    openingBalance: number;
    entryCount: number;
  } | null>(null);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setError("");
    const target = customerId ? "id=" + customerId : "tableId=" + tableId;
    fetch(`/api/customer?${target}&month=${month}&limit=${limit}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error);
        setHistory(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [customerId, tableId, month, limit, open, balance, refreshKey, refresh]);
  const date = (value: string) =>
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(value));
  return (
    <details
      className="account-history optional-details"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>History</summary>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {!history && !error && open && <p className="muted">Loading history…</p>}
      {history && (
        <>
          <p className="muted">
            {month}
            {customerId && (
              <>
                {" "}
                · Opening {history.openingBalance < 0
                  ? "credit"
                  : "balance"}{" "}
                {money(Math.abs(history.openingBalance))}
              </>
            )}
          </p>
          {history.entries.length ? (
            history.entries.map((e) => (
              <div
                className={
                  "account-record" + (e.voided ? " voided-record" : "")
                }
                key={e.id}
              >
                <div className="profile-bill">
                  <span>
                    <strong>
                      {e.voided
                        ? "Deleted entry"
                        : e.kind === "receipt"
                          ? "Received"
                          : e.kind === "transfer"
                            ? "Credit applied"
                            : e.kind === "correction"
                              ? "Correction"
                              : "Bill added"}
                    </strong>
                    {e.note && <small>{e.note}</small>}
                    <small>
                      {date(e.created_at)}
                      {e.method ? " · " + e.method.toUpperCase() : ""}
                    </small>
                  </span>
                  <span>
                    <strong>
                      {e.amount > 0 ? "+" : "−"}
                      {money(Math.abs(e.amount))}
                    </strong>
                    {customerId && (
                      <small>
                        {e.balance < 0 ? "Credit " : "Owed "}
                        {money(Math.abs(e.balance))}
                      </small>
                    )}
                  </span>
                </div>
                <RecordControls
                  record={e}
                  act={act}
                  disabled={disabled}
                  onSaved={() => setRefresh((n) => n + 1)}
                />
              </div>
            ))
          ) : (
            <p className="muted">No entries this month.</p>
          )}
          {history.entryCount > limit && (
            <button
              type="button"
              className="button small outline full"
              disabled={limit >= 5000}
              onClick={() => setLimit((n) => n + 50)}
            >
              Show earlier records
            </button>
          )}
        </>
      )}
    </details>
  );
}
