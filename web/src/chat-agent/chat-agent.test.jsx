// The shared chat panel's tests (Rule 31): run in the lab (vitest + Testing Library). The lab mounts
// <ChatPanel mode=... starters=[...]/> with the fetch mock below. Vendored byte-for-byte.
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ChatPanel from "./ChatPanel.jsx";

const META = { mode: "mock", agent: { configured: false, model: null, reason: "Set PREFIX_ANTHROPIC_API_KEY in the lab .env, then restart." }, limits: { messageChars: 2000 } };
const OK = {
  mode: "mock",
  reply: "Refused at the signature check.",
  run: { ok: false, headline: "refused", detail: "okta × p1-exchange · evidence: measured" },
};

beforeEach(() => {
  globalThis.fetch = vi.fn(async (url, init) => {
    const u = String(url);
    if (u.includes("/api/chat/meta")) return { ok: true, status: 200, json: async () => META };
    if (u.includes("/api/chat") && init?.method === "POST") return { ok: true, status: 200, json: async () => OK };
    throw new Error(`unexpected fetch ${u}`);
  });
});
afterEach(() => vi.restoreAllMocks());

describe("ChatPanel (shared, rule 31)", () => {
  test("renders the SIMULATED note, the starters when empty, and no key-missing box in Mock", async () => {
    render(<ChatPanel mode="mock" starters={["run the flow", "break it"]} />);
    expect(await screen.findByTestId("chat-note")).toHaveTextContent(/SIMULATED agent\. No model is called/);
    expect(screen.getAllByTestId("chat-starter")).toHaveLength(2);
    expect(screen.queryByTestId("chat-real-off")).toBeNull();
    expect(screen.getByTestId("chat-mode-chip")).toHaveTextContent("SIMULATED");
  });

  test("a turn: sends message + history, renders the reply and the run chip", async () => {
    const onSend = vi.fn(async () => OK);
    render(<ChatPanel mode="mock" starters={["run the flow"]} onSend={onSend} />);
    fireEvent.change(await screen.findByTestId("chat-input"), { target: { value: "run the flow" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    await waitFor(() => expect(screen.getAllByTestId("chat-msg-agent")).toHaveLength(1));
    expect(onSend).toHaveBeenCalledWith("run the flow", []);
    expect(screen.getByTestId("chat-run")).toHaveTextContent("refused");
    expect(screen.getByTestId("chat-run")).toHaveTextContent("evidence: measured");
  });

  test("without onSend it POSTs /api/chat with a clipped history and renders the server reply", async () => {
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      const u = String(url);
      if (u.includes("/api/chat") && init?.method === "POST") { calls.push({ body: JSON.parse(init.body), status: 200, out: OK }); return { ok: true, status: 200, json: async () => OK }; }
      if (u.includes("/api/chat/meta")) return { ok: true, status: 200, json: async () => META };
      throw new Error(`unexpected fetch ${u}`);
    });
    render(<ChatPanel mode="mock" starters={["a", "b"]} />);
    fireEvent.change(await screen.findByTestId("chat-input"), { target: { value: "hello" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body.message).toBe("hello");
    expect(calls[0].body.history).toEqual([]);
  });

  test("a failed call shows the server's message as an agent error and the panel keeps working", async () => {
    globalThis.fetch = vi.fn(async (url, init) => {
      const u = String(url);
      if (u.includes("/api/chat") && init?.method === "POST") return { ok: false, status: 503, json: async () => ({ error: "agent_not_configured", message: "Set PREFIX_ANTHROPIC_API_KEY …" }) };
      if (u.includes("/api/chat/meta")) return { ok: true, status: 200, json: async () => META };
      throw new Error(`unexpected fetch ${u}`);
    });
    render(<ChatPanel mode="mock" />);
    fireEvent.change(await screen.findByTestId("chat-input"), { target: { value: "go" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    await waitFor(() => expect(screen.getAllByTestId("chat-msg-agent")).toHaveLength(1));
    expect(screen.getByTestId("chat-log")).toHaveTextContent(/Set PREFIX_ANTHROPIC_API_KEY/);
    fireEvent.change(screen.getByTestId("chat-input"), { target: { value: "again" } });
    expect(screen.getByTestId("chat-send").disabled).toBe(false);
  });

  test("Real mode: the REAL note, the chip and the key-missing how-to", async () => {
    render(<ChatPanel mode="real" meta={META} starters={["x"]} />);
    expect(await screen.findByTestId("chat-note")).toHaveTextContent(/REAL agent/);
    expect(screen.getByTestId("chat-mode-chip")).toHaveTextContent("REAL AGENT");
    expect(await screen.findByTestId("chat-real-off")).toHaveTextContent(/PREFIX_ANTHROPIC_API_KEY/);
  });

  test("hostile reply text is rendered inert (control chars become escapes), never as HTML", async () => {
    const evil = { mode: "mock", reply: "a‮b\u0000c", run: null };
    globalThis.fetch = vi.fn(async (url, init) => {
      const u = String(url);
      if (u.includes("/api/chat") && init?.method === "POST") return { ok: true, status: 200, json: async () => evil };
      if (u.includes("/api/chat/meta")) return { ok: true, status: 200, json: async () => META };
      throw new Error(`unexpected fetch ${u}`);
    });
    render(<ChatPanel mode="mock" />);
    fireEvent.change(await screen.findByTestId("chat-input"), { target: { value: "go" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    await waitFor(() => expect(screen.getAllByTestId("chat-msg-agent")).toHaveLength(1));
    const shown = screen.getByTestId("chat-log").textContent;
    expect(shown).toContain("\\u202e");
    expect(shown).toContain("\\u0");
    expect(document.querySelector("img, script, iframe")).toBeNull();
  });
});
