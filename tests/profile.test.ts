import { describe, expect, it } from "vitest";
import { cleanName } from "../src/net/protocol";
import { FUNNY_NAMES, pickRandomFunnyName } from "../src/ui/profile";

describe("funny names", () => {
  it("are all valid display names, unique, and unchanged by cleaning", () => {
    expect(new Set(FUNNY_NAMES).size).toBe(FUNNY_NAMES.length);
    for (const name of FUNNY_NAMES) expect(cleanName(name)).toBe(name);
  });

  it("avoids already-taken names when picking a random funny name", () => {
    const keep = FUNNY_NAMES[0]!;
    const taken = FUNNY_NAMES.slice(1).map((n) => n.toLowerCase());
    expect(pickRandomFunnyName(taken)).toBe(keep);
    expect(FUNNY_NAMES).not.toContain(pickRandomFunnyName(FUNNY_NAMES));
  });
});
