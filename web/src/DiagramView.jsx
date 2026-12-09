import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ReactFlow, Background, Controls, Handle, Position, MarkerType, getNodesBounds, getViewportForBounds } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import './DiagramView.css'
import { ArrowNoLabel, EdgeLabels, FitOpen, Passport, PassportActions } from './diagram-kit/DiagramKit.jsx'
import { boxPassport, inOutPoint } from './diagram-kit/diagramKit.js'
import './diagram-kit/diagram-kit.css'
import { loadDiagram } from './diagrams/index.js'
import { useStepper, SPEEDS } from './stepper.js'
import { fillCast } from './cast.js'

// Renders diagram-studio/1 data (rule 17): the shared DiagramView pattern from the other labs.
// Boxes are movable; Reset puts every box back and stops the walkthrough; Simulate walks the steps.
// The demo's current hop can drive the walkthrough: prop `stepIndex` (or null to leave it alone).
export function usePositions(diagram) {
  const original = useMemo(() => Object.fromEntries(diagram.nodes.map((n) => [n.id, { x: n.x, y: n.y }])), [diagram])
  const [positions, setPositions] = useState(original)
  useEffect(() => {
    setPositions(original)
  }, [original])
  const move = useCallback((id, position) => setPositions((p) => ({ ...p, [id]: position })), [])
  const reset = useCallback(() => setPositions(original), [original])
  return { positions, move, reset, original }
}

// Arrows run left to right (out on the right, in on the left). An arrow that points back to the left uses the
// "back" handles. Boxes stacked in one column join top to bottom instead. Same rule as diagram-studio's canvas.
function BoxNode({ data }) {
  return (
    <div className={`dg-node dg-node--${data.color}`}>
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="source" position={Position.Left} id="back-out" className="handle-back" isConnectable={false} />
      <Handle type="target" position={Position.Top} id="top-in" />
      <Handle type="source" position={Position.Top} id="top-out" isConnectable={false} />
      <strong>{data.label}</strong>
      {data.sub.map((line, i) => (
        <span key={`${i}-${line}`}>{line}</span>
      ))}
      <Handle type="source" position={Position.Right} id="out" />
      <Handle type="target" position={Position.Right} id="back-in" className="handle-back" isConnectable={false} />
      <Handle type="target" position={Position.Bottom} id="bottom-in" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} id="bottom-out" />
      {data.passport && <Passport p={data.passport} />}
    </div>
  )
}
const nodeTypes = { box: BoxNode }

// The curve only: every label is drawn by the diagram kit's EdgeLabels, in a layer above the boxes,
// placed so no two labels overlap and none sits on a box (the shared standard, UI patterns §8c).
const edgeTypes = { arrow: ArrowNoLabel }

const STACKED = 60

export function toFlow(diagram, positions, activeEdges, simulating) {
  const nodes = diagram.nodes.map((n) => ({
    id: n.id,
    type: 'box',
    position: positions[n.id] ?? { x: n.x, y: n.y },
    ariaLabel: `${n.label}. ${(n.sub ?? []).join('. ')}`,
    data: { label: fillCast(n.label), sub: (n.sub ?? []).map(fillCast), color: diagram.groups[n.group]?.color ?? 'grey' },
  }))
  const at = new Map(nodes.map((n) => [n.id, n.position]))
  const edges = diagram.edges.map((e, i) => {
    const on = activeEdges.has(i)
    const from = at.get(e.source)
    const to = at.get(e.target)
    const vertical = Math.abs(to.x - from.x) < STACKED
    const back = e.back || (!vertical && to.x < from.x)
    const up = to.y < from.y
    const handles = vertical
      ? { sourceHandle: up ? 'top-out' : 'bottom-out', targetHandle: up ? 'bottom-in' : 'top-in' }
      : { sourceHandle: back ? 'back-out' : 'out', targetHandle: back ? 'back-in' : 'in' }
    return {
      id: `e${i}`,
      type: 'arrow',
      source: e.source,
      target: e.target,
      ...handles,
      animated: on,
      markerEnd: { type: MarkerType.ArrowClosed },
      className: `${on ? 'edge-on' : simulating ? 'edge-dim' : ''}${e.dashed ? ' edge-dashed' : ''}`,
      data: { vertical },
    }
  })
  return { nodes, edges }
}

// One label item per arrow, for the kit's EdgeLabels layer (above the boxes, never overlapping).
export function toLabelItems(diagram, edges, active) {
  return diagram.edges.map((e, i) => ({
    id: `e${i}`,
    text: fillCast(e.label ?? ''),
    source: e.source,
    target: e.target,
    sourceHandle: edges[i]?.sourceHandle,
    targetHandle: edges[i]?.targetHandle,
    active: active.has(i),
    dim: active.size > 0 && !active.has(i),
  }))
}

// Labels sit where the arrow meets the box: mid height on out/in, 70% down on the back pair (the kit's inOutPoint).
export const labelPointFor = (box, handle) => inOutPoint(box, String(handle))

function FitMeasuredNodes({ canvasRef, fitView, fitDimensions, onSize }) {
  useEffect(() => {
    // Hidden ancestors may never report their reveal, but ReactFlow's renderer does.
    const renderer = canvasRef.current?.querySelector('.react-flow__renderer')
    if (!renderer || typeof ResizeObserver !== 'function') return undefined
    let width = 0, height = 0, frame = 0
    const observer = new ResizeObserver(([entry]) => {
      const nextWidth = entry.contentRect.width, nextHeight = entry.contentRect.height
      if (!nextWidth || !nextHeight || (nextWidth === width && nextHeight === height)) return
      width = nextWidth; height = nextHeight
      fitDimensions.current = { width: nextWidth, height: nextHeight }
      onSize?.(nextWidth <= 600)
      // ReactFlow finishes updating its public node measurements in this frame.
      // Reading them synchronously after display can retain hidden-node heights.
      if (frame) cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => fitView(true))
    })
    observer.observe(renderer)
    return () => { cancelAnimationFrame(frame); observer.disconnect() }
  }, [fitView, onSize, canvasRef])
  return null
}

export default function DiagramView({ id, stepIndex = null, heading = 'h3' }) {
  const diagram = useMemo(() => loadDiagram(id), [id])
  const { positions, move, reset } = usePositions(diagram)
  const narrowDefaults = useMemo(() => Object.fromEntries(diagram.nodes.map((node, index) => [node.id, index < 2 ? { x: 0, y: index * 220 } : { x: 155, y: (index - 2) * 170 }])), [diagram])
  const [narrowPositions, setNarrowPositions] = useState(narrowDefaults)
  const moveNarrow = useCallback((nodeId, position) => setNarrowPositions((previous) => ({ ...previous, [nodeId]: position })), [])
  const resetNarrow = useCallback(() => setNarrowPositions(narrowDefaults), [narrowDefaults])
  const [s, dispatch] = useStepper(diagram.steps?.length ?? 0)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    dispatch({ type: 'total', total: diagram.steps?.length ?? 0 })
  }, [diagram, dispatch])
  // The demo's hop drives the walkthrough when the app says so (stepIndex prop wins over Simulate).
  // Explicit Reset puts both layouts back without treating a resize as a reset.
  useEffect(() => {
    if (stepIndex != null) dispatch({ type: 'goto', step: Math.min(stepIndex, diagram.steps.length - 1) })
  }, [stepIndex, dispatch, diagram.steps.length])

  const flowRef = useRef(null)
  const canvasRef = useRef(null)
  const fitDimensions = useRef(null)
  const fitView = useCallback((measure = false) => {
    const instance = flowRef.current
    const { width, height } = fitDimensions.current ?? {}
    if (!width || !height || !instance) return
    const nodes = instance.getNodes()
    if (!nodes.length) return
    // A reveal can expose public node positions before measured dimensions.
    // offsetWidth/Height is ReactFlow's committed, untransformed DOM measure.
    const measured = nodes.map((node) => {
      const element = canvasRef.current?.querySelector(`[data-id="${node.id}"]`)
      const width = element?.offsetWidth, height = element?.offsetHeight
      return width && height ? { ...node, measured: { width, height } } : node
    })
    if (measure && measured.some((node) => !node.measured?.width || !node.measured?.height)) return
    const bounds = getNodesBounds(measured)
    const viewport = getViewportForBounds(bounds, width - 48, height - 48, 0.2, 1, 0)
    const verticalFit = bounds.height * viewport.zoom / (height - 48) > bounds.width * viewport.zoom / (width - 48)
    // Align the dimension that determines the fit to its 24px inset;
    // leave the other dimension centered. No special-case for the narrow graph.
    void instance.setViewport({ ...viewport, x: verticalFit ? viewport.x : 24 - bounds.x * viewport.zoom, y: verticalFit ? 24 - bounds.y * viewport.zoom : viewport.y })
  }, [])
  // The observer schedules fitting after the newly selected layout has rendered;
  // fitting here as well would run once before that transaction and move a dragged box.
  const doReset = useCallback(() => {
    setOpen(null)
    reset()
    resetNarrow()
    dispatch({ type: 'stop' })
    // Measure after the reset node positions have been rendered.
    requestAnimationFrame(fitView)
  }, [reset, resetNarrow, dispatch, fitView])
  const step = s.step >= 0 ? diagram.steps[s.step] : null
  const active = useMemo(() => new Set(step?.edges ?? []), [step])
  const { nodes, edges } = useMemo(() => {
    // Preserve every original node/edge and the person's arrangement in the
    // active layout. Narrow defaults avoid an illegible desktop-wide phone flow.
    return toFlow(diagram, narrow ? narrowPositions : positions, active, s.step >= 0)
  }, [diagram, positions, narrowPositions, narrow, active, s.step])
  // Click a box and it expands in place with its details (the shared diagram kit's Passport, §8c).
  const [open, setOpen] = useState(null)
  const graph = useMemo(() => ({
    nodes: diagram.nodes.map((n) => ({ id: n.id, label: fillCast(n.label), sub: (n.sub ?? []).map(fillCast), group: n.group })),
    edges: diagram.edges.map((e) => ({ source: e.source, target: e.target, label: fillCast(e.label ?? '') })),
    groups: diagram.groups,
  }), [diagram])
  const passportFor = useMemo(() => (nid) => boxPassport(graph, nid), [graph])
  const withPassport = useMemo(
    () => nodes.map((n) => ({ ...n, zIndex: n.id === open ? 10 : undefined, data: { ...n.data, passport: n.id === open ? passportFor(n.id) : null } })),
    [nodes, open, passportFor]
  )
  const items = useMemo(() => toLabelItems(diagram, edges, active), [diagram, edges, active])
  const onNodesChange = useCallback(
    (changes) => {
      for (const change of changes) if (change.type === 'position' && change.position) (narrow ? moveNarrow : move)(change.id, change.position)
      // On release, the rendered positions include the person's new arrangement.
      if (changes.some((change) => change.type === 'position' && change.dragging === false)) requestAnimationFrame(fitView)
    },
    [move, moveNarrow, narrow, fitView],
  )
  const H = heading

  return (
    <section className="diagram" aria-label={fillCast(diagram.title)} data-diagram={diagram.id}>
      <H className="diagram__title">{fillCast(diagram.title)}</H>
      {diagram.lede && <p className="lede">{fillCast(diagram.lede)}</p>}
      <div className="diagram__toolbar" role="group" aria-label={`${fillCast(diagram.title)}: diagram controls`}>
        <button type="button" className="primary" onClick={() => dispatch({ type: 'simulate' })}>
          Simulate
        </button>
        <button type="button" onClick={() => dispatch({ type: 'prev' })}>
          Back
        </button>
        <button type="button" onClick={() => dispatch({ type: 'next' })}>
          Next
        </button>
        {s.paused ? (
          <button type="button" onClick={() => dispatch({ type: 'resume' })}>
            Resume
          </button>
        ) : (
          <button type="button" onClick={() => dispatch({ type: 'pause' })} disabled={s.step < 0}>
            Pause
          </button>
        )}
        <button type="button" onClick={doReset}>
          Reset diagram
        </button>
        <label className="inline-field">
          Speed
          <select value={s.speed} onChange={(e) => dispatch({ type: 'speed', speed: e.target.value })}>
            {SPEEDS.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="diagram__canvas" data-testid="diagram-canvas" ref={canvasRef}>
        <PassportActions.Provider value={{ open: setOpen, close: () => setOpen(null), link: (nid) => { const u = new URL(window.location.href); u.searchParams.set('box', nid); return u.toString() } }}>
          <ReactFlow
            nodes={withPassport}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onNodeClick={(_, n) => setOpen((o) => (o === n.id ? null : n.id))}
            onPaneClick={() => setOpen(null)}
            nodesDraggable
            nodesConnectable={false}
            onInit={(instance) => {
              flowRef.current = instance
            }}
            fitView
            fitViewOptions={{ maxZoom: 1 }}
            proOptions={{ hideAttribution: true }}
            minZoom={0.2}
          >
            <Background />
            <Controls showInteractive={false} />
            <EdgeLabels items={items} pointFor={labelPointFor} fallback={{ w: 240, h: 110 }} />
            <FitMeasuredNodes canvasRef={canvasRef} fitView={fitView} fitDimensions={fitDimensions} onSize={setNarrow} />
            <FitOpen open={open} closePadding={0.08} />
          </ReactFlow>
        </PassportActions.Provider>
      </div>
      <p className="diagram__now" role="status" data-testid="step-text">
        {step ? (
          <>
            <strong>
              Step {s.step + 1} of {diagram.steps.length}: {fillCast(step.title)}.
            </strong>{' '}
            {fillCast(step.what)}
          </>
        ) : (
          'Press Simulate, or Next to step through. Drag the boxes to rearrange them.'
        )}
      </p>
    </section>
  )
}
