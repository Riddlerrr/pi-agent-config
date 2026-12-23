import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";

let key = process.env.HINDSIGHT_API_DECISION_MODEL_API_KEY?.trim();
if (!key) {
  try {
    const file = readFileSync(join(homedir(), ".pi", "agent", "hindsight.env"), "utf8");
    key = parseEnv(file).HINDSIGHT_API_DECISION_MODEL_API_KEY?.trim();
  } catch {
    // No readable credential: leave the provider unavailable.
  }
}
if (key) process.stdout.write(key);
