import '@testing-library/jest-dom/vitest'

// ReactFlow (@xyflow/react) needs ResizeObserver in jsdom.
class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverMock


// jsdom lacks a localStorage backing store here; the floating-dialog tests need one.
// The published React Flow and Evidence tests read the same browser measurements.
globalThis.DOMMatrixReadOnly = globalThis.DOMMatrixReadOnly || class { constructor() { this.m22 = 1 } }
Object.defineProperties(HTMLElement.prototype, {
  offsetWidth: { configurable: true, get() { return 200 } },
  offsetHeight: { configurable: true, get() { return 80 } },
})
Element.prototype.scrollTo = Element.prototype.scrollTo || function scrollTo() {}
Element.prototype.scrollIntoView = Element.prototype.scrollIntoView || function scrollIntoView() {}
window.scrollTo = window.scrollTo || (() => {})

if (typeof globalThis.localStorage === 'undefined' || !globalThis.localStorage.clear) {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear(), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } };
}
