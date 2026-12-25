import { useEffect, useState } from "react";
import { type DailyOverview, colorHex, dailyBossName } from "../net/protocol";

interface Props {
  overview: DailyOverview;
  onClose: () => void;
  onPlay?: () => void;
}

type BoardTab = "today" | "recent" | "standings";

function PlayerLabel({
  name,
  color,
  isMe,
  tag,
}: {
  name: string;
  color: string | null;
  isMe?: boolean;
  tag?: string | null;
}) {
  const hex = colorHex(color as Parameters<typeof colorHex>[0]);
  return (
    <span className="daily-player">
      <span className="nm" style={hex ? { color: hex } : undefined}>
        {name}
      </span>
      {isMe && <span className="daily-tag">you</span>}
      {tag && <span className="daily-tag">{tag}</span>}
    </span>
  );
}

export function DailyBoardDialog({ overview, onClose, onPlay }: Props) {
  const [tab, setTab] = useState<BoardTab>("today");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const { today } = overview;
  const myAttempt = today.myAttempt;
  const todayWinners = [
    ...today.humanWinners.map((w) => ({
      kind: "human" as const,
      name: w.name,
      color: w.color,
      turns: w.turns,
      chops: w.chops,
      isMe: w.isMe,
    })),
    ...today.botRuns
      .filter((b) => b.won)
      .map((b) => ({
        kind: "bot" as const,
        name: b.name,
        color: null,
        turns: b.turns,
        chops: b.chops,
        isMe: false,
      })),
  ].sort((a, b) => a.turns - b.turns);

  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog menu daily-board" role="dialog" aria-modal="true" aria-label="Daily Deal board">
        <div className="menu-head">
          <div className="tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "today"}
              className={tab === "today" ? "on" : ""}
              onClick={() => setTab("today")}
            >
              Today
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "recent"}
              className={tab === "recent" ? "on" : ""}
              onClick={() => setTab("recent")}
            >
              Recent wins
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "standings"}
              className={tab === "standings" ? "on" : ""}
              onClick={() => setTab("standings")}
            >
              Standings
            </button>
          </div>
          <button type="button" className="close" aria-label="Close Daily board" onClick={onClose} autoFocus>
            ×
          </button>
        </div>

        <div className="menu-body daily-body">
          {tab === "today" && (
            <>
              <div className="daily-meta">
                <span>
                  <strong>{overview.date}</strong>
                </span>
                <span className="note">1st try counts</span>
              </div>

              <div className="daily-summary">
                {myAttempt ? (
                  <p>
                    <strong>Your official try:</strong>{" "}
                    {myAttempt.won
                      ? `Won in ${myAttempt.turns} plays`
                      : `Lost to ${dailyBossName(myAttempt.winnerSeat)} (${myAttempt.cardsLeft} ${myAttempt.cardsLeft === 1 ? "card" : "cards"} left)`}
                    {myAttempt.chops > 0 && ` · ${myAttempt.chops} ${myAttempt.chops === 1 ? "chop" : "chops"}`}
                    {!myAttempt.won && today.myPracticeWon && today.myPracticeTry && (
                      <> · solved on try #{today.myPracticeTry}</>
                    )}
                  </p>
                ) : (
                  <p>You haven't played today's official try yet.</p>
                )}
              </div>

              <div className="daily-section">
                <h3>Winners today ({todayWinners.length})</h3>
                {todayWinners.length === 0 ? (
                  <p className="note">
                    0 winners today
                    {today.humanPlayedCount > 0 ? ` (${today.humanPlayedCount} tried)` : ""}
                    {today.practiceCount > 0 ? ` · ${today.practiceCount} practice retries` : ""}
                  </p>
                ) : (
                  <table className="daily-table">
                    <thead>
                      <tr>
                        <th>Player</th>
                        <th>Plays</th>
                        <th>Chops</th>
                      </tr>
                    </thead>
                    <tbody>
                      {todayWinners.map((w, i) => (
                        <tr key={`${w.kind}-${w.name}-${i}`}>
                          <td>
                            <PlayerLabel
                              name={w.name}
                              color={w.color}
                              isMe={w.isMe}
                              tag={w.kind === "bot" ? "bot" : null}
                            />
                          </td>
                          <td>{w.turns}</td>
                          <td>{w.chops || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="daily-section">
                <h3>Daily bosses today</h3>
                <table className="daily-table">
                  <thead>
                    <tr>
                      <th>Boss</th>
                      <th>Humans beaten</th>
                    </tr>
                  </thead>
                  <tbody>
                    {today.bossHaul.map((b) => (
                      <tr key={b.seat}>
                        <td>{b.name}</td>
                        <td>{b.wins}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {tab === "recent" && (
            <>
              <div className="daily-summary">
                <p>
                  {overview.daysSinceLastHumanWin === null
                    ? "No human has beaten a Daily Deal yet."
                    : overview.daysSinceLastHumanWin === 0
                      ? "A human beat today's Daily Deal."
                      : `${overview.daysSinceLastHumanWin} ${overview.daysSinceLastHumanWin === 1 ? "day" : "days"} since the last human win.`}
                </p>
              </div>
              <div className="daily-section">
                <h3>Last {overview.recentWins.length} wins</h3>
                {overview.recentWins.length === 0 ? (
                  <p className="note">No Daily Deal wins recorded yet.</p>
                ) : (
                  <table className="daily-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Winner</th>
                        <th>Plays</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.recentWins.map((w, i) => (
                        <tr key={`${w.date}-${w.kind}-${w.name}-${i}`}>
                          <td>{w.date}</td>
                          <td>
                            <PlayerLabel
                              name={w.name}
                              color={w.color}
                              isMe={w.isMe}
                              tag={w.kind === "bot" ? "bot" : null}
                            />
                          </td>
                          <td>
                            {w.turns}
                            {w.chops > 0 ? ` (${w.chops}c)` : ""}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {tab === "standings" && (
            <>
              <div className="daily-section">
                <h3>Humans &amp; Regular bots</h3>
                {overview.standings.length === 0 ? (
                  <p className="note">No Daily Deal games played yet.</p>
                ) : (
                  <table className="daily-table">
                    <thead>
                      <tr>
                        <th>Player</th>
                        <th>1st-try</th>
                        <th>Practice</th>
                        <th>Chops</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.standings.map((s) => (
                        <tr key={s.id}>
                          <td>
                            <PlayerLabel
                              name={s.name}
                              color={s.color}
                              isMe={s.isMe}
                              tag={s.kind === "bot" ? "bot" : null}
                            />
                          </td>
                          <td>
                            {s.wins}/{s.games}
                          </td>
                          <td>{s.kind === "bot" ? "—" : s.practiceWins}</td>
                          <td>{s.chops}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="daily-section">
                <h3>Daily bosses&apos; total haul</h3>
                <table className="daily-table">
                  <thead>
                    <tr>
                      <th>Boss</th>
                      <th>Humans</th>
                      <th>Bots</th>
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.bossStandings.map((b) => (
                      <tr key={b.seat}>
                        <td>{b.name}</td>
                        <td>{b.humanWins}</td>
                        <td>{b.botWins}</td>
                        <td>{b.totalWins}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {onPlay && (
            <div className="dialog-actions">
              <button type="button" className="primary" onClick={onPlay}>
                {myAttempt ? "Practice today's deal" : "Play today's deal"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
