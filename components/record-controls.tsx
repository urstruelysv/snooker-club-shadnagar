"use client";
import { useId, useState, useRef, useEffect } from "react";
import type { Act } from "./table-card";
export type EditableRecord = {
  recordId?: string | null;
  recordRevision?: number;
  editable?: boolean;
  recordAmount?: number;
  amount: number;
  note?: string;
  method?: string | null;
  kind?: string;
};
export default function RecordControls({
  record,
  act,
  disabled,
  onSaved,
}: {
  record: EditableRecord;
  act: Act;
  disabled: boolean;
  onSaved?: () => void;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(
    String(Math.abs(record.recordAmount ?? record.amount)),
  );
  const [note, setNote] = useState(record.note ?? "");
  const [method, setMethod] = useState(record.method ?? "");
  const [revision, setRevision] = useState(record.recordRevision);
  const [error, setError] = useState("");
  const amountRef = useRef<HTMLInputElement>(null),
    summaryRef = useRef<HTMLElement>(null),
    wasEditing = useRef(false);
  useEffect(() => {
    if (editing) amountRef.current?.focus();
    else if (wasEditing.current) summaryRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  if (!record.editable || !record.recordId) return null;
  const saved = () => {
    setEditing(false);
    onSaved?.();
  };
  return (
    <details className="record-controls optional-details">
      <summary ref={summaryRef}>More</summary>
      {editing ? (
        <div className="record-edit">
          <label htmlFor={id}>
            Amount ₹
            <input
              id={id}
              ref={amountRef}
              type="number"
              inputMode="numeric"
              min="1"
              max="10000000"
              step="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={disabled}
            />
          </label>
          <label htmlFor={id + "-note"}>
            Note (optional)
            <input
              id={id + "-note"}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              disabled={disabled}
            />
          </label>
          {record.kind === "receipt" && (
            <label htmlFor={id + "-method"}>
              Payment method (optional)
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
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="khata-actions">
            <button
              type="button"
              className="button small primary"
              disabled={disabled}
              onClick={() => {
                const value = Number(amount);
                if (
                  !Number.isSafeInteger(value) ||
                  value < 1 ||
                  value > 10000000
                ) {
                  setError("Enter a positive whole rupee amount.");
                  return;
                }
                void act(
                  {
                    type: "financial_edit",
                    recordId: record.recordId,
                    revision,
                    amount: value,
                    note,
                    ...(method ? { method } : {}),
                  },
                  "Entry updated",
                  saved,
                );
              }}
            >
              Save changes
            </button>
            <button
              type="button"
              className="button small outline"
              onClick={() => setEditing(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="record-actions">
          <button
            type="button"
            className="text-button"
            disabled={disabled}
            onClick={() => {
              setAmount(String(Math.abs(record.recordAmount ?? record.amount)));
              setNote(record.note ?? "");
              setMethod(record.method ?? "");
              setRevision(record.recordRevision);
              setEditing(true);
            }}
          >
            Edit
          </button>
          <button
            type="button"
            className="text-button danger-text"
            disabled={disabled}
            onClick={() => {
              if (
                window.confirm(
                  "Delete this entry? Balances and reports will be recalculated. A record of the change will be kept.",
                )
              )
                void act(
                  {
                    type: "financial_delete",
                    recordId: record.recordId,
                    revision: record.recordRevision,
                  },
                  "Entry deleted",
                  saved,
                );
            }}
          >
            Delete
          </button>
        </div>
      )}
    </details>
  );
}
