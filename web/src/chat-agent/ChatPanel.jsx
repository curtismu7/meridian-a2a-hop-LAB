// The family's chat panel (Rule 31): a presenter drives the lab's own flow conversationally. Mock
// mode's interpreter runs the lab's flow offline (no model, rule 1); Real mode asks the server's
// key-optional agent. Every reply names what the LAB decided — the same verdict, log line and
// evidence labels the page's buttons produce. The note above the input says which one is running
// (the mode shown is the mode that runs). This file is vendored byte-for-byte: never hand-edit it;
// change the canonical (PR to AI-DEMO-Standalone), then re-vendor.
import React, { useEffect, useRef, useState } from "react";

// The honest note, per mode. The lab may override the flow wording via props.note.
const DEFAULT_NOTE = {
  mock: "SIMULATED agent. No model is called: it reads your message and runs this lab's own flow, then reports what it decided.",
  real: "REAL agent. Each message calls the model through the Anthropic API (billed to the key in this lab's .env); every run it makes is this lab's real machinery.",
};

// All text passes through this inert renderer: control and bidirectional characters become visible
// escapes, so a hostile reply can never hide or reorder text. The lab may pass its own (safeText).
const inert = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

export default function ChatPanel({ mode = "mock", meta = null, starters = [], note = {}, chip = {}, onSend, autoScroll = true }) {
  const [messages, setMessages] = useState([]); // { who: 'you'|'agent', text, run?, error? }
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [fetchedMeta, setFetchedMeta] = useState(null);
  const listRef = useRef(null);
  const seq = useRef(0);
  const effective = mode === "real" ? "real" : "mock";
  const m = meta ?? fetchedMeta;

  useEffect(() => {
    if (meta !== null) return; // the lab pre-fetched: do not fetch again
    let alive = true;
    try {
      fetch("/api/chat/meta")
        .then(r => r.json())
        .then(j => { if (alive) setFetchedMeta(j); })
        .catch(() => {});
    } catch { /* meta is optional */ }
    return () => { alive = false; };
  }, [meta]);

  useEffect(() => {
    if (autoScroll) listRef.current?.scrollTo?.({ top: listRef.current.scrollHeight });
  }, [messages, autoScroll]);

  const send = async (raw) => {
    const message = String(raw ?? "").trim();
    if (!message || busy || onSend === null) return;
    setInput("");
    const id = ++seq.current;
    setMessages(ms => [...ms, { who: "you", text: message }]);
    setBusy(true);
    try {
      if (onSend) {
        const out = await onSend(message, messages);
        setMessages(ms => [...ms, { who: "agent", ...(out ?? { error: true, text: "The chat failed." }) }]);
        return;
      }
      const history = messages.filter(x => !x.error).slice(-40).map(x => ({ role: x.who === "you" ? "user" : "assistant", text: x.text }));
      const r = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, history }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setMessages(ms => [...ms, { who: "agent", error: true, text: j.message || `The chat failed (HTTP ${r.status}).` }]);
      } else {
        setMessages(ms => [...ms, { who: "agent", text: j.reply, run: j.run ?? null, steps: j.steps ?? null }]);
      }
    } catch {
      setMessages(ms => [...ms, { who: "agent", error: true, text: "The chat could not reach this lab's server." }]);
    } finally {
      setBusy(false);
    }
  };

  const noteText = effective === "real" ? (note.real ?? DEFAULT_NOTE.real) : (note.mock ?? DEFAULT_NOTE.mock);
  const noteClass = effective === "real" ? "chat-agent__note chat-agent__note--real" : "chat-agent__note chat-agent__note--sim";
  const keyMissing = effective === "real" && m?.agent?.configured === false;
  const chipWord = effective === "real" ? (chip.real ?? "REAL AGENT") : (chip.mock ?? "SIMULATED");

  return (
    <section className="chat-agent panel" aria-label="Chat with the agent" data-testid="chat-panel">
      <div className="chat-agent__head" data-testid="chat-head">
        <h2 className="chat-agent__title">Chat with the agent</h2>
        <span className={`chat-agent__chip chat-agent__chip--${effective}`} data-testid="chat-mode-chip">{inert(chipWord)}</span>
      </div>
      <p className={noteClass} data-testid="chat-note">{inert(noteText)}</p>
      {keyMissing && <p className="chat-agent__keymissing" data-testid="chat-real-off">{inert(m.agent.reason ?? "The real agent is not configured.")}</p>}
      <div className="chat-agent__log" ref={listRef} data-testid="chat-log">
        {messages.length === 0 && starters.length > 0 && (
          <div className="chat-agent__empty">
            <p className="chat-agent__empty-hint">Ask in words. For example:</p>
            <div className="chat-agent__starters">
              {starters.map(s => (
                <button key={s} type="button" className="chat-agent__starter" data-testid="chat-starter" onClick={() => send(s)} disabled={busy}>{inert(s)}</button>
              ))}
            </div>
          </div>
        )}
        {messages.map((msg, i) => (
          <div key={i} className={`chat-agent__msg chat-agent__msg--${msg.who}${msg.error ? " chat-agent__error" : ""}`} data-testid={`chat-msg-${msg.who}`}>
            <span className="chat-agent__who">{msg.who === "you" ? "You" : "Agent"}</span>
            <div className="chat-agent__body">
              <p>{inert(msg.text)}</p>
              {msg.run && (
                <div className="chat-agent__run" data-testid="chat-run">
                  <span className={`chat-agent__runchip chat-agent__runchip--${msg.run.ok ? "ok" : "deny"}`}>{inert(msg.run.headline ?? (msg.run.ok ? "ran" : "refused"))}</span>
                  {msg.run.detail && <span className="chat-agent__rundetail">{inert(msg.run.detail)}</span>}
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && (
          <div className="chat-agent__msg chat-agent__msg--agent" data-testid="chat-busy-row">
            <span className="chat-agent__who">Agent</span>
            <div className="chat-agent__body"><p className="chat-agent__busy" data-testid="chat-busy">Running…</p></div>
          </div>
        )}
      </div>
      <form className="chat-agent__form" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={effective === "real" ? "Ask the agent to run the flow…" : "Ask in words — for example a run, a fault, a check"}
          aria-label="Message the agent"
          data-testid="chat-input"
          maxLength={2000}
          disabled={busy}
        />
        <button type="submit" disabled={busy || !input.trim()} data-testid="chat-send">{busy ? "…" : "Send"}</button>
      </form>
    </section>
  );
}
