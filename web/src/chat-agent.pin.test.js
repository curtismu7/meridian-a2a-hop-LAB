// The vendored chat-agent kit (web/src/chat-agent, server/src/chatAgent.js) must stay byte for byte
// what chat-agent.sha256 pins, and the pin names the AI-DEMO-Standalone commit it came from. To
// update: copy shared/chat-agent from AI-DEMO-Standalone main again, then re-pin. Never edit them here.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const webDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "chat-agent");
const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../server/src");

describe("vendored chat-agent kit", () => {
  it("matches chat-agent.sha256, which names the AI-DEMO-Standalone commit", () => {
    const text = fs.readFileSync(path.join(webDir, "chat-agent.sha256"), "utf8");
    expect(text.split("\n")[0]).toMatch(/^# vendored byte for byte from curtismu7\/AI-DEMO-Standalone shared\/chat-agent at [0-9a-f]{7,40}/);
    const pins = text.split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split(/\s+/));
    expect(pins.map(([, f]) => f).sort()).toEqual(["ChatPanel.jsx", "chat-agent.css", "chat-agent.test.jsx"]);
    for (const [h, f] of pins) expect(createHash("sha256").update(fs.readFileSync(path.join(webDir, f))).digest("hex"), f).toBe(h);
    expect(fs.readdirSync(webDir).sort()).toEqual(["ChatPanel.jsx", "chat-agent.css", "chat-agent.sha256", "chat-agent.test.jsx"]);
  });

  it("pins the server-side agent loop too (server/src/chat-agent.sha256)", () => {
    const text = fs.readFileSync(path.join(serverDir, "chat-agent.sha256"), "utf8");
    const pins = text.split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split(/\s+/));
    expect(pins.map(([, f]) => f)).toEqual(["chatAgent.js"]);
    for (const [h, f] of pins) expect(createHash("sha256").update(fs.readFileSync(path.join(serverDir, f))).digest("hex"), f).toBe(h);
  });
});
