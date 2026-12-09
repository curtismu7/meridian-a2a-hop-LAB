import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'

const flow = vi.hoisted(() => ({ fits: [], viewports: [] }))
vi.mock('@xyflow/react', async (load) => {
  const actual = await load()
  return {
    ...actual,
    ReactFlow: (props) => {
      flow.props = props
      const { children, onInit } = props
      onInit?.({
        getNodes: () => flow.tall
          ? [{ id: 'one', position: { x: 0, y: 0 }, measured: { width: 200, height: 100 } }, { id: 'two', position: { x: 0, y: 1200 }, measured: { width: 200, height: 100 } }]
          : [{ id: 'one', position: { x: 0, y: 0 }, measured: { width: 200, height: 100 } }, { id: 'two', position: { x: 1600, y: 0 }, measured: { width: 200, height: 100 } }],
        setViewport: (viewport) => { flow.viewports.push(viewport); return Promise.resolve() },
      })
      return <div className="react-flow__renderer">{children}</div>
    },
    Background: () => null,
    Controls: () => null,
  }
})
vi.mock('./diagrams/index.js', () => ({ loadDiagram: () => ({ id: 'test', title: 'Test diagram', nodes: [{ id: 'one', x: 0, y: 0, label: 'One', sub: [], group: 'plain' }], edges: [], steps: [], groups: { plain: { color: 'grey' } } }) }))
vi.mock('./diagram-kit/DiagramKit.jsx', () => ({ ArrowNoLabel: () => null, EdgeLabels: () => null, FitOpen: () => null, Passport: () => null, PassportActions: { Provider: ({ children }) => children } }))

import DiagramView from './DiagramView.jsx'

describe('Step through diagram', () => {
  it('has a narrow-canvas layout instead of scaling a desktop-wide flow to illegibility', () => {
    expect(readFileSync('src/DiagramView.css', 'utf8')).toMatch(/@container\s+diagram\s+\(max-width:\s*600px\)/)
  })
  it('gives secondary node text the light-on-box color without recoloring expanded Passport details', () => {
    const css = readFileSync('src/DiagramView.css', 'utf8')
    expect(css).toMatch(/\.diagram \.dg-node > span\s*\{[^}]*color:\s*var\(--on-box\);[^}]*font-size:\s*12px;/)
    expect(css).toMatch(/@container diagram \(max-width: 600px\)\s*\{[^@]*\.diagram \.dg-node > span\s*\{ font-size: 11px; \}/)
    expect(css).toMatch(/\.diagram \.dk-passport \.dk-passport-chip\s*\{\s*color:\s*var\(--status-info\);\s*\}/)
    expect(css).toMatch(/\.diagram \.dk-passport \.dk-passport-arrow\s*\{\s*color:\s*var\(--muted\);\s*\}/)
    expect(css).toMatch(/\.diagram \.dk-passport \.dk-up\s*\{\s*color:\s*var\(--status-warn\);\s*\}/)
    expect(css).toMatch(/\.diagram \.dk-passport \.dk-down\s*\{\s*color:\s*var\(--status-ok\);\s*\}/)
  })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); flow.fits.length = 0; flow.viewports.length = 0; delete flow.fit; delete flow.tall })
  it('fits after ReactFlow has measured its nodes and the hidden canvas becomes visible', async () => {
    let measure, observeTarget
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback) { measure = callback }
      observe(element) { observeTarget = element }
      disconnect() {}
    })
    const view = render(<DiagramView id="test" />)
    const mountedRenderer = view.container.querySelector('.react-flow__renderer')
    expect(observeTarget).toBe(mountedRenderer)
    expect(flow.fits).toEqual([])
    expect(flow.viewports).toEqual([])
    vi.spyOn(view.getByTestId('diagram-canvas'), 'getBoundingClientRect').mockReturnValue({ width: 1408, height: 460 })
    flow.fit = (options) => { flow.fits.push(options); return Promise.resolve(true) }
    measure([{ contentRect: { width: 0, height: 0 } }])
    expect(flow.fits).toEqual([])
    act(() => { measure([{ contentRect: { width: 1408, height: 460 } }]) })
    expect(flow.fits).toEqual([])
    await waitFor(() => expect(flow.viewports).toHaveLength(1))
    // These nodes are horizontal-fit, so keep the 24px horizontal inset and center vertically.
    const viewport = flow.viewports[0]
    expect(viewport.x).toBe(24)
    expect(viewport.zoom).toBeCloseTo(1360 / 1800)
    expect(viewport.y).toBeCloseTo((460 - 48) / 2 - 50 * viewport.zoom)
  })
  it('keeps a narrow-layout box where the person drags it', async () => {
    let measure
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback) { measure = callback }
      observe() {}
      disconnect() {}
    })
    render(<DiagramView id="test" />)
    act(() => { measure([{ contentRect: { width: 343, height: 520 } }]) })
    expect(flow.props.nodes[0].position).toEqual({ x: 0, y: 0 })
    act(() => { flow.props.onNodesChange([{ id: 'one', type: 'position', position: { x: 18, y: 26 } }]) })
    await waitFor(() => expect(flow.props.nodes[0].position).toEqual({ x: 18, y: 26 }))
    await waitFor(() => expect(flow.viewports).toHaveLength(1))
    act(() => { flow.props.onNodesChange([{ id: 'one', type: 'position', position: { x: 20, y: 30 }, dragging: true }]) })
    expect(flow.viewports).toHaveLength(1)
    act(() => { flow.props.onNodesChange([{ id: 'one', type: 'position', position: { x: 20, y: 30 }, dragging: false }]) })
    await waitFor(() => expect(flow.viewports.length).toBeGreaterThan(1))
  })
  it('retains 24px vertical clearance for a desktop graph whose height determines the fit', async () => {
    let measure
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback) { measure = callback }
      observe() {}
      disconnect() {}
    })
    flow.tall = true
    render(<DiagramView id="test" />)
    act(() => { measure([{ contentRect: { width: 1406, height: 458 } }]) })
    await waitFor(() => expect(flow.viewports).toHaveLength(1))
    const viewport = flow.viewports[0]
    expect(viewport.y).toBe(24)
    expect(viewport.zoom).toBeCloseTo(410 / 1300)
    expect(viewport.x).toBeCloseTo((1406 - 48) / 2 - 100 * viewport.zoom)
  })
})
