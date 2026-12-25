import { timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DAILY_CHALLENGERS, type DailyChallengerRun, simulateDailyChallengers } from "../src/bots";
import {
  DAILY_RULES,
  type DailyGameSummary,
  type Move,
  type RuleOptions,
  applyMove,
  dailyDateKey,
  dailyDealCode,
  dailyGame,
  dailySeed,
  isDailyDateKey,
  previousDateKey,
  summarizeDailyGame,
} from "../src/engine";
import {
  type ColorId,
  DAILY_BOSS_NAMES,
  type DailyAttemptInfo,
  type DailyBossStanding,
  type DailyBossTally,
  type DailyOverview,
  type DailyStandingEntry,
  type DailySubmitResponse,
  type DailyWinEntry,
  type Profile,
  dailyBossName,
  isPlayerToken,
} from "../src/net/protocol";
import { RoomError } from "./rooms";

interface StoredPlayer {
  id: string;
  name: string;
  color: ColorId;
  firstSeenAt: string;
  lastSeenAt: string;
}

interface StoredAttempt {
  playerId: string;
  won: boolean;
  winnerSeat: number;
  turns: number;
  cardsLeft: number;
  chops: number;
  caughtWithTwo: boolean;
  playedAt: string;
}

interface StoredDay {
  date: string;
  seed: number;
  dealCode: string;
  rules: RuleOptions;
  botRuns: DailyChallengerRun[];
  attempts: StoredAttempt[];
  practiceCount: number;
  practiceTries: Record<string, number>;
  practiceWins: Record<string, number>;
}

interface DailyStoreData {
  version: 1;
  nextPlayerId: number;
  players: Record<string, StoredPlayer>;
  days: Record<string, StoredDay>;
}

export interface DailyStoreOptions {
  /** Path to the JSON file. Omit or pass null for an in-memory store (used by tests). */
  filePath?: string | null;
  now?: () => number;
  recentLimit?: number;
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function utcDaysBetween(earlierDate: string, laterDate: string): number {
  const toMs = (d: string) => {
    const [y, m, day] = d.split("-").map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, day);
  };
  return Math.round((toMs(laterDate) - toMs(earlierDate)) / 86_400_000);
}

export class DailyStore {
  private readonly filePath: string | null;
  private readonly now: () => number;
  private readonly recentLimit: number;
  private data: DailyStoreData;

  constructor(options: DailyStoreOptions = {}) {
    this.filePath = options.filePath ?? null;
    this.now = options.now ?? Date.now;
    this.recentLimit = options.recentLimit ?? 15;
    this.data = this.load();
  }

  private load(): DailyStoreData {
    if (!this.filePath) return { version: 1, nextPlayerId: 1, players: {}, days: {} };
    try {
      const raw = readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<DailyStoreData>;
      if (parsed && parsed.version === 1 && parsed.players && parsed.days) {
        return {
          version: 1,
          nextPlayerId: typeof parsed.nextPlayerId === "number" ? parsed.nextPlayerId : 1,
          players: parsed.players,
          days: parsed.days,
        };
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.error(`Failed to read Daily store at ${this.filePath}, starting fresh:`, error);
      }
    }
    return { version: 1, nextPlayerId: 1, players: {}, days: {} };
  }

  private save(): void {
    if (!this.filePath) return;
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf8");
    renameSync(tmp, this.filePath);
  }

  private findPlayer(token?: string): StoredPlayer | undefined {
    if (!token || !isPlayerToken(token)) return undefined;
    for (const [storedToken, player] of Object.entries(this.data.players)) {
      if (safeEqual(storedToken, token)) return player;
    }
    return undefined;
  }

  private upsertPlayer(token: string, profile: Profile): StoredPlayer {
    const iso = new Date(this.now()).toISOString();
    const existing = this.findPlayer(token);
    if (existing) {
      existing.name = profile.name;
      existing.color = profile.color;
      existing.lastSeenAt = iso;
      return existing;
    }
    const created: StoredPlayer = {
      id: `p${this.data.nextPlayerId++}`,
      name: profile.name,
      color: profile.color,
      firstSeenAt: iso,
      lastSeenAt: iso,
    };
    this.data.players[token] = created;
    return created;
  }

  private ensureDay(dateKey: string): StoredDay {
    const existing = this.data.days[dateKey];
    if (existing) return existing;
    const usedSeeds = new Set(Object.values(this.data.days).map((d) => d.seed));
    const seed = dailySeed(dateKey, usedSeeds);
    const day: StoredDay = {
      date: dateKey,
      seed,
      dealCode: dailyDealCode(dateKey, seed),
      rules: DAILY_RULES,
      botRuns: simulateDailyChallengers(dateKey, seed),
      attempts: [],
      practiceCount: 0,
      practiceTries: {},
      practiceWins: {},
    };
    this.data.days[dateKey] = day;
    this.save();
    return day;
  }

  private playersById(): Map<string, StoredPlayer> {
    const byId = new Map<string, StoredPlayer>();
    for (const player of Object.values(this.data.players)) byId.set(player.id, player);
    return byId;
  }

  overview(token?: string): DailyOverview {
    const todayKey = dailyDateKey(this.now());
    const todayDay = this.ensureDay(todayKey);
    const me = this.findPlayer(token);
    const byId = this.playersById();

    const toAttemptInfo = (attempt: StoredAttempt): DailyAttemptInfo => {
      const player = byId.get(attempt.playerId);
      return {
        name: player?.name ?? "Unknown",
        color: player?.color ?? null,
        won: attempt.won,
        winnerSeat: attempt.winnerSeat,
        turns: attempt.turns,
        cardsLeft: attempt.cardsLeft,
        chops: attempt.chops,
        caughtWithTwo: attempt.caughtWithTwo,
        isMe: me?.id === attempt.playerId,
      };
    };

    const humanWinners = todayDay.attempts
      .filter((a) => a.won)
      .sort((a, b) => a.turns - b.turns || a.playedAt.localeCompare(b.playedAt))
      .map(toAttemptInfo);

    const bossHaul: DailyBossTally[] = DAILY_BOSS_NAMES.map((name, idx) => {
      const seat = idx + 1;
      const wins = todayDay.attempts.filter((a) => !a.won && a.winnerSeat === seat).length;
      return { seat, name, wins };
    });

    const myRawAttempt = me ? todayDay.attempts.find((a) => a.playerId === me.id) : undefined;
    const myPracticeTry = me ? (todayDay.practiceWins[me.id] ?? null) : null;
    const myPracticeCount = me ? (todayDay.practiceTries[me.id] ?? 0) : 0;

    // Recent wins across all days (both humans and Regular Bots from Seat 0)
    const sortedDates = Object.keys(this.data.days).sort((a, b) => b.localeCompare(a));
    const recentWins: DailyWinEntry[] = [];
    let latestHumanWinDate: string | null = null;

    for (const date of sortedDates) {
      const day = this.data.days[date]!;
      const humanDayWins = day.attempts
        .filter((a) => a.won)
        .sort((a, b) => a.turns - b.turns || a.playedAt.localeCompare(b.playedAt));
      if (humanDayWins.length > 0 && latestHumanWinDate === null && date <= todayKey) {
        latestHumanWinDate = date;
      }
      if (recentWins.length >= this.recentLimit) continue;
      for (const a of humanDayWins) {
        if (recentWins.length >= this.recentLimit) break;
        const p = byId.get(a.playerId);
        recentWins.push({
          date,
          kind: "human",
          name: p?.name ?? "Unknown",
          color: p?.color ?? null,
          turns: a.turns,
          chops: a.chops,
          isMe: me?.id === a.playerId,
        });
      }
      for (const b of day.botRuns) {
        if (!b.won || recentWins.length >= this.recentLimit) continue;
        recentWins.push({
          date,
          kind: "bot",
          name: b.name,
          color: null,
          turns: b.turns,
          chops: b.chops,
          isMe: false,
        });
      }
    }

    const daysSinceLastHumanWin =
      latestHumanWinDate === null ? null : utcDaysBetween(latestHumanWinDate, todayKey);

    // All-time standings combining humans and Regular Bots
    const standingsMap = new Map<string, DailyStandingEntry>();
    for (const c of DAILY_CHALLENGERS) {
      standingsMap.set(`bot:${c.id}`, {
        id: `bot:${c.id}`,
        kind: "bot",
        name: c.name,
        color: null,
        wins: 0,
        games: 0,
        practiceWins: 0,
        chops: 0,
        isMe: false,
      });
    }
    for (const p of Object.values(this.data.players)) {
      standingsMap.set(p.id, {
        id: p.id,
        kind: "human",
        name: p.name,
        color: p.color,
        wins: 0,
        games: 0,
        practiceWins: 0,
        chops: 0,
        isMe: me?.id === p.id,
      });
    }

    const bossStandings: DailyBossStanding[] = DAILY_BOSS_NAMES.map((name, idx) => ({
      seat: idx + 1,
      name,
      humanWins: 0,
      botWins: 0,
      totalWins: 0,
    }));

    for (const day of Object.values(this.data.days)) {
      for (const a of day.attempts) {
        const entry = standingsMap.get(a.playerId);
        if (entry) {
          entry.games++;
          if (a.won) entry.wins++;
          entry.chops += a.chops;
        }
        if (!a.won) {
          const boss = bossStandings[a.winnerSeat - 1];
          if (boss) {
            boss.humanWins++;
            boss.totalWins++;
          }
        }
      }
      for (const playerId of Object.keys(day.practiceWins)) {
        const entry = standingsMap.get(playerId);
        if (entry) entry.practiceWins++;
      }
      for (const b of day.botRuns) {
        const entry = standingsMap.get(`bot:${b.botId}`);
        if (entry) {
          entry.games++;
          if (b.won) entry.wins++;
          entry.chops += b.chops;
        }
        if (!b.won) {
          const boss = bossStandings[b.winnerSeat - 1];
          if (boss) {
            boss.botWins++;
            boss.totalWins++;
          }
        }
      }
    }

    const standings = [...standingsMap.values()]
      .filter((s) => s.kind === "bot" || s.games > 0 || s.isMe)
      .sort((a, b) => {
        if (b.wins !== a.wins) return b.wins - a.wins;
        const rateA = a.games > 0 ? a.wins / a.games : 0;
        const rateB = b.games > 0 ? b.wins / b.games : 0;
        if (rateB !== rateA) return rateB - rateA;
        if (b.practiceWins !== a.practiceWins) return b.practiceWins - a.practiceWins;
        return a.name.localeCompare(b.name);
      });

    bossStandings.sort((a, b) => b.totalWins - a.totalWins || b.humanWins - a.humanWins || a.seat - b.seat);

    return {
      date: todayKey,
      seed: todayDay.seed,
      rules: todayDay.rules,
      bosses: DAILY_BOSS_NAMES,
      today: {
        humanPlayedCount: todayDay.attempts.length,
        humanWinners,
        botRuns: todayDay.botRuns,
        bossHaul,
        practiceCount: todayDay.practiceCount,
        myAttempt: myRawAttempt ? toAttemptInfo(myRawAttempt) : null,
        myPracticeWon: myPracticeTry !== null,
        myPracticeTry,
        myPracticeCount,
      },
      recentWins,
      daysSinceLastHumanWin,
      standings,
      bossStandings,
    };
  }

  submitResult(token: string, profile: Profile, dateKey: string, moves: readonly Move[]): DailySubmitResponse {
    if (!isPlayerToken(token)) {
      throw new RoomError(401, "unauthorized", "Missing player token.");
    }
    const today = dailyDateKey(this.now());
    const yesterday = previousDateKey(today);
    if (!isDailyDateKey(dateKey) || (dateKey !== today && dateKey !== yesterday)) {
      throw new RoomError(400, "bad_request", "That Daily Deal is no longer open for submission.");
    }

    const day = this.ensureDay(dateKey);
    let state = dailyGame(dateKey, day.seed);
    try {
      for (const move of moves) state = applyMove(state, move);
    } catch {
      throw new RoomError(400, "bad_request", "Those moves aren't a valid Daily Deal game.");
    }
    if (state.winner === null) {
      throw new RoomError(400, "bad_request", "That Daily Deal game isn't finished yet.");
    }

    const summary: DailyGameSummary = summarizeDailyGame(state);
    const player = this.upsertPlayer(token, profile);
    const existing = day.attempts.find((a) => a.playerId === player.id);

    let isOfficial = false;
    if (!existing) {
      isOfficial = true;
      day.attempts.push({
        playerId: player.id,
        won: summary.won,
        winnerSeat: summary.winnerSeat,
        turns: summary.turns,
        cardsLeft: summary.cardsLeft,
        chops: summary.chops,
        caughtWithTwo: summary.caughtWithTwo,
        playedAt: new Date(this.now()).toISOString(),
      });
    } else {
      day.practiceCount++;
      const tries = (day.practiceTries[player.id] ?? 0) + 1;
      day.practiceTries[player.id] = tries;
      if (summary.won && !existing.won && day.practiceWins[player.id] === undefined) {
        day.practiceWins[player.id] = 1 + tries;
      }
    }

    this.save();
    return {
      isOfficial,
      summary,
      overview: this.overview(token),
    };
  }

  updateProfile(token: string, profile: Profile): DailyOverview {
    if (!isPlayerToken(token)) {
      throw new RoomError(401, "unauthorized", "Missing player token.");
    }
    this.upsertPlayer(token, profile);
    this.save();
    return this.overview(token);
  }
}

export { dailyBossName };
