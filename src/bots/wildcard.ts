import { createMlpBot } from "./mlp";
import { rlPolicy } from "./rlPolicy";

/** Uses the RL policy with softmax sampling so it plays strong, unpredictable lines. */
export const wildcardBot = /* @__PURE__ */ createMlpBot("wildcard", rlPolicy, { temperature: 3.0 });
