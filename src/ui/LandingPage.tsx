import { useState } from "react";
import {
  type DailyOverview,
  type LobbySummary,
  type Profile,
  dailyBossName,
  normalizeRoomCode,
} from "../net/protocol";
import { Logo } from "./Logo";
import { BombRow, BotLevelRow, MenuDialog, type MenuTab, PersonalRows } from "./Menu";
import { ProfileEditor } from "./ProfileEditor";
import { RulesDialog } from "./Rules";
import { type Settings, rulesFromSettings } from "./settings";

interface Props {
  onQuickPlay: () => void;
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onDailyDeal: () => void;
  onOpenDailyBoard: () => void;
  dailyOverview: DailyOverview | null;
  lobbySummary: LobbySummary | null;
  profile: Profile;
  onProfile: (profile: Profile) => void;
  settings: Settings;
  onSettings: (settings: Settings) => void;
  onToggleDarkMode: () => void;
}

export function LandingPage({
  onQuickPlay,
  onCreateRoom,
  onJoinRoom,
  onDailyDeal,
  onOpenDailyBoard,
  dailyOverview,
  lobbySummary,
  profile,
  onProfile,
  settings,
  onSettings,
  onToggleDarkMode,
}: Props) {
  const [roomCode, setRoomCode] = useState("");
  const [joining, setJoining] = useState(false);
  const [notice, setNotice] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);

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

  let dailyStatus = `Face ${dailyBossName(1)}, ${dailyBossName(2)} & ${dailyBossName(3)}. 1st try counts.`;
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
        : ` · Lost to ${dailyBossName(myAttempt.winnerSeat)}`
      : "";
    dailyStatus = `${winnerText}${myText} · 1st try counts.`;
  }

  const quickPlayHint =
    lobbySummary && lobbySummary.openTables > 0
      ? `${lobbySummary.openTables} open ${lobbySummary.openTables === 1 ? "table" : "tables"} (${lobbySummary.playersOnline} online) — drop right in`
      : "Starts an open table with bots — others can join anytime";

  const tabs: MenuTab[] = [
    {
      id: "settings",
      label: "Settings",
      content: (
        <div className="menu-body">
          <div className="menu-group">
            <h3 className="menu-group-label">Profile</h3>
            <ProfileEditor profile={profile} onSubmit={onProfile} />
          </div>
          <div className="menu-group">
            <h3 className="menu-group-label">This device</h3>
            <PersonalRows settings={settings} onSettings={onSettings} />
          </div>
          <div className="menu-group">
            <h3 className="menu-group-label">Rooms you host</h3>
            <BombRow
              anything={settings.bombsBeatAnything}
              onChange={(bombsBeatAnything) => onSettings({ ...settings, bombsBeatAnything })}
            />
            <BotLevelRow
              level={settings.botLevel}
              onChange={(botLevel) => onSettings({ ...settings, botLevel })}
            />
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="app landing">
      <header className="topbar">
        <Logo onToggleDarkMode={onToggleDarkMode} />
        <div className="meta">
          <button
            type="button"
            className="icon-btn"
            aria-label="Rules"
            aria-haspopup="dialog"
            title="Rules"
            onClick={() => setRulesOpen(true)}
          >
            Rules
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Profile and settings"
            aria-haspopup="dialog"
            title="Profile and settings"
            onClick={() => setMenuOpen(true)}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z" />
              <path d="m19.4 15 1.1 1.9-2.1 2.1-1.9-1.1a8 8 0 0 1-2 .8l-.5 2.2h-3l-.5-2.2a8 8 0 0 1-2-.8l-1.9 1.1-2.1-2.1L5.6 15a8 8 0 0 1-.8-2L2.6 12.5v-3L4.8 9a8 8 0 0 1 .8-2L4.5 5.1 6.6 3l1.9 1.1a8 8 0 0 1 2-.8l.5-2.2h3l.5 2.2a8 8 0 0 1 2 .8L18.4 3l2.1 2.1L19.4 7a8 8 0 0 1 .8 2l2.2.5v3l-2.2.5a8 8 0 0 1-.8 2Z" transform="translate(0 1)" />
            </svg>
          </button>
        </div>
      </header>
      <main className="landing-main">
        <section className="landing-hero" aria-labelledby="landing-title">
          <p className="landing-kicker">FREE BROWSER CARD GAME</p>
          <h2 id="landing-title">Play Tiến Lên Miền Nam online</h2>
          <p className="landing-intro">
            VC13.gg is a free way to play Tiến Lên, the Vietnamese 13-card game also known as Thirteen.
          </p>

          <div className="landing-group">
            <span className="landing-section-label">Play Now</span>
            <div className="landing-play-item">
              <button type="button" className="primary landing-quick-btn" onClick={onQuickPlay}>
                Quick Play
              </button>
              <p className="note">{quickPlayHint}</p>
            </div>
            <div className="landing-play-item">
              <button type="button" className="landing-daily-play" onClick={onDailyDeal}>
                {myAttempt ? "Practice Daily Deal" : "Play Daily Deal"}
              </button>
              <div className="landing-daily-meta">
                <p className="note">{dailyStatus}</p>
                <button
                  type="button"
                  className="link-btn"
                  onClick={onOpenDailyBoard}
                  disabled={!dailyOverview}
                >
                  Daily Board
                </button>
              </div>
            </div>
          </div>

          <div className="landing-friends">
            <span className="landing-section-label">With friends</span>
            <div className="landing-friends-row">
              <button type="button" onClick={onCreateRoom}>
                Create Private
              </button>
              {joining ? (
                <form
                  className="code-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    join();
                  }}
                >
                  <input
                    id="landing-room-code"
                    aria-label="Room code"
                    value={roomCode}
                    onChange={(event) => {
                      setRoomCode(event.target.value);
                      setNotice("");
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape" && roomCode === "") {
                        setJoining(false);
                        setNotice("");
                      }
                    }}
                    placeholder="Room code"
                    maxLength={12}
                    autoCapitalize="characters"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    autoFocus
                  />
                  <button type="submit" disabled={roomCode.trim() === ""}>Join</button>
                </form>
              ) : (
                <button type="button" onClick={() => setJoining(true)}>
                  Join Room
                </button>
              )}
            </div>
            {notice && <p className="note landing-notice" role="status">{notice}</p>}
          </div>
        </section>

        <details className="landing-rules">
          <summary>How to play Tiến Lên</summary>
          <p>
            Four players each get 13 cards. Play singles, pairs, triples, or consecutive runs to beat the cards on
            the table; pass when you do not want to play. The first player to get rid of every card wins.
          </p>
          <p>
            No account or download is required.
          </p>
        </details>
      </main>
      {menuOpen && <MenuDialog tabs={tabs} onClose={() => setMenuOpen(false)} />}
      {rulesOpen && <RulesDialog rules={rulesFromSettings(settings)} onClose={() => setRulesOpen(false)} />}
    </div>
  );
}
