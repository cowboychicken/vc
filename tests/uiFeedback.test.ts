import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type PlayerView, newGame, viewFor } from "../src/engine";
import { Entry, Felt, Opponent } from "../src/ui/Board";
import { dailyHeaderInfo } from "../src/ui/DailyGame";
import { GameScreen, nextHandSort } from "../src/ui/GameScreen";
import { LOCAL_PLAYERS, PlayersContext } from "../src/ui/players";
import { NextGameNotice, nextGameSeconds } from "../src/ui/online/TurnClock";
import { DEFAULT_SETTINGS } from "../src/ui/settings";
import { combo, cs } from "./helpers";

function view(): PlayerView {
  return {
    ...viewFor(newGame({ seed: 1, leader: 0 }), 0),
    hand: cs("3♠ 3♣ 4♠"),
    handSizes: [3, 1, 2, 2],
    winner: null,
    instantWin: null,
    turn: 0,
    table: { seat: 2, combo: combo("4♣") },
    history: [{ seat: 1, combo: combo("3♣") }, { seat: 2, combo: combo("4♣") }],
  };
}

describe("game screen cards", () => {
  it("cycles through the hand sort orders and back to the start", () => {
    const descending = nextHandSort("rank-asc");
    const suit = nextHandSort(descending);
    expect(descending).toBe("rank-desc");
    expect(suit).toBe("suit");
    expect(nextHandSort(suit)).toBe("rank-asc");
  });

  it("shows the hand count and chosen sort order", () => {
    const markup = renderToStaticMarkup(createElement(GameScreen, {
      view: view(), turnShown: true, settings: { ...DEFAULT_SETTINGS, handSort: "rank-desc" },
      onSettings: () => {}, record: "", opening: { phase: "ready", dealt: 52 }, reducedMotion: true,
      dealCode: null, onMove: () => {}, onOpenMenu: () => {}, onOpenRules: () => {}, gameOverActions: null,
    }));
    expect(markup).toContain(">3 cards</span>");
    expect(markup).toContain('aria-label="Sort hand: rank descending. Next: suit."');
    expect(markup.indexOf('aria-label="Sort hand:')).toBeLessThan(markup.indexOf('data-testid="status"'));
    expect(markup.indexOf('data-testid="hand"')).toBeLessThan(markup.indexOf(">3 cards</span>"));
    expect(markup.indexOf('aria-label="4 of spades"')).toBeLessThan(markup.indexOf('aria-label="3 of clubs"'));
  });

  it("shows an opponent's played status until the table clears", () => {
    const current = view();
    const renderOpponent = (v: PlayerView) => renderToStaticMarkup(createElement(Opponent, { seat: 1, view: v, turnShown: true }));
    expect(renderOpponent(current)).toContain('aria-label="1 card left"');
    expect(renderOpponent(current)).toContain(">Played</div>");
    expect(renderOpponent({
      ...current,
      history: [...current.history, { seat: 3, combo: null }, { seat: 0, combo: null }, { seat: 1, combo: null }, { seat: 2, combo: combo("5♠") }],
    })).toContain(">Waiting</div>");
  });
});

describe("game text", () => {
  const players = { ...LOCAL_PLAYERS, names: ["You", "James", "Foldtron", "Low Key"] };

  function renderScreen(current: PlayerView, phase: "dealing" | "intro" | "ready" = "ready", playbackPending = false) {
    return renderToStaticMarkup(createElement(
      PlayersContext.Provider,
      { value: players },
      createElement(GameScreen, {
        view: current, turnShown: true, settings: DEFAULT_SETTINGS, playbackPending,
        onSettings: () => {}, record: "", opening: { phase, dealt: 52 }, reducedMotion: true,
        dealCode: null, onMove: () => {}, onOpenMenu: () => {}, onOpenRules: () => {}, gameOverActions: null,
      }),
    ));
  }

  it("omits played from card history but retains suits and pass messages", () => {
    const play = renderToStaticMarkup(createElement(Entry, { entry: { seat: 1, combo: combo("3♠ 3♣") } }));
    const pass = renderToStaticMarkup(createElement(Entry, { entry: { seat: 1, combo: null } }));
    expect(play).toContain("3♠ 3♣");
    expect(play).not.toContain("played");
    expect(pass).toContain("passed");
  });

  describe("next game countdown", () => {
    it("appears only for the final ten seconds and stops at zero", () => {
      expect(nextGameSeconds(25_000, 14_999)).toBeNull();
      expect(nextGameSeconds(25_000, 15_000)).toBe(10);
      expect(nextGameSeconds(25_000, 24_001)).toBe(1);
      expect(nextGameSeconds(25_000, 25_000)).toBe(0);
      expect(nextGameSeconds(25_000, 30_000)).toBe(0);
    });

    it("shows a countdown for a player joining near the deadline", () => {
      const markup = renderToStaticMarkup(createElement(NextGameNotice, { endsAt: Date.now() + 5_000 }));
      expect(markup).toContain("Next game starts in 5 seconds.");
    });
  });

  it("shows only the combination label above the table cards", () => {
    const markup = renderToStaticMarkup(createElement(Felt, { view: view(), showLog: false }));
    expect(markup).toContain('<div class="played-label">single</div>');
    expect(markup).not.toContain("Foldtron");
  });

  it("styles human and bot names in opening, playing, and beat messages", () => {
    const current = view();
    expect(renderScreen({ ...current, turn: 1 }, "intro"))
      .toContain('<span class="status-name">James</span> starts!');
    expect(renderScreen({ ...current, turn: 2 }))
      .toContain('<span class="status-name">Foldtron</span> is playing…');
    expect(renderScreen({ ...current, table: { seat: 1, combo: combo("3♠") } }))
      .toContain('<span class="status-name">James</span>&#x27;s');
    expect(renderScreen({ ...current, table: { seat: 2, combo: combo("3♠") } }))
      .toContain('<span class="status-name">Foldtron</span>&#x27;s');
  });

  it("does not style the player's own messages as opponent names", () => {
    const current = view();
    const ownTable = renderScreen({ ...current, table: { seat: 0, combo: combo("3♠") } });
    expect(ownTable).toContain("Beat your single.");
    expect(ownTable).not.toContain('class="status-name"');
    const instant = renderScreen({ ...current, turn: 1, instantWin: "fourTwos" }, "intro");
    expect(instant).toContain("Instant win!");
    expect(instant).not.toContain('class="status-name"');
  });

  it("shows the turn indicator only while the player can act", () => {
    const current = view();
    expect(renderScreen(current)).toContain('<span class="turn-indicator">YOUR TURN</span>');
    expect(renderScreen({ ...current, turn: 1 })).not.toContain('class="turn-indicator"');
    expect(renderScreen(current, "ready", true)).not.toContain('class="turn-indicator"');
    expect(renderScreen(current, "dealing")).not.toContain('class="turn-indicator"');
    expect(renderScreen(current, "intro")).not.toContain('class="turn-indicator"');
    expect(renderScreen({ ...current, winner: 1 })).not.toContain('class="turn-indicator"');
  });
});

describe("daily game header", () => {
  it("shows DAILY MM-DD instead of Daily: Official and indicates Practice or Retry when relevant", () => {
    const official = dailyHeaderInfo("2026-12-25", false, false);
    expect(official).toEqual({ record: "DAILY 12-25", modeTag: null });

    const retry = dailyHeaderInfo("2026-12-25", false, true);
    expect(retry).toEqual({ record: "DAILY 12-25", modeTag: "Retry" });

    const practice = dailyHeaderInfo("2026-12-25", true, true);
    expect(practice).toEqual({ record: "DAILY 12-25", modeTag: "Practice" });

    const markup = renderToStaticMarkup(createElement(GameScreen, {
      view: view(),
      turnShown: true,
      settings: DEFAULT_SETTINGS,
      onSettings: () => {},
      record: practice.record,
      recordContent: createElement("button", { type: "button", className: "room-stats-trigger" }, practice.record),
      headerCenter: createElement("span", { className: "daily-badge" }, practice.modeTag),
      opening: { phase: "ready", dealt: 52 },
      reducedMotion: true,
      dealCode: null,
      onMove: () => {},
      onOpenMenu: () => {},
      onOpenRules: () => {},
      gameOverActions: null,
    }));
    expect(markup).toContain(">DAILY 12-25</button>");
    expect(markup).not.toContain("Daily: Official");
    expect(markup).toContain('<span class="daily-badge">Practice</span>');
  });
});
