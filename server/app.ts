import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type ErrorBody,
  type ErrorCode,
  type JoinResponse,
  type QuickplayResponse,
  NUM_SEATS,
  POLL_SECONDS,
  PROTOCOL_VERSION,
  VERSION_HEADER,
  isPlayerToken,
  normalizeRoomCode,
  parseBotLevel,
  parseDailyMoves,
  parseMove,
  parseProfile,
  parseRoomTokens,
  parseRules,
  parseSince,
  parseVisibility,
} from "../src/net/protocol";
import { DailyStore } from "./daily";
import { RateLimiter } from "./limits";
import { RoomError, RoomManager } from "./rooms";

export interface ApiOptions {
  manager?: RoomManager;
  dailyStore?: DailyStore;
  /** Path to `daily.json` when `dailyStore` is omitted. Null/undefined keeps Daily stats in memory. */
  dailyFile?: string | null;
  /** Trust Cloudflare / proxy headers for the client's address. Only safe behind such a proxy. */
  trustProxy?: boolean;
  /** Longest a long poll waits, in milliseconds. Keep it under any proxy's idle timeout. */
  maxWaitMs?: number;
  /** How often to run housekeeping. 0 turns the timer off (tests call `manager.sweep()` themselves). */
  sweepMs?: number;
  /** Rooms one address may create in 10 minutes. */
  createLimit?: number;
  now?: () => number;
}

export interface Api {
  /** Handles `/api/*` requests. Returns false, without touching the response, for anything else. */
  handle: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;
  manager: RoomManager;
  daily: DailyStore;
  close: () => void;
}

const MAX_BODY_BYTES = 4096;
const MAX_DAILY_BODY_BYTES = 32_768;

class HttpError extends RoomError {}

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
  });
  res.end(text);
}

function sendError(res: ServerResponse, status: number, error: ErrorCode, message: string): void {
  const body: ErrorBody = { error, message };
  send(res, status, body);
}

async function readJson(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) {
      req.resume();
      throw new HttpError(413, "too_large", "That request is too big.");
    }
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new HttpError(400, "bad_request", "That request isn't valid JSON.");
}

function bearer(req: IncomingMessage): string {
  const header = req.headers.authorization ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

export function createApi(options: ApiOptions = {}): Api {
  const now = options.now ?? Date.now;
  const manager = options.manager ?? new RoomManager({ now });
  const daily = options.dailyStore ?? new DailyStore({ filePath: options.dailyFile, now });
  const maxWaitMs = options.maxWaitMs ?? POLL_SECONDS * 1000;
  const creates = new RateLimiter(options.createLimit ?? 20, 10 * 60_000, now);
  const sweepMs = options.sweepMs ?? 1_000;
  const timer =
    sweepMs > 0
      ? setInterval(() => {
          manager.sweep();
          creates.prune();
        }, sweepMs)
      : null;
  timer?.unref();

  const clientAddress = (req: IncomingMessage): string => {
    if (options.trustProxy) {
      const cf = req.headers["cf-connecting-ip"];
      if (typeof cf === "string" && cf) return cf;
      const forwarded = req.headers["x-forwarded-for"];
      if (typeof forwarded === "string" && forwarded) return forwarded.split(",")[0]!.trim();
    }
    return req.socket.remoteAddress ?? "unknown";
  };

  const routeRoom = async (
    req: IncomingMessage,
    res: ServerResponse,
    code: string,
    action: string,
    query: URLSearchParams,
  ): Promise<void> => {
    const token = bearer(req);
    const method = req.method ?? "GET";

    if (action === "" && method === "GET") {
      const info = manager.peek(code);
      if (!info) throw new RoomError(404, "not_found", "That room doesn't exist any more.");
      return send(res, 200, info);
    }

    if (action === "updates" && method === "GET") {
      const since = parseSince(Number(query.get("since") ?? -1));
      const rev = Number(query.get("rev") ?? -1);
      const wait = Math.min(Math.max(Number(query.get("wait") ?? 0) * 1000 || 0, 0), maxWaitMs);
      manager.seen(code, token);
      if (wait > 0 && !manager.hasNews(code, token, since, rev)) {
        await new Promise<void>((resolve) => {
          let finished = false;
          const done = () => {
            if (finished) return;
            finished = true;
            clearTimeout(timeout);
            unsubscribe();
            res.off("close", done);
            resolve();
          };
          const unsubscribe = manager.subscribe(code, done);
          const timeout = setTimeout(done, wait);
          res.on("close", done);
        });
        if (res.destroyed) return;
      }
      return send(res, 200, manager.update(code, token, since));
    }

    if (method !== "POST") throw new RoomError(404, "not_found", "Not found.");
    const body = await readJson(req);
    const since = parseSince(body.since);

    switch (action) {
      case "join": {
        const profile = parseProfile(body);
        if (!profile) throw new RoomError(400, "bad_request", "Pick a name and a colour.");
        const { token: seatToken } = manager.join(code, profile, typeof body.token === "string" ? body.token : undefined);
        const joined: JoinResponse = { ...manager.update(code, seatToken, since), token: seatToken };
        return send(res, 200, joined);
      }
      case "move": {
        const move = parseMove(body.move);
        if (!move) throw new RoomError(400, "bad_request", "That isn't a move.");
        manager.move(code, token, move);
        break;
      }
      case "start": {
        // Online deals are always random: a client can't pick or replay a deal.
        if (body.dealCode !== undefined) throw new RoomError(400, "bad_request", "Online games can't use a deal code.");
        manager.start(code, token);
        break;
      }
      case "settings": {
        const rules = body.rules === undefined ? undefined : parseRules(body.rules);
        const botLevel = body.botLevel === undefined ? undefined : parseBotLevel(body.botLevel);
        const visibility = body.visibility === undefined ? undefined : parseVisibility(body.visibility);
        if (rules === null || botLevel === null || visibility === null) {
          throw new RoomError(400, "bad_request", "Those settings aren't valid.");
        }
        manager.setSettings(code, token, { rules, botLevel, visibility });
        break;
      }
      case "profile": {
        const profile = parseProfile(body);
        if (!profile) throw new RoomError(400, "bad_request", "Pick a name and a colour.");
        manager.setProfile(code, token, profile);
        break;
      }
      case "kick": {
        const seat = body.seat;
        if (typeof seat !== "number" || !Number.isInteger(seat) || seat < 0 || seat >= NUM_SEATS) {
          throw new RoomError(400, "bad_request", "That seat is invalid.");
        }
        manager.kick(code, token, seat);
        break;
      }
      case "leave": {
        manager.leave(code, token);
        return send(res, 200, { ok: true });
      }
      default:
        throw new RoomError(404, "not_found", "Not found.");
    }
    return send(res, 200, manager.update(code, token, since));
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return false;
    try {
      const parts = url.pathname.split("/").filter(Boolean).slice(1); // after "api"
      if (parts[0] === "health") {
        send(res, 200, { ok: true, rooms: manager.roomCount });
        return true;
      }
      if (parts[0] !== "rooms" && parts[0] !== "daily") throw new RoomError(404, "not_found", "Not found.");
      if (req.headers[VERSION_HEADER] !== String(PROTOCOL_VERSION)) {
        throw new RoomError(426, "outdated", "VC_13 has been updated. Reload the page to continue.");
      }

      if (parts[0] === "daily") {
        const token = bearer(req);
        if (parts.length === 1 && req.method === "GET") {
          send(res, 200, daily.overview(token));
          return true;
        }
        if (parts.length === 2 && parts[1] === "result" && req.method === "POST") {
          if (!isPlayerToken(token)) throw new RoomError(401, "unauthorized", "Missing player token.");
          const body = await readJson(req, MAX_DAILY_BODY_BYTES);
          const profile = parseProfile(body.profile);
          const moves = parseDailyMoves(body.moves);
          if (!profile || typeof body.date !== "string" || !moves) {
            throw new RoomError(400, "bad_request", "That Daily Deal submission isn't valid.");
          }
          send(res, 200, daily.submitResult(token, profile, body.date, moves));
          return true;
        }
        if (parts.length === 2 && parts[1] === "profile" && req.method === "POST") {
          if (!isPlayerToken(token)) throw new RoomError(401, "unauthorized", "Missing player token.");
          const body = await readJson(req);
          const profile = parseProfile(body);
          if (!profile) throw new RoomError(400, "bad_request", "Pick a name and a colour.");
          send(res, 200, daily.updateProfile(token, profile));
          return true;
        }
        throw new RoomError(404, "not_found", "Not found.");
      }

      if (parts.length === 1) {
        if (req.method === "GET") {
          send(res, 200, manager.lobbySummary());
          return true;
        }
        if (req.method !== "POST") throw new RoomError(404, "not_found", "Not found.");
        if (!creates.hit(clientAddress(req))) {
          throw new RoomError(429, "rate_limited", "You've created a lot of rooms. Wait a bit and try again.");
        }
        const body = await readJson(req);
        const profile = parseProfile(body);
        if (!profile) throw new RoomError(400, "bad_request", "Pick a name and a colour.");
        const rules = body.rules === undefined ? undefined : (parseRules(body.rules) ?? undefined);
        const botLevel = body.botLevel === undefined ? undefined : (parseBotLevel(body.botLevel) ?? undefined);
        const visibility = body.visibility === undefined ? undefined : parseVisibility(body.visibility);
        if (visibility === null) throw new RoomError(400, "bad_request", "That room visibility isn't valid.");
        const { code, token } = manager.create(profile, { rules, botLevel, visibility });
        const created: JoinResponse = { ...manager.update(code, token, -1), token };
        send(res, 200, created);
        return true;
      }

      if (parts.length === 2 && parts[1] === "quickplay") {
        if (req.method !== "POST") throw new RoomError(404, "not_found", "Not found.");
        const body = await readJson(req);
        const profile = parseProfile(body);
        if (!profile) throw new RoomError(400, "bad_request", "Pick a name and a colour.");
        const rules = body.rules === undefined ? undefined : (parseRules(body.rules) ?? undefined);
        const botLevel = body.botLevel === undefined ? undefined : (parseBotLevel(body.botLevel) ?? undefined);
        const since = parseSince(body.since);
        const roomTokens = parseRoomTokens(body.roomTokens === undefined ? [] : body.roomTokens);
        if (!roomTokens) throw new RoomError(400, "bad_request", "Those saved room tokens aren't valid.");
        const match = manager.randomJoinableRoom(roomTokens);
        let response: QuickplayResponse;
        if (match) {
          const { token } = manager.join(match, profile, roomTokens.find((saved) => saved.code === match)?.token);
          response = { ...manager.update(match, token, since), token, created: false };
        } else {
          if (!creates.hit(clientAddress(req))) {
            throw new RoomError(429, "rate_limited", "You've created a lot of rooms. Wait a bit and try again.");
          }
          const { code, token } = manager.create(profile, { rules, botLevel, visibility: "public" });
          manager.start(code, token);
          response = { ...manager.update(code, token, since), token, created: true };
        }
        send(res, 200, response);
        return true;
      }

      const code = normalizeRoomCode(parts[1]);
      if (!code) throw new RoomError(404, "not_found", "That isn't a room code.");
      await routeRoom(req, res, code, parts[2] ?? "", url.searchParams);
    } catch (error) {
      if (res.headersSent) {
        res.end();
      } else if (error instanceof RoomError) {
        sendError(res, error.status, error.code, error.message);
      } else {
        console.error("Unhandled error", error);
        sendError(res, 500, "server_error", "Something went wrong.");
      }
    }
    return true;
  };

  return {
    handle,
    manager,
    daily,
    close: () => {
      if (timer) clearInterval(timer);
    },
  };
}
