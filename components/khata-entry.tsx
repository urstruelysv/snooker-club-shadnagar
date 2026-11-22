"use client";
import { useId, useState } from "react";
import type { Customer } from "@/lib/types";
import { money } from "@/lib/billing";
import type { Act } from "./table-card";

export default function KhataEntry({
  target,
  act,
  disabled,
  balance,
  balanceLabel,
  receiveOnly = false,
  onSaved,
  customers,
}: {
  target:
    | { customerId: string }
    | { tableId: number; sessionId?: string | null; revision?: number }
    | { sessionId: string };
  act: Act;
  disabled: boolean;
  balance?: number;
  balanceLabel?: string;
  receiveOnly?: boolean;
  onSaved?: () => void;
  customers?: Customer[];
}) {
  const id = useId();
  const [customerId, setCustomerId] = useState("");
  const person = customers?.find((c) => c.id === customerId);
  const shownBalance = person?.pending ?? balance;
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [method, setMethod] = useState("");
  const [error, setError] = useState("");
  const save = async (direction: "received" | "bill") => {
    const value = Number(amount);
    if (!Number.isSafeInteger(value) || value < 1 || value > 10000000) {
      setError("Enter a whole rupee amount between ₹1 and ₹1,00,00,000.");
      return;
    }
    setError("");
    await act(
      {
        type: receiveOnly ? "pay_bill" : "khata",
        ...(person ? { customerId: person.id } : target),
        ...(!receiveOnly && { direction }),
        amount: value,
        ...(note.trim() && { note: note.trim() }),
        ...(method && { method }),
      },
      direction === "received" ? "Payment received" : "Bill added",
      () => {
        setAmount("");
        setNote("");
        onSaved?.();
      },
    );
  };
  return (
    <div className="khata-entry">
      {shownBalance !== undefined && (
        <div className="khata-balance">
          <span>
            {shownBalance < 0
              ? "Credit available"
              : person
                ? "Amount owed"
                : (balanceLabel ?? "Amount owed")}
          </span>
          <strong>{money(Math.abs(shownBalance))}</strong>
        </div>
      )}
      {person && <p className="muted">For {person.name}</p>}
      <label htmlFor={id}>Amount ₹</label>
      <input
        id={id}
        inputMode="numeric"
        type="number"
        min="1"
        max="10000000"
        step="1"
        placeholder="Enter amount"
        value={amount}
        onChange={(e) => {
          setAmount(e.target.value);
          setError("");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void save("received");
          }
        }}
        aria-invalid={!!error}
        aria-describedby={error ? id + "-error" : undefined}
        disabled={disabled}
      />
      <div className="khata-actions">
        <button
          type="button"
          className="button primary"
          disabled={disabled || !amount}
          onClick={() => save("received")}
        >
          Received
        </button>
        {!receiveOnly && (
          <button
            type="button"
            className="button outline"
            disabled={disabled || !amount}
            onClick={() => save("bill")}
          >
            Add bill
          </button>
        )}
      </div>
      <details className="optional-details">
        <summary>
          Details <span className="muted">(optional)</span>
        </summary>
        {customers && (
          <label htmlFor={id + "-person"}>
            Add to
            <select
              id={id + "-person"}
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              disabled={disabled}
            >
              <option value="">This table</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.phone ? " · " + c.phone : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <label htmlFor={id + "-note"}>
          Note
          <input
            id={id + "-note"}
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Snacks"
            disabled={disabled}
          />
        </label>
        <label htmlFor={id + "-method"}>
          Payment method
          <select
            id={id + "-method"}
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            disabled={disabled}
          >
            <option value="">Not specified</option>
            <option value="cash">Cash</option>
            <option value="upi">UPI</option>
          </select>
        </label>
      </details>
      {error && (
        <p className="form-error" role="alert" id={id + "-error"}>
          {error}
        </p>
      )}
    </div>
  );
}
