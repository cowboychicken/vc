import { createMlpBot } from "./mlp";
import { rlPolicy } from "./rlPolicy";

export const rlBot = /* @__PURE__ */ createMlpBot("rl", rlPolicy);
