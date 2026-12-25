import type { BotLevel } from "../bots";
import { DECK_SIZE, type DailyGameSummary, type Move, type PlayerView, type RuleOptions } from "../engine";

/** Bump when the wire format or game rules change in a way an old page can't cope with. */
export const PROTOCOL_VERSION = 10;
export const VERSION_HEADER = "x-vc13-version";

export const NUM_SEATS = 4;
export const MAX_NAME_LENGTH = 12;
export const POLL_SECONDS = 2;
export const NEXT_GAME_DELAY_MS = 25_000;
export const MAX_SAVED_ROOMS = 6;

// --- Names and colours -------------------------------------------------------------------------

/** Colours that stay readable (4.5:1 or better) as text on a white page. Sent by id, never as CSS. */
export const PALETTE = [
  { id: "red", hex: "#c62828" },
  { id: "orange", hex: "#b45309" },
  { id: "green", hex: "#2e7d32" },
  { id: "teal", hex: "#00796b" },
  { id: "blue", hex: "#1565c0" },
  { id: "indigo", hex: "#3949ab" },
  { id: "purple", hex: "#7b1fa2" },
  { id: "pink", hex: "#ad1457" },
  { id: "brown", hex: "#6d4c41" },
  { id: "slate", hex: "#455a64" },
] as const;

export type ColorId = (typeof PALETTE)[number]["id"];

export const isColorId = (value: unknown): value is ColorId => PALETTE.some((c) => c.id === value);

export const colorHex = (id: ColorId | null): string | null => PALETTE.find((c) => c.id === id)?.hex ?? null;

// Control characters, zero-width characters and bidi overrides have no place in a display name.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g;

/** Trims, collapses spaces and limits length. Returns "" if there is nothing usable. */
export function cleanName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const text = raw.replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
  return [...text].slice(0, MAX_NAME_LENGTH).join("").trim();
}

/** Regular bots keep fixed names by seat, so a name never changes meaning mid-game. */
const BOT_NAMES = ["Boba Sweat", "Deck Luthor", "Foldtron", "Low Key"] as const;
export const botName = (seat: number): string => BOT_NAMES[seat] ?? `Bot ${seat + 1}`;

/** Daily Deal bosses occupy seats 1–3 on the Daily Deal table. */
export const DAILY_BOSS_NAMES = ["Dr. Boom", "Foldemort", "Darth Fader"] as const;
export const dailyBossName = (seat: number): string => DAILY_BOSS_NAMES[seat - 1] ?? `Boss ${seat}`;

/** Adds " 2", " 3"… so no two seats share a name (compared without regard to case). */
export function uniqueName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`;
    const candidate = [...name].slice(0, MAX_NAME_LENGTH - suffix.length).join("").trimEnd() + suffix;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

// --- Room codes --------------------------------------------------------------------------------

// Crockford base32: no I, L, O or U, so codes survive being read aloud or typed on a phone.
export const ROOM_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const ROOM_CODE_LENGTH = 6;

/** Reads a code typed or pasted by a person; null if it can't be a room code. */
export function normalizeRoomCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const text = input
    .toUpperCase()
    .replace(/[\s_-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (text.length !== ROOM_CODE_LENGTH) return null;
  return [...text].every((ch) => ROOM_ALPHABET.includes(ch)) ? text : null;
}

export const formatRoomCode = (code: string): string => `${code.slice(0, 3)}-${code.slice(3)}`;

// --- Wire types --------------------------------------------------------------------------------

export type Phase = "lobby" | "playing" | "over";

export interface SeatInfo {
  kind: "human" | "bot";
  playerId: number;
  name: string;
  color: ColorId | null;
  /** Retained for wire compatibility; disconnected humans now leave instead of becoming away. */
  away: boolean;
  host: boolean;
  /** Turns this player has let run out in this room; at the limit they lose the seat. */
  strikes: number;
}

/** The human turn being timed. A bot plays for them when it runs out. */
export interface TurnInfo {
  seat: number;
  /** Time left on the server's clock when this response was made, including a short allowance for playback. */
  endsInMs: number;
  /** The nominal time per turn, which is what a countdown should start from. */
  limitMs: number;
}

export interface RoomPlayerStats {
  id: number;
  name: string;
  kind: "human" | "bot";
  games: number;
  wins: number;
  present: boolean;
}

export type RoomVisibility = "public" | "private";

export interface RoomSettings {
  rules: RuleOptions;
  botLevel: BotLevel;
}

export interface LobbySummary {
  openTables: number;
  playersOnline: number;
}

export interface RoomInfo {
  code: string;
  /** Bumps on every change, so a client can ask "anything newer than this?". */
  rev: number;
  phase: Phase;
  visibility: RoomVisibility;
  seats: SeatInfo[];
  host: number;
  settings: RoomSettings;
  /** Games finished in this room, and how many each seat has won. */
  games: number;
  wins: number[];
  /** Room-lifetime totals by participant, including players who have left. */
  playerStats: RoomPlayerStats[];
  /** Deal code of the current or last game. For reference only: online play never loads a deal from a code. */
  dealCode: string | null;
  /** Whose turn is being timed, or null when a bot is up or nobody is playing. */
  turn: TurnInfo | null;
  /** Milliseconds until the next game at response time, or null outside the finished phase. */
  nextGameInMs: number | null;
  /** Timed-out turns a player may have before losing the seat. */
  maxStrikes: number;
}

/** One step of a game. The view is already trimmed to what the receiving seat may see. */
export interface Frame {
  /** Counts up for the life of the room, so a client can ask for everything after the last one it saw. */
  n: number;
  kind: "deal" | "move";
  /** Seat that moved, or -1 for a deal. */
  by: number;
  /** The move was made by a bot (a bot seat, or a bot covering a timed-out turn). */
  bot: boolean;
  view: PlayerView;
}

export interface UpdateResponse {
  seat: number;
  room: RoomInfo;
  frames: Frame[];
}

export interface JoinResponse extends UpdateResponse {
  token: string;
}

export interface QuickplayResponse extends JoinResponse {
  created: boolean;
}

export interface Profile {
  name: string;
  color: ColorId;
}

export interface CreateRoomRequest extends Profile {
  /** The creator's preferences, used until the host changes them. */
  rules?: RuleOptions;
  botLevel?: BotLevel;
  visibility?: RoomVisibility;
}
export interface SavedRoomToken {
  code: string;
  token: string;
}
export interface QuickplayRequest extends CreateRoomRequest {
  roomTokens?: SavedRoomToken[];
}
export interface JoinRoomRequest extends Profile {
  /** Token from an earlier visit, to reclaim a seat or return with the same room stats. */
  token?: string;
}
export interface KickRequest {
  seat: number;
  since: number;
}
export interface SinceRequest {
  since: number;
}
export interface MoveRequest extends SinceRequest {
  move: Move;
}
export type StartRequest = SinceRequest;
export interface SettingsRequest extends SinceRequest {
  rules?: RuleOptions;
  botLevel?: BotLevel;
  visibility?: RoomVisibility;
}
export interface ProfileRequest extends SinceRequest, Profile {}

// --- Daily Deal wire types ---------------------------------------------------------------------

export type CompactDailyMove = number[] | null;

export interface DailyAttemptInfo {
  name: string;
  color: ColorId | null;
  won: boolean;
  winnerSeat: number;
  turns: number;
  cardsLeft: number;
  chops: number;
  caughtWithTwo: boolean;
  isMe: boolean;
}

export interface DailyBotRunInfo {
  botId: string;
  name: string;
  won: boolean;
  winnerSeat: number;
  turns: number;
  cardsLeft: number;
  chops: number;
  caughtWithTwo: boolean;
}

export interface DailyBossTally {
  seat: number;
  name: string;
  wins: number;
}

export interface DailyWinEntry {
  date: string;
  kind: "human" | "bot";
  name: string;
  color: ColorId | null;
  turns: number;
  chops: number;
  isMe: boolean;
}

export interface DailyStandingEntry {
  id: string;
  kind: "human" | "bot";
  name: string;
  color: ColorId | null;
  wins: number;
  games: number;
  practiceWins: number;
  chops: number;
  isMe: boolean;
}

export interface DailyBossStanding {
  seat: number;
  name: string;
  humanWins: number;
  botWins: number;
  totalWins: number;
}

export interface DailyOverview {
  date: string;
  seed: number;
  rules: RuleOptions;
  bosses: readonly string[];
  today: {
    humanPlayedCount: number;
    humanWinners: DailyAttemptInfo[];
    botRuns: DailyBotRunInfo[];
    bossHaul: DailyBossTally[];
    practiceCount: number;
    myAttempt: DailyAttemptInfo | null;
    myPracticeWon: boolean;
    myPracticeTry: number | null;
    myPracticeCount: number;
  };
  recentWins: DailyWinEntry[];
  daysSinceLastHumanWin: number | null;
  standings: DailyStandingEntry[];
  bossStandings: DailyBossStanding[];
}

export interface DailySubmitRequest {
  date: string;
  profile: Profile;
  moves: CompactDailyMove[];
}

export interface DailySubmitResponse {
  isOfficial: boolean;
  summary: DailyGameSummary;
  overview: DailyOverview;
}

export type ErrorCode =
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "outdated"
  | "rate_limited"
  | "too_large"
  | "server_error";

export interface ErrorBody {
  error: ErrorCode;
  message: string;
}

// --- Validation of untrusted input -------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function parseRoomTokens(input: unknown): SavedRoomToken[] | null {
  if (!Array.isArray(input) || input.length > MAX_SAVED_ROOMS) return null;
  const result: SavedRoomToken[] = [];
  for (const entry of input) {
    if (!isRecord(entry) || typeof entry.code !== "string" || normalizeRoomCode(entry.code) !== entry.code ||
        typeof entry.token !== "string" || !/^[0-9a-f]{32}$/.test(entry.token) ||
        result.some((saved) => saved.code === entry.code)) return null;
    result.push({ code: entry.code, token: entry.token });
  }
  return result;
}

export function parseMove(input: unknown): Move | null {
  if (!isRecord(input)) return null;
  if (input.type === "pass") return { type: "pass" };
  if (input.type !== "play" || !Array.isArray(input.cards)) return null;
  const cards: unknown[] = input.cards;
  const valid =
    cards.length >= 1 &&
    cards.length <= 13 &&
    cards.every((c) => Number.isInteger(c) && (c as number) >= 0 && (c as number) < DECK_SIZE) &&
    new Set(cards).size === cards.length;
  return valid ? { type: "play", cards: cards as number[] } : null;
}

export function parseRules(input: unknown): RuleOptions | null {
  return isRecord(input) && typeof input.bombsBeatAnything === "boolean"
    ? { bombsBeatAnything: input.bombsBeatAnything }
    : null;
}

export function parseBotLevel(input: unknown): BotLevel | null {
  return input === "easy" || input === "normal" || input === "hard" ? input : null;
}

export function parseVisibility(input: unknown): RoomVisibility | null {
  return input === "public" || input === "private" ? input : null;
}

export function parseProfile(input: unknown): Profile | null {
  if (!isRecord(input)) return null;
  const name = cleanName(input.name);
  return name !== "" && isColorId(input.color) ? { name, color: input.color } : null;
}

export function parseSince(input: unknown): number {
  return Number.isInteger(input) && (input as number) >= -1 ? (input as number) : -1;
}

export const isPlayerToken = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{32}$/.test(value);

export function parseDailyMoves(input: unknown): Move[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > 500) return null;
  const moves: Move[] = [];
  for (const item of input) {
    const parsed = item === null ? { type: "pass" as const } : parseMove({ type: "play", cards: item });
    if (!parsed) return null;
    moves.push(parsed);
  }
  return moves;
}
