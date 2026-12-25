import { useState } from "react";
import { type DailyOverview, dailyBossName, normalizeRoomCode } from "../net/protocol";
import { Logo } from "./Logo";

interface Props {
  onQuickPlay: () => void;
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onDailyDeal: () => void;
  onOpenDailyBoard: () => void;
  dailyOverview: DailyOverview | null;
  onToggleDarkMode: () => void;
}

export function LandingPage({
  onQuickPlay,
  onCreateRoom,
  onJoinRoom,
  onDailyDeal,
  onOpenDailyBoard,
  dailyOverview,
  onToggleDarkMode,
}: Props) {
  const [roomCode, setRoomCode] = useState("");
  const [notice, setNotice] = useState("");

  const join = () => {
    const code = normalizeRoomCode(roomCode);
    if (!code) {
      setNotice("Enter a valid 6-character room code.");
      return;
    }
    onJoinRoom(code);
  };

  const myAttempt = dailyOverview?.today.myAttempt ?? null;
  const botWinners = dailyOverview?.today.botRuns.filter((b) => b.won) ?? [];

  let dailyStatus = `Face ${dailyBossName(1)}, ${dailyBossName(2)} & ${dailyBossName(3)}. Same 13 cards for everyone.`;
  if (dailyOverview) {
    const { humanWinners, humanPlayedCount } = dailyOverview.today;
    const totalWinners = humanWinners.length + botWinners.length;
    const winnerText =
      totalWinners === 0
        ? humanPlayedCount === 0
          ? "No winners yet today"
          : `0 winners today (${humanPlayedCount} tried)`
        : `${totalWinners} ${totalWinners === 1 ? "winner" : "winners"} today`;
    const myText = myAttempt
      ? myAttempt.won
        ? ` · You won in ${myAttempt.turns} plays`
        : ` · You lost to ${dailyBossName(myAttempt.winnerSeat)}`
      : "";
    dailyStatus = `${winnerText}${myText}.`;
  }

  return (
    <div className="app landing">
      <header className="topbar">
        <Logo onToggleDarkMode={onToggleDarkMode} />
      </header>
      <main className="landing-main">
        <section className="landing-hero" aria-labelledby="landing-title">
          <p className="landing-kicker">FREE BROWSER CARD GAME</p>
          <h2 id="landing-title">Play Tiến Lên Miền Nam online</h2>
          <p className="landing-intro">
            VC13.gg is a free way to play Tiến Lên, the Vietnamese 13-card game also known as Thirteen.
          </p>
          <div className="landing-actions">
            <button type="button" className="primary" onClick={onQuickPlay}>
              Quick Play
            </button>
            <button type="button" onClick={onCreateRoom}>
              Create Room
            </button>
          </div>
          <section className="landing-daily" aria-labelledby="landing-daily-title">
            <div className="landing-daily-head">
              <h3 id="landing-daily-title">
                Daily Deal{dailyOverview ? ` · ${dailyOverview.date}` : ""}
              </h3>
              <span className="note">1st try counts</span>
            </div>
            <p className="note">{dailyStatus}</p>
            <div className="landing-daily-actions">
              <button type="button" onClick={onDailyDeal}>
                {myAttempt ? "Practice Daily Deal" : "Play Daily Deal"}
              </button>
              <button type="button" onClick={onOpenDailyBoard} disabled={!dailyOverview}>
                Daily Board
              </button>
            </div>
          </section>
          <form
            className="landing-join"
            onSubmit={(event) => {
              event.preventDefault();
              join();
            }}
          >
            <label htmlFor="landing-room-code">Join friends</label>
            <div className="code-form">
              <input
                id="landing-room-code"
                value={roomCode}
                onChange={(event) => {
                  setRoomCode(event.target.value);
                  setNotice("");
                }}
                placeholder="Room code"
                maxLength={12}
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
              />
              <button type="submit" disabled={roomCode.trim() === ""}>Join Room</button>
            </div>
            <p className="note" role="status">{notice || "\u00a0"}</p>
          </form>
        </section>
        <section className="landing-rules" aria-labelledby="landing-rules-title">
          <h3 id="landing-rules-title">How to play Tiến Lên</h3>
          <p>
            Four players each get 13 cards. Play singles, pairs, triples, or consecutive runs to beat the cards on
            the table; pass when you do not want to play. The first player to get rid of every card wins.
          </p>
          <p>
            No account or download is required.
          </p>
        </section>
      </main>
    </div>
  );
}
