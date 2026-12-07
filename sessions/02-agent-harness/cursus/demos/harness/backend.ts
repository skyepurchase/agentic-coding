// The model behind the live build. Pi loads this file next to the harness. It is not edited in class.
//
// It registers the course's endpoint as the provider `rhi`, with its model `coursework`. Both the
// address and the key stay outside this repository. The address comes from rhi's own configuration,
// which `rhi login --endpoint` writes. The key comes from `rhi token`, which Pi runs at each request.
//
// The fallback is Mistral's API, on the model `GLM-5.3`. Its key, too, stays outside this
// repository: the environment variable `MISTRAL_API_KEY`, read once at start. Without it the
// fallback is simply absent, and Pi names the model as not found when it is asked for.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// The address `rhi login --endpoint` stored: `$XDG_CONFIG_HOME/rhi/config.json`, or `~/.config/rhi/config.json`.
function endpoint(): string | undefined {
  const file = path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "rhi", "config.json");
  try {
    const address = JSON.parse(readFileSync(file, "utf8")).endpoint;
    return typeof address === "string" ? address.replace(/\/+$/, "") : undefined;
  } catch {
    return undefined;
  }
}

export default async function (pi: ExtensionAPI) {
  const address = endpoint();
  if (address) {
    pi.registerProvider("rhi", {
      name: "Course endpoint",
      baseUrl: `${address}/v1`,
      api: "openai-completions",
      apiKey: "!rhi token",
      models: [
        {
          id: "coursework",
          name: "Coursework model",
          reasoning: true,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          // The pool serves 262,144 tokens and caps a reply at 32,000. Prompt plus reply must fit, so Pi
          // is told the window is the difference, and compacts before the engine refuses.
          contextWindow: 230_000,
          maxTokens: 32_000,
        },
      ],
    });
  }

  const key = process.env.MISTRAL_API_KEY;
  if (key) {
    pi.registerProvider("mistral", {
      name: "Mistral",
      baseUrl: "https://api.mistral.ai/v1",
      api: "openai-completions",
      apiKey: key,
      models: [
        {
          id: "GLM-5.3",
          name: "GLM-5.3",
          reasoning: true,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 200_000,
          maxTokens: 32_000,
        },
      ],
    });
  }
}
