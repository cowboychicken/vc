import { useEffect, useMemo, useRef, useState } from "react";
import { rlBot } from "../bots";
import {
  type GameState,
  type Move,
  applyMove,
  dailyDateKey,
  dailyGame,
  dailySeed,
  makeRng,
  summarizeDailyGame,
  viewFor,
} from "../engine";
import { botMove } from "../bots";
import { fetchDaily, submitDailyResult, syncDailyProfile } from "../net/client";
import { type CompactDailyMove, type DailyOverview, type Profile, dailyBossName } from "../net/protocol";
import { CopyCode } from "./CopyCode";
import { DailyBoardDialog } from "./DailyBoard";
import { GameScreen } from "./GameScreen";
import { MenuDialog, type MenuTab, PersonalRows } from "./Menu";
import { ProfileEditor } from "./ProfileEditor";
import { RulesDialog } from "./Rules";
import { useDealPresentation, useReducedMotion } from "./dealPresentation";
import { DAILY_PLAYERS, PlayersContext } from "./players";
import { HUMAN, isTurnShown } from "./session";
import { BOT_TIMING, type Settings } from "./settings";

interface Props {
  settings: Settings;
  onSettings: (settings: Settings) => void;
  onToggleDarkMode: () => void;
  profile: Profile;
  onProfile: (profile: Profile) => void;
  playerToken: string;
  initialOverview: DailyOverview | null;
  onOverviewChange: (overview: DailyOverview) => void;
  onLeave: () => void;
}

interface DailyRun {
  runId: number;
  dateKey: string;
  dealNumber: number;
  retry: boolean;
  game: GameState;
}

function startDailyRun(dateKey: string, seed: number, dealNumber: number, runId: number, retry = false): DailyRun {
  return {
    runId,
    dateKey,
    dealNumber,
    retry,
    game: dailyGame(dateKey, seed),
  };
}

export function dailyHeaderInfo(dateKey: string, isPractice: boolean, isRetry: boolean): {
  record: string;
  modeTag: "Practice" | "Retry" | null;
} {
  return {
    record: `DAILY ${dateKey.slice(5)}`,
    modeTag: isPractice ? "Practice" : isRetry ? "Retry" : null,
  };
}

function toCompactMoves(game: GameState): CompactDailyMove[] {
  return game.history.map((entry) => (entry.combo ? [...entry.combo.cards] : null));
}

export function DailyGame({
  settings,
  onSettings,
  onToggleDarkMode,
  profile,
  onProfile,
  playerToken,
  initialOverview,
  onOverviewChange,
  onLeave,
}: Props) {
  const [overview, setOverview] = useState<DailyOverview | null>(initialOverview);
  const [run, setRun] = useState<DailyRun>(() => {
    const dateKey = initialOverview?.date ?? dailyDateKey();
    const seed = initialOverview?.seed ?? dailySeed(dateKey);
    return startDailyRun(dateKey, seed, 0, 1);
  });
  const [revealed, setRevealed] = useState<GameState | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [boardOpen, setBoardOpen] = useState(false);
  const [submission, setSubmission] = useState<{ runId: number; isOfficial: boolean; error?: string } | null>(null);
  const submittedRunRef = useRef<number | null>(null);

  const reducedMotion = useReducedMotion();
  const opening = useDealPresentation(run.dealNumber, reducedMotion);
  const { game } = run;
  const view = useMemo(() => viewFor(game, HUMAN), [game]);
  const turnShown = isTurnShown(game, revealed);

  // Sync today's UTC date and current Daily overview on mount.
  useEffect(() => {
    const controller = new AbortController();
    fetchDaily(playerToken, controller.signal)
      .then((next) => {
        setOverview(next);
        onOverviewChange(next);
        setRun((cur) =>
          (cur.dateKey !== next.date || cur.game.seed !== next.seed) && cur.game.history.length === 0
            ? startDailyRun(next.date, next.seed, cur.dealNumber + 1, cur.runId + 1)
            : cur,
        );
      })
      .catch(() => {
        // Offline or aborted; local play still works cleanly.
      });
    return () => controller.abort();
  }, [playerToken, onOverviewChange]);

  // Step the 3 Daily Deal Bosses (all running rlBot).
  useEffect(() => {
    if (menuOpen || rulesOpen || boardOpen || opening.phase !== "ready" || game.winner !== null || game.turn === HUMAN) {
      return;
    }
    const timing = BOT_TIMING[settings.botSpeed];
    const id = window.setTimeout(() => {
      if (!turnShown) {
        setRevealed(game);
        return;
      }
      setRun((cur) => {
        if (cur.game !== game || cur.game.winner !== null || cur.game.turn === HUMAN) return cur;
        const rng = makeRng(cur.game.seed * 31 + cur.game.history.length);
        const move = botMove(cur.game, rlBot, rng);
        return { ...cur, game: applyMove(cur.game, move) };
      });
    }, turnShown ? timing.think : timing.gap);
    return () => window.clearTimeout(id);
  }, [game, turnShown, menuOpen, rulesOpen, boardOpen, opening.phase, settings.botSpeed]);

  // Submit the finished game transcript once per run.
  useEffect(() => {
    if (game.winner === null || submittedRunRef.current === run.runId) return;
    submittedRunRef.current = run.runId;
    submitDailyResult(playerToken, run.dateKey, profile, toCompactMoves(game))
      .then((res) => {
        setOverview(res.overview);
        onOverviewChange(res.overview);
        setSubmission({ runId: run.runId, isOfficial: res.isOfficial });
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : "Could not save Daily Deal result.";
        setSubmission({ runId: run.runId, isOfficial: false, error: message });
      });
  }, [game, run.runId, run.dateKey, playerToken, profile, onOverviewChange]);

  const handleMove = (move: Move) => {
    setRun((cur) => {
      if (cur.game.winner !== null || cur.game.turn !== HUMAN) return cur;
      try {
        return { ...cur, game: applyMove(cur.game, move) };
      } catch {
        return cur;
      }
    });
  };

  const retryDeal = () => {
    const nextDate = overview?.date ?? run.dateKey;
    const nextSeed = overview?.date === nextDate ? overview.seed : dailySeed(nextDate);
    setSubmission(null);
    setRevealed(null);
    setRun((cur) => startDailyRun(nextDate, nextSeed, cur.dealNumber + 1, cur.runId + 1, true));
  };

  const updateProfile = (next: Profile) => {
    onProfile(next);
    syncDailyProfile(playerToken, next)
      .then((updated) => {
        setOverview(updated);
        onOverviewChange(updated);
      })
      .catch(() => {
        // Ignore offline errors; profile still saves locally.
      });
  };

  const alreadyRecordedBeforeRun = Boolean(overview?.today.myAttempt) && submission?.runId !== run.runId;
  const isPracticeBadge =
    submission?.runId === run.runId ? !submission.isOfficial : alreadyRecordedBeforeRun;

  const summary = useMemo(() => (game.winner === null ? null : summarizeDailyGame(game)), [game]);
  const shareText = useMemo(() => {
    if (!summary) return "";
    const tag = submission?.runId === run.runId && !submission.isOfficial ? " (practice)" : "";
    const outcome = summary.won
      ? `Won in ${summary.turns} plays`
      : `Lost to ${dailyBossName(summary.winnerSeat)} (${summary.cardsLeft} left)`;
    const extras = [
      summary.chops > 0 ? `${summary.chops} chop${summary.chops === 1 ? "" : "s"}` : "",
      summary.caughtWithTwo ? "caught with 2" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return `VC13.gg Daily ${run.dateKey}${tag} — ${outcome}${extras ? ` · ${extras}` : ""}`;
  }, [summary, submission, run.dateKey]);

  const myAttempt = overview?.today.myAttempt;
  const closeMenu = () => setMenuOpen(false);
  const tabs: MenuTab[] = [
    {
      id: "daily",
      label: "Daily",
      content: (
        <div className="menu-body">
          <div className="menu-section">
            <span className="code-label">Daily Deal · {run.dateKey}</span>
            <p className="note">
              Face {dailyBossName(1)}, {dailyBossName(2)}, and {dailyBossName(3)}. Bombs beat anything.
            </p>
            {myAttempt && (
              <p className="note">
                Official try:{" "}
                {myAttempt.won
                  ? `Won in ${myAttempt.turns} plays`
                  : `Lost to ${dailyBossName(myAttempt.winnerSeat)} (${myAttempt.cardsLeft} left)`}
                .
              </p>
            )}
          </div>
          <div className="menu-group">
            <h3 className="menu-group-label">You</h3>
            <ProfileEditor profile={profile} onSubmit={updateProfile} />
          </div>
          <div className="menu-actions">
            <button
              type="button"
              onClick={() => {
                closeMenu();
                retryDeal();
              }}
            >
              {myAttempt ? "Practice retry" : "Restart deal"}
            </button>
            <button
              type="button"
              onClick={() => {
                closeMenu();
                setBoardOpen(true);
              }}
            >
              Daily board
            </button>
            <button type="button" onClick={onLeave}>
              Back to menu
            </button>
          </div>
        </div>
      ),
    },
    {
      id: "settings",
      label: "Settings",
      content: (
        <div className="menu-body">
          <div className="menu-group">
            <h3 className="menu-group-label">This device</h3>
            <PersonalRows settings={settings} onSettings={onSettings} />
          </div>
        </div>
      ),
    },
  ];

  const { record: headerRecord, modeTag: dailyModeTag } = dailyHeaderInfo(
    run.dateKey,
    isPracticeBadge,
    run.retry,
  );

  return (
    <PlayersContext.Provider value={DAILY_PLAYERS}>
      <GameScreen
        view={view}
        turnShown={turnShown}
        settings={settings}
        onSettings={onSettings}
        record={headerRecord}
        recordContent={
          <button
            type="button"
            className="room-stats-trigger"
            data-testid="record"
            title="Open Daily Board"
            onClick={() => setBoardOpen(true)}
          >
            {headerRecord}
          </button>
        }
        opening={opening}
        reducedMotion={reducedMotion}
        dealCode={null}
        onToggleDarkMode={onToggleDarkMode}
        onMove={handleMove}
        onOpenMenu={() => setMenuOpen(true)}
        onOpenRules={() => setRulesOpen(true)}
        headerCenter={dailyModeTag ? <span className="daily-badge">{dailyModeTag}</span> : undefined}
        gameOverActions={
          <>
            {summary && (
              <div className="daily-over-note">
                <p className="note">
                  {submission?.error
                    ? submission.error
                    : submission?.runId === run.runId
                      ? submission.isOfficial
                        ? "Official Daily attempt recorded."
                        : "Practice retry — today's official attempt is already recorded."
                      : isPracticeBadge
                        ? "Practice retry — recording…"
                        : "Saving official attempt…"}
                </p>
                <p className="note">
                  {summary.turns} plays
                  {summary.chops > 0 && ` · ${summary.chops} chop${summary.chops === 1 ? "" : "s"}`}
                  {summary.caughtWithTwo && " · caught holding a 2"}
                  {!summary.won && summary.cardsLeft === 1 && " · 1 card left!"}
                </p>
                {shareText && (
                  <p className="note">
                    <CopyCode text={shareText} display="Copy result" label="Daily result" className="inline" />
                  </p>
                )}
              </div>
            )}
            <button type="button" className="primary" onClick={retryDeal} autoFocus>
              Practice retry
            </button>
            {overview && (
              <button type="button" onClick={() => setBoardOpen(true)}>
                Daily board
              </button>
            )}
            <button type="button" onClick={onLeave}>
              Back to menu
            </button>
          </>
        }
      >
        {menuOpen && <MenuDialog tabs={tabs} onClose={closeMenu} />}
        {rulesOpen && <RulesDialog rules={game.rules} onClose={() => setRulesOpen(false)} />}
        {boardOpen && overview && <DailyBoardDialog overview={overview} onClose={() => setBoardOpen(false)} />}
      </GameScreen>
    </PlayersContext.Provider>
  );
}
