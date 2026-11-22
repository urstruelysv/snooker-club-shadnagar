"use client";
import { useState } from "react";
import {
  Play,
  Stop,
  Plus,
  Minus,
  Clock,
  Target,
  Check,
  ArrowRight,
} from "@phosphor-icons/react";
import { customerChoice, resolvePlayers } from "@/lib/players";
import { money, timeTotal } from "@/lib/billing";
import type { Table, Customer } from "@/lib/types";
import KhataEntry from "./khata-entry";
import AccountHistory from "./account-history";
import RecordControls from "./record-controls";
export type Act = (
  input: Record<string, unknown>,
  success?: string,
  onSaved?: () => void,
) => Promise<boolean>;
function Felt({ running }: { running: boolean }) {
  return (
    <svg
      className={"felt " + (running ? "playing" : "")}
      viewBox="0 0 360 172"
      aria-hidden="true"
    >
      <rect x="2" y="2" width="356" height="168" rx="12" fill="#755a3e" />
      <rect x="12" y="12" width="336" height="148" rx="6" fill="#214d3b" />
      <rect x="21" y="21" width="318" height="130" rx="3" fill="#2c684c" />
      {[
        [18, 18],
        [180, 16],
        [342, 18],
        [18, 154],
        [180, 156],
        [342, 154],
      ].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="9" fill="#15251e" />
      ))}
      <path d="M105 23v128" stroke="#e1e4cb" opacity=".25" strokeWidth="1" />
      <path
        d="M105 57a29 29 0 0 0 0 58"
        fill="none"
        stroke="#e1e4cb"
        opacity=".25"
        strokeWidth="1"
      />
      {[
        [240, 70],
        [240, 85],
        [240, 100],
        [253, 77],
        [253, 92],
        [266, 85],
      ].map(([x, y], i) => (
        <circle
          className={"red-ball red-" + i}
          key={i}
          cx={x}
          cy={y}
          r="6"
          fill="#b83335"
          stroke="#76292c"
        />
      ))}
      <circle cx="285" cy="85" r="6" fill="#161e1a" />
      <circle cx="220" cy="85" r="6" fill="#e3a5a3" />
      <circle cx="180" cy="85" r="6" fill="#5479b8" />
      <circle cx="106" cy="60" r="6" fill="#d6b951" />
      <circle cx="106" cy="110" r="6" fill="#77ac68" />
      <circle cx="106" cy="85" r="6" fill="#9e5d38" />
      <circle className="cue-ball" cx="145" cy="120" r="6" fill="#f2f0df" />
      <path
        className="cue-stick"
        d="M40 148l90-25"
        stroke="#d7b681"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}
function Timer({ seconds }: { seconds: number }) {
  const h = Math.floor(seconds / 3600),
    m = Math.floor((seconds % 3600) / 60),
    s = Math.floor(seconds % 60);
  return <>{[h, m, s].map((n) => String(n).padStart(2, "0")).join(":")}</>;
}
export default function TableCard({
  table,
  customers,
  staff,
  now,
  disabled,
  act,
  month,
}: {
  table: Table;
  customers: Customer[];
  staff: boolean;
  now: number;
  disabled: boolean;
  act: Act;
  month: string;
}) {
  const [players, setPlayers] = useState<string[]>([]);
  const [billing, setBilling] = useState<"time" | "frame">("time");
  const [customRate, setCustomRate] = useState<string | null>(null);
  const [localError, setLocalError] = useState("");
  const [cancelTarget, setCancelTarget] = useState<{
    id: string;
    revision: number;
  } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const session = table.session;
  const activePlayers = session?.players.filter((p) => !p.left_at) ?? [];
  const activePayer =
    activePlayers.find((p) => p.position === session?.payer)?.position ??
    activePlayers[0]?.position;
  const rate =
    customRate ??
    String(billing === "time" ? table.hourly_rate : table.frame_rate);
  const elapsed =
    staff && session
      ? Math.max(
          0,
          Math.floor((now - new Date(session.started_at).getTime()) / 1000),
        )
      : 0;
  const total =
    staff && session
      ? session.billing === "frame"
        ? session.frame_count * session.rate + (session.extras ?? 0)
        : timeTotal(elapsed, session.rate) + (session.extras ?? 0)
      : 0;
  const start = async () => {
    setLocalError("");
    let resolved;
    try {
      resolved = resolvePlayers(players, customers);
    } catch (e) {
      setLocalError(
        e instanceof Error ? e.message : "Check the player profiles",
      );
      return;
    }
    const ok = await act(
      {
        type: "start",
        tableId: table.id,
        billing,
        rate: Number(rate),
        players: resolved,
      },
      table.name + " started",
    );
    if (ok) {
      setPlayers([]);
      setCustomRate(null);
    }
  };
  const update = (input: Record<string, unknown>, message?: string) =>
    act(
      { sessionId: session!.id, revision: session!.revision, ...input },
      message,
    );
  return (
    <article className={"table-card " + (session ? "active-table" : "")}>
      <div className="table-heading">
        <div className="table-identity">
          <span className="table-number">
            {String(table.id).padStart(2, "0")}
          </span>
          <h2>{table.name}</h2>
        </div>
        <span className={"status " + (session ? "in-play" : "available")}>
          <i />
          {session ? "In play" : "Available"}
        </span>
      </div>
      {!staff && <Felt key={session?.id ?? "idle"} running={!!session} />}
      {localError && (
        <p className="table-local-error" role="alert">
          {localError}
        </p>
      )}
      {!staff ? (
        <div className="public-table-footer">
          <span>{session ? "A game is in progress" : "Ready for a game"}</span>
          <span className="muted">{money(table.hourly_rate)} / hour</span>
        </div>
      ) : session ? (
        <div className="table-body">
          <div className="running-metrics">
            <div>
              <span className="eyebrow">Time played</span>
              <div className="timer">
                <Timer seconds={elapsed} />
              </div>
            </div>
            <div className="running-total">
              <span className="eyebrow">Running bill</span>
              <strong>{money(total)}</strong>
            </div>
          </div>
          <div className="session-players">
            {session.players.map((p) => (
              <div
                className={"session-player " + (p.left_at ? "player-left" : "")}
                key={p.id}
              >
                <span className="session-player-name">
                  <span className="avatar tiny">{p.name.slice(0, 1)}</span>
                  <span>{p.name}</span>
                </span>
                {p.left_at ? (
                  <span className="player-left-bill">
                    {money(p.accrued_amount)} bill
                  </span>
                ) : (
                  <button
                    className="button small outline player-leave"
                    disabled={disabled}
                    aria-label={"Leave and save bill for " + p.name}
                    onClick={() =>
                      update({ type: "leave", position: p.position })
                    }
                  >
                    Leave
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="billing-detail">
            <span>
              {session.billing === "time" ? (
                <Clock size={16} />
              ) : (
                <Target size={16} />
              )}{" "}
              {money(session.rate)} /{" "}
              {session.billing === "time" ? "hour" : "frame"}
              {session.billing === "time" && (
                <span className="billing-block-label">Per minute</span>
              )}
            </span>
            <div className="frame-counter">
              <button
                className="icon-button"
                disabled={disabled || session.frame_count === 0}
                onClick={() =>
                  update({ type: "undo_frame" }, "Last frame undone")
                }
                aria-label={"Undo last frame on " + table.name}
              >
                <Minus size={16} />
              </button>
              <span>
                {session.frame_count}{" "}
                {session.frame_count === 1 ? "frame" : "frames"}
              </span>
              <button
                className="button small subtle"
                disabled={disabled}
                onClick={() =>
                  update(
                    {
                      type: "frame",
                      loser:
                        session.settlement === "ltp" ? session.payer : null,
                    },
                    "Frame recorded",
                  )
                }
                aria-label={"Add frame on " + table.name}
              >
                <Plus size={16} />
                Frame
              </button>
            </div>
          </div>
          {activePlayers.length > 1 && (
            <details className="optional-details">
              <summary>Split & payer</summary>
              <fieldset className="settlement">
                <legend>Who pays?</legend>
                <div className="segmented">
                  <button
                    disabled={disabled}
                    className={session.settlement === "split" ? "selected" : ""}
                    onClick={() =>
                      update({
                        type: "settlement",
                        settlement: "split",
                        payer: null,
                      })
                    }
                  >
                    Split equally
                  </button>
                  <button
                    disabled={disabled}
                    className={session.settlement === "ltp" ? "selected" : ""}
                    onClick={() =>
                      update({
                        type: "settlement",
                        settlement: "ltp",
                        payer: activePayer,
                      })
                    }
                  >
                    Loser pays
                  </button>
                </div>
                {session.settlement === "ltp" && (
                  <label className="inline-field">
                    Player
                    <select
                      aria-label={"Player paying on " + table.name}
                      disabled={disabled}
                      value={activePayer ?? ""}
                      onChange={(e) =>
                        update({
                          type: "settlement",
                          settlement: "ltp",
                          payer: Number(e.target.value),
                        })
                      }
                    >
                      {activePlayers.map((p) => (
                        <option key={p.id} value={p.position}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </fieldset>
            </details>
          )}
          {(session.extras ?? 0) > 0 && (
            <p className="muted">
              Includes {money(session.extras ?? 0)} extra charges
            </p>
          )}
          {session.extra_items?.length > 0 && (
            <details className="optional-details">
              <summary>Extra charges</summary>
              {session.extra_items.map((x) => (
                <div className="account-record" key={x.id}>
                  <div className="profile-bill">
                    <span>{x.note || "Extra charge"}</span>
                    <strong>{money(x.amount)}</strong>
                  </div>
                  <RecordControls
                    record={{ ...x, kind: "extra" }}
                    act={act}
                    disabled={disabled}
                    onSaved={() => setHistoryRefresh((n) => n + 1)}
                  />
                </div>
              ))}
            </details>
          )}
          <button
            className="button stop-button"
            disabled={disabled}
            onClick={() => update({ type: "stop" }, "Bill saved")}
          >
            <Stop size={18} weight="fill" />
            Stop & save bill
            <ArrowRight size={18} />
          </button>
          <div className="table-cancel">
            <button
              className="text-button"
              disabled={disabled}
              onClick={() => {
                setCancelTarget({ id: session.id, revision: session.revision });
                setCancelling(!cancelling);
              }}
            >
              {cancelling ? "Keep this session" : "Delete game"}
            </button>
            {cancelling && (
              <div className="cancel-inline">
                <input
                  aria-label={"Cancellation reason for " + table.name}
                  maxLength={80}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Reason (optional)"
                />
                <button
                  className="button small outline"
                  disabled={disabled}
                  onClick={() =>
                    act(
                      {
                        type: "game_delete",
                        sessionId: cancelTarget?.id,
                        revision: cancelTarget?.revision,
                        reason: cancelReason,
                      },
                      "Game deleted. Record kept in Bills.",
                    )
                  }
                >
                  Delete game
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <form
          className="table-body start-form"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <p className="muted session-default">
            {billing === "time" ? "Time" : "Frame"} · {money(Number(rate))} /{" "}
            {billing === "time" ? "hour" : "frame"}
          </p>
          <details className="optional-details session-setup">
            <summary>
              Players & rates <span className="muted">(optional)</span>
            </summary>
            <div className="player-fields">
              <div className="field-label">
                Players <span>Optional</span>
              </div>
              {players.map((name, i) => (
                <label className="player-input" key={i}>
                  <span>{i + 1}</span>
                  <input
                    maxLength={80}
                    aria-label={`${table.name} player ${i + 1}`}
                    placeholder={`Player ${i + 1} name`}
                    list={"customers-" + table.id}
                    value={name}
                    onChange={(e) =>
                      setPlayers(
                        players.map((p, j) => (i === j ? e.target.value : p)),
                      )
                    }
                  />
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={"Remove player " + (i + 1)}
                    onClick={() =>
                      setPlayers(players.filter((_, j) => j !== i))
                    }
                  >
                    <Minus size={16} />
                  </button>
                </label>
              ))}
              <datalist id={"customers-" + table.id}>
                {customers.map((c, i) => (
                  <option key={c.id} value={customerChoice(c, i)}>
                    {c.phone}
                  </option>
                ))}
              </datalist>
              {players.length < 4 && (
                <button
                  type="button"
                  className="text-button add-player"
                  onClick={() => setPlayers([...players, ""])}
                >
                  <Plus size={14} />
                  Add player
                </button>
              )}
            </div>
            <div className="rate-row">
              <div>
                <span className="field-label">Bill by</span>
                <div className="segmented">
                  <button
                    type="button"
                    className={billing === "time" ? "selected" : ""}
                    onClick={() => {
                      setBilling("time");
                      setCustomRate(null);
                    }}
                  >
                    <Clock size={16} />
                    Time
                  </button>
                  <button
                    type="button"
                    className={billing === "frame" ? "selected" : ""}
                    onClick={() => {
                      setBilling("frame");
                      setCustomRate(null);
                    }}
                  >
                    <Target size={16} />
                    Frame
                  </button>
                </div>
              </div>
              <label className="rate-field">
                <span className="field-label">
                  ₹ / {billing === "time" ? "hour" : "frame"}
                </span>
                <input
                  type="number"
                  required
                  min="1"
                  max="100000"
                  step="1"
                  value={rate}
                  onChange={(e) => setCustomRate(e.target.value)}
                  aria-label={table.name + " session rate"}
                />
              </label>
            </div>
            {billing === "time" && (
              <p className="billing-block-note">Time billed per minute</p>
            )}
          </details>
          <button className="button primary start-button" disabled={disabled}>
            <Play size={18} weight="fill" />
            Start session
            <ArrowRight size={18} />
          </button>
        </form>
      )}
      {staff && (
        <div className="table-khata">
          <KhataEntry
            target={{
              tableId: table.id,
              sessionId: session?.id ?? null,
              ...(session && { revision: session.revision }),
            }}
            act={act}
            disabled={disabled}
            balance={table.balance ?? 0}
            onSaved={() => setHistoryRefresh((n) => n + 1)}
            customers={customers}
          />
          <AccountHistory
            key={table.id + ":" + month}
            tableId={table.id}
            month={month}
            balance={table.balance ?? 0}
            refreshKey={historyRefresh}
            act={act}
            disabled={disabled}
          />
        </div>
      )}
    </article>
  );
}
