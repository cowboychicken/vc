import { PALETTE, type ColorId, type Profile, cleanName, isColorId, isPlayerToken, uniqueName } from "../net/protocol";

const KEY = "vc13.profile";
const TOKEN_KEY = "vc13.playerToken";
const TOKEN_COOKIE = "vc13_token";

// Each is at most MAX_NAME_LENGTH characters (tests/profile.test.ts checks).
export const FUNNY_NAMES = [
  "Sir Honks", "Dr Waffles", "Mr Pickles", "Captain Moo", "Big Noodle", "Lady Toast", "Count Quack",
  "Sock Puppet", "Taco Tuesday", "Gravy Boat", "Wobbly Bob", "Prof Pie", "Disco Duck", "Sneaky Pete",
  "Banana Hat", "Cheese Wiz", "Lil Biscuit", "Baron Bagel", "Mango Tango", "Pudding Cup",
  "Nacho Mama", "Turbo Llama", "Jelly Bean", "Sir Loin", "Pickle Rick", "Grumpy Goat", "Fuzzy Wuzzy",
  "Moose Juice", "Salty Dog", "Rubber Ducky", "Tater Tot", "Zesty Zed", "Mac N Cheese", "Meatball",
];

const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)]!;

/** Picks a random funny name avoiding `taken` (case-insensitive), falling back to a numbered suffix if all are used. */
export function pickRandomFunnyName(taken: readonly string[] = []): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  const available = FUNNY_NAMES.filter((name) => !used.has(name.toLowerCase()));
  if (available.length > 0) return pick(available);
  return uniqueName(pick(FUNNY_NAMES), taken);
}

/** A name and colour kept on this device. There are no accounts. A first visit gets a random funny name. */
export function loadProfile(): Profile {
  let name = "";
  let color: ColorId | null = null;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
    name = cleanName(raw.name);
    color = isColorId(raw.color) ? raw.color : null;
  } catch {
    // unreadable; start fresh
  }
  const profile = { name: name || pickRandomFunnyName(), color: color ?? randomColor() };
  if (name === "" || color === null) saveProfile(profile, false);
  return profile;
}

export function isCustomProfileName(): boolean {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
    return raw.customName === true;
  } catch {
    return false;
  }
}

export function saveProfile(profile: Profile, customName = true): void {
  try {
    const existing = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
    const custom = customName || existing.customName === true;
    localStorage.setItem(KEY, JSON.stringify({ ...profile, ...(custom ? { customName: true } : {}) }));
  } catch {
    // storage unavailable; the profile just won't be remembered
  }
}

function randomColor(): ColorId {
  return PALETTE[Math.floor(Math.random() * PALETTE.length)]!.id;
}

function generateToken(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function readTokenCookie(): string {
  try {
    if (typeof document === "undefined") return "";
    for (const part of document.cookie.split(";")) {
      const [k, v] = part.trim().split("=");
      if (k === TOKEN_COOKIE && v) return decodeURIComponent(v);
    }
  } catch {
    // ignore
  }
  return "";
}

function writeTokenCookie(token: string): void {
  try {
    if (typeof document === "undefined") return;
    document.cookie = `${TOKEN_COOKIE}=${encodeURIComponent(token)}; Max-Age=31536000; Path=/; SameSite=Lax`;
  } catch {
    // ignore
  }
}

/** Persistent browser identity token (no login). Stored in localStorage and mirrored to a cookie. */
export function loadPlayerToken(): string {
  let token = "";
  try {
    const stored = localStorage.getItem(TOKEN_KEY) ?? "";
    if (isPlayerToken(stored)) token = stored;
  } catch {
    // storage unavailable
  }
  if (!token) {
    const cookie = readTokenCookie();
    if (isPlayerToken(cookie)) token = cookie;
  }
  if (!token) token = generateToken();
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // storage unavailable
  }
  writeTokenCookie(token);
  return token;
}
