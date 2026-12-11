import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMediaQuery } from "./FlowControls";

export const consoleWidthsKey = (labId) => `agentRun.console-widths:${labId}`;
const MIN_CHAT = 240;
// The unsaved row is 2 : 3 : 2 (Chat : Agent activity : Token chain, owner reference 2026-12-10). Chat starts no
// narrower than this so its type box, Step and Send stay usable; a visitor can still drag it down to MIN_CHAT.
const DEFAULT_SHARE = 60;
const DEFAULT_CHAT_MIN = 300;
const DEFAULT_CHAT = `minmax(${DEFAULT_CHAT_MIN}px, 0.8fr)`;
const MIN_EVIDENCE = 220;
const PROMPT_WIDTH = 260;
const SEPARATORS = 36;
// An unsaved Chat must not activate fixed-width evidence tracks below its own
// 300px default. Once tracks are established, Home may deliberately use MIN_CHAT.
const MIN_ROW = PROMPT_WIDTH + SEPARATORS + DEFAULT_CHAT_MIN + MIN_EVIDENCE * 2;

function readWidths(key) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "null");
    const chat = Number.isFinite(raw?.chat) && raw.chat >= MIN_CHAT ? raw.chat : null;
    // Migrate a valid two-column choice from the earlier independent resizers; otherwise use A2A's equal split.
    const legacyShare = Number.isFinite(raw?.trace) && raw.trace >= MIN_EVIDENCE && Number.isFinite(raw?.tokens) && raw.tokens >= MIN_EVIDENCE
      ? Math.round((raw.trace / (raw.trace + raw.tokens)) * 100) : DEFAULT_SHARE;
    const share = Number.isFinite(raw?.share) && raw.share >= 25 && raw.share <= 75 ? raw.share : legacyShare;
    return { chat, share };
  } catch { return { chat: null, share: DEFAULT_SHARE }; }
}

function bounds(total, share) {
  const evidence = Math.max(MIN_EVIDENCE * 2, total - PROMPT_WIDTH - SEPARATORS - MIN_CHAT);
  const min = Math.max(25, Math.ceil((MIN_EVIDENCE / evidence) * 100));
  const max = Math.min(75, 100 - min);
  return { evidence, min, max, share: Math.min(max, Math.max(min, share)) };
}

export default function useConsoleWidths(labId, { traceCollapsed = false, tokensCollapsed = false } = {}) {
  const key = consoleWidthsKey(labId);
  const [widths, setWidths] = useState(() => readWidths(key));
  const [total, setTotal] = useState(1180);
  const grid = useRef(null);
  const stopDrag = useRef(() => {});
  useEffect(() => () => stopDrag.current(), []);
  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return undefined;
    // Grid tracks live inside the border, not in the border-box rectangle.
    const measure = () => setTotal(element.clientWidth || element.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver !== "function") { window.addEventListener("resize", measure); return () => window.removeEventListener("resize", measure); }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const update = useCallback((name, value) => {
    setWidths((old) => {
      const next = { ...old, [name]: value };
      try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* lasts for this page */ }
      return next;
    });
  }, [key]);
  // Fractional tracks are useful at desktop widths; compact rows need their real minimums instead.
  // The stacking query alone disables resizing: a compact row still has two visible, working splitters.
  const stacked = useMediaQuery("(max-width: 1100px)");
  // Content width, not only the viewport, decides when seven fixed tracks fit.
  // This also stacks a narrow container in a wider window without hiding any panel.
  const wide = total >= MIN_ROW && !stacked;
  const narrow = stacked;
  const residual = total - PROMPT_WIDTH - SEPARATORS;
  const maxChat = Math.max(MIN_CHAT, residual - MIN_EVIDENCE * 2);
  const chat = widths.chat == null ? null : Math.max(MIN_CHAT, Math.min(maxChat, Math.round(widths.chat)));
  const evidence = Math.max(MIN_EVIDENCE * 2, residual - (chat ?? 0));
  const min = Math.max(25, Math.ceil((MIN_EVIDENCE / evidence) * 100));
  const max = Math.min(75, 100 - min);
  const share = Math.min(max, Math.max(min, widths.share));
  const split = (next) => update("share", Math.min(max, Math.max(min, Math.round(next))));
  const renderedChat = () => {
    if (chat != null) return chat;
    const measured = grid.current ? Number.parseFloat(getComputedStyle(grid.current).gridTemplateColumns.split(" ")[2]) : NaN;
    return Math.max(MIN_CHAT, Math.min(maxChat, Math.round(measured || MIN_CHAT)));
  };
  const splitter = {
    className: "console-resize console-evidence-splitter", role: "separator", tabIndex: narrow ? -1 : 0,
    "aria-label": "Resize Agent activity and Token chain", "aria-orientation": "vertical",
    "aria-valuemin": min, "aria-valuemax": max, "aria-valuenow": share,
    "aria-valuetext": `${share}% Agent activity, ${100 - share}% Token chain`,
    title: "Drag or use arrow keys to resize Agent activity and Token chain",
    "aria-disabled": traceCollapsed || tokensCollapsed ? "true" : undefined,
    onKeyDown: (event) => {
      if (narrow || traceCollapsed || tokensCollapsed) return;
      const next = event.key === "ArrowRight" || event.key === "ArrowUp" ? share + 5
        : event.key === "ArrowLeft" || event.key === "ArrowDown" ? share - 5
          : event.key === "Home" ? min : event.key === "End" ? max : null;
      if (next == null) return;
      event.preventDefault(); split(next);
    },
    onDoubleClick: () => { if (!narrow && !traceCollapsed && !tokensCollapsed) split(DEFAULT_SHARE); },
    onPointerDown: (event) => {
      if (narrow || event.button !== 0 || event.ctrlKey || traceCollapsed || tokensCollapsed) return;
      event.preventDefault();
      const handle = event.currentTarget;
      handle.setPointerCapture?.(event.pointerId);
      const startX = event.clientX;
      // Like A2A, measure the rendered evidence tracks, not the viewport or assumed panel widths.
      const columns = getComputedStyle(grid.current).gridTemplateColumns.split(" ");
      const trace = Number.parseFloat(columns[4]) || 1;
      const tokens = Number.parseFloat(columns[6]) || 1;
      const evidenceWidth = Math.max(1, trace + tokens);
      const startShare = (trace / evidenceWidth) * 100;
      const move = (e) => {
        const next = ((trace + e.clientX - startX) / evidenceWidth) * 100;
        setWidths((old) => {
          // Pointer geometry can need a fractional percentage to follow actual track widths.
          const share = Math.min(max, Math.max(min, Math.round(next * 100) / 100));
          try { localStorage.setItem(key, JSON.stringify({ ...old, share })); } catch { /* page only */ }
          return { ...old, share };
        });
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        stopDrag.current = () => {};
      };
      stopDrag.current = up;
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    },
  };
  const chatResize = {
    className: "console-resize console-chat-splitter", role: "separator", tabIndex: narrow ? -1 : 0,
    "aria-label": "Resize Chat and Agent activity", "aria-orientation": "vertical",
    "aria-valuemin": MIN_CHAT, "aria-valuemax": maxChat, "aria-valuenow": renderedChat(),
    "aria-valuetext": `${renderedChat()} pixel Chat width; Agent activity and Token chain share the remaining space`,
    title: "Drag or use arrow keys to resize Chat and Agent activity",
    onKeyDown: (event) => {
      if (narrow) return;
      const value = renderedChat();
      const next = event.key === "ArrowLeft" ? value - (event.shiftKey ? 96 : 24)
        : event.key === "ArrowRight" ? value + (event.shiftKey ? 96 : 24)
          : event.key === "Home" ? MIN_CHAT : event.key === "End" ? maxChat : null;
      if (next == null) return;
      event.preventDefault(); update("chat", Math.max(MIN_CHAT, Math.min(maxChat, next)));
    },
    onDoubleClick: () => { if (!narrow) update("chat", null); },
    onPointerDown: (event) => {
      if (narrow || event.button !== 0 || event.ctrlKey) return;
      event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
      stopDrag.current();
      // An elastic Chat track need not equal its maximum. Start from what the user sees.
      const columns = getComputedStyle(grid.current).gridTemplateColumns.split(" ");
      const startX = event.clientX, startWidth = chat ?? (Number.parseFloat(columns[2]) || maxChat);
      const move = (e) => update("chat", Math.max(MIN_CHAT, Math.min(maxChat, startWidth + e.clientX - startX)));
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        stopDrag.current = () => {};
      };
      stopDrag.current = up;
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    },
  };
  const handles = { chat: chatResize, evidence: splitter };
  // Flexible factors: at the default share the evidence tracks are 1.2fr and 0.8fr against Chat's 0.8fr.
  // The fr unit is required: Chrome rejects a unitless minmax() maximum.
  const traceTrack = traceCollapsed ? "48px" : tokensCollapsed ? "minmax(220px, 1fr)" : `minmax(220px, ${share / 50}fr)`;
  const tokenTrack = tokensCollapsed ? "48px" : traceCollapsed ? "minmax(220px, 1fr)" : `minmax(220px, ${(100 - share) / 50}fr)`;
  // A width the visitor set is an exact track: both evidence panels keep the remaining space.
  const chatTrack = chat == null ? DEFAULT_CHAT : `${chat}px`;
  const template = `260px 12px ${chatTrack} 12px ${traceTrack} 12px ${tokenTrack}`;
  return { grid, handles, template, wide };
}

// A wide window that is short (a laptop): the Console trims its unsized evidence and working row so the prompt box and Send stay on the
// first screen (owner 2026-12-09). Saved sizes and the agreed 240/200px diagram defaults still win.
export const useShortScreen = () => useMediaQuery("(min-width: 1101px) and (max-height: 900px)");
export function useEvidenceHeight(labId, panel, collapsed, fill = 0) {
  const key = `agentRun.console-height:${labId}:${panel}`;
  const stacked = useMediaQuery("(max-width: 1100px)");
  const short = useShortScreen();
  // Once laid out, the exact available-bottom measurement wins, below the nominal minimum
  // and above the manual resize cap alike; 300/420px are only pre-layout fallbacks.
  const initialHeight = stacked ? 600 : fill > 0 ? fill : short ? 300 : 420;
  const [saved, setSaved] = useState(() => {
    try { const value = Number(localStorage.getItem(key)); return value >= 200 && value <= 900 ? value : null; } catch { return null; }
  });
  const height = saved ?? initialHeight;
  const stopDrag = useRef(() => {});
  useEffect(() => () => stopDrag.current(), []);
  const resize = useCallback((next) => {
    const value = Math.max(200, Math.min(900, Math.round(next)));
    setSaved(value);
    try { localStorage.setItem(key, String(value)); } catch { /* page only */ }
  }, [key]);
  const reset = () => { setSaved(null); try { localStorage.removeItem(key); } catch { /* page only */ } };
  const handle = {
    className: "console-height-resize", role: "separator", tabIndex: collapsed ? -1 : 0,
    "aria-label": `Resize ${panel} height`, "aria-orientation": "horizontal", "aria-disabled": collapsed ? "true" : undefined,
    "aria-valuemin": 200, "aria-valuemax": 900, "aria-valuenow": height, "aria-valuetext": `${height} pixel ${panel} height`,
    title: `Drag or use arrow keys to resize ${panel}`, onDoubleClick: () => { if (!collapsed) reset(); },
    onKeyDown: (event) => {
      if (collapsed) return;
      const next = event.key === "ArrowUp" ? height - (event.shiftKey ? 80 : 40)
        : event.key === "ArrowDown" ? height + (event.shiftKey ? 80 : 40)
          : event.key === "Home" ? 200 : event.key === "End" ? 900 : null;
      if (next == null) return;
      event.preventDefault(); resize(next);
    },
    onPointerDown: (event) => {
      if (collapsed || event.button !== 0 || event.ctrlKey) return;
      event.preventDefault();

      stopDrag.current();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      const startY = event.clientY, startHeight = height;
      const move = (e) => resize(startHeight + e.clientY - startY);
      const up = () => {
        window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); stopDrag.current = () => {};
      };
      stopDrag.current = up;
      window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
    },
  };
  return { height, handle };
}

export function useDiagramHeight(labId) {
  const phone = useMediaQuery("(max-width: 1100px)");
  const key = `agentRun.console-diagram-height:${labId}`;
  const initial = phone ? 200 : 240;
  const readHeight = () => {
    try { const value = localStorage.getItem(key); return { value: value == null ? null : Number(value), saved: value != null }; } catch { return { value: null, saved: false }; }
  };
  const [height, setHeight] = useState(() => {
    const { value, saved } = readHeight();
    return saved && value >= 160 && value <= 720 ? value : initial;
  });
  useEffect(() => {
    // Only an explicit visitor choice crosses breakpoints. An unsaved desktop
    // default must become the 200px phone default, and Reset clears the choice.
    const { value, saved } = readHeight();
    setHeight(saved && value >= 160 && value <= 720 ? value : initial);
  }, [initial]);
  const stopDrag = useRef(() => {});
  useEffect(() => () => stopDrag.current(), []);
  const resize = (next) => {
    const value = Math.max(160, Math.min(720, Math.round(next)));
    setHeight(value);
    try { localStorage.setItem(key, String(value)); } catch { /* page only */ }
  };
  const onKeyDown = (event) => {
    const steps = { ArrowUp: -40, ArrowDown: 40, Home: 160, End: 720 };
    if (!(event.key in steps)) return;
    event.preventDefault();
    resize(event.key === "ArrowUp" || event.key === "ArrowDown" ? height + steps[event.key] : steps[event.key]);
  };
  const onPointerDown = (event) => {
    if (event.button !== 0 || event.ctrlKey) return;
    event.preventDefault();
    stopDrag.current();
    const startY = event.clientY, startHeight = height;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const move = (e) => resize(startHeight + e.clientY - startY);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      stopDrag.current = () => {};
    };
    stopDrag.current = up;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  return { height, onKeyDown, onPointerDown };
}

// The room between the top of the Console grid and the bottom of the page (44px: the padding below the grid).
export function useFillHeight(gridRef, active) {
  const [fill, setFill] = useState(0);
  useLayoutEffect(() => {
    if (!active) { setFill(0); return undefined; }
    const measure = () => {
      const element = gridRef.current;
      if (!element || !element.getBoundingClientRect().width) return; // not laid out yet; retain the last real measurement
      setFill(Math.max(0, Math.floor(window.innerHeight - (element.getBoundingClientRect().top + window.scrollY) - 44)));
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(document.body);
    return () => { window.removeEventListener("resize", measure); observer?.disconnect(); };
  }, [active, gridRef]);
  return fill;
}
