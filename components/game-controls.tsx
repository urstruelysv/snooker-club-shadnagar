"use client";
import { useState, useRef, useEffect } from "react";
import type { Session } from "@/lib/types";
import type { Act } from "./table-card";
export default function GameControls({
  bill,
  act,
  disabled,
}: {
  bill: Session;
  act: Act;
  disabled: boolean;
}) {
  const [editing, setEditing] = useState(false),
    [amount, setAmount] = useState(String(bill.total)),
    [revision, setRevision] = useState(bill.revision),
    [error, setError] = useState("");
  const amountRef = useRef<HTMLInputElement>(null),
    summaryRef = useRef<HTMLElement>(null),
    wasEditing = useRef(false);
  useEffect(() => {
    if (editing) amountRef.current?.focus();
    else if (wasEditing.current) summaryRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  if (bill.status === "cancelled") return null;
  return (
    <details className="optional-details game-controls">
      <summary ref={summaryRef}>Edit or delete game</summary>
      {editing ? (
        <div className="record-edit">
          <label>
            Correct bill total ₹
            <input
              ref={amountRef}
              type="number"
              min="0"
              max="100000000"
              step="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={disabled}
            />
          </label>
          <p className="muted">
            Player shares and balances will update. Money already received stays
            recorded.
          </p>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="khata-actions">
            <button
              className="button small primary"
              type="button"
              disabled={disabled}
              onClick={() => {
                const total = Number(amount);
                if (
                  !Number.isSafeInteger(total) ||
                  total < 0 ||
                  total > 100000000
                ) {
                  setError("Enter a whole rupee total, zero or more.");
                  return;
                }
                void act(
                  { type: "game_edit", sessionId: bill.id, revision, total },
                  "Bill updated",
                  () => setEditing(false),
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
              setAmount(String(bill.total));
              setRevision(bill.revision);
              setEditing(true);
            }}
          >
            Edit bill total
          </button>
          <button
            type="button"
            className="text-button danger-text"
            disabled={disabled}
            onClick={() => {
              if (
                window.confirm(
                  "Delete this game bill? Charges will be removed. Money received stays as credit, and the deleted record is kept.",
                )
              )
                void act(
                  {
                    type: "game_delete",
                    sessionId: bill.id,
                    revision: bill.revision,
                  },
                  "Game deleted",
                );
            }}
          >
            Delete game
          </button>
        </div>
      )}
    </details>
  );
}
