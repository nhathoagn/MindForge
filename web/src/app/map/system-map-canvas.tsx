// system-map-canvas.tsx — đồ thị màn hình toàn hệ thống: SVG pan/zoom tay, layout
// module-grid tính trong useMemo. Click node đi tới trang chi tiết màn.
"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { SystemMap } from "@/lib/api";

const NODE_W = 168;
const NODE_H = 56;
const GAP = 14;
const PAD = 14;
const TITLE_H = 34;
const WRAP_W = 1500;

interface NodePos {
  code: string;
  name: string;
  type: string;
  status: string;
  isEntry: boolean;
  x: number;
  y: number;
}

interface ModuleBox {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  nodes: NodePos[];
}

interface Layout {
  modules: ModuleBox[];
  nodeIndex: Map<string, NodePos>;
  width: number;
  height: number;
}

// layout: screens gom theo module thành các box; các box xếp hàng wrap theo chiều ngang.
// Screens trong một box xếp lưới tối đa 3 cột.
function computeLayout(map: SystemMap): Layout {
  const modules: ModuleBox[] = [];
  const nodeIndex = new Map<string, NodePos>();
  let cursorX = PAD;
  let cursorY = PAD;
  let rowH = 0;
  for (const mod of map.modules) {
    const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(mod.screens.length))));
    const rows = Math.ceil(mod.screens.length / cols);
    const w = cols * (NODE_W + GAP) - GAP + PAD * 2;
    const h = TITLE_H + rows * (NODE_H + GAP) - GAP + PAD;
    if (cursorX > PAD && cursorX + w > WRAP_W) {
      cursorX = PAD;
      cursorY += rowH + GAP * 2;
      rowH = 0;
    }
    const box: ModuleBox = { name: mod.name, x: cursorX, y: cursorY, w, h, nodes: [] };
    mod.screens.forEach((s, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const pos: NodePos = {
        ...s,
        x: cursorX + PAD + col * (NODE_W + GAP),
        y: cursorY + TITLE_H + row * (NODE_H + GAP),
      };
      box.nodes.push(pos);
      nodeIndex.set(s.code, pos);
    });
    modules.push(box);
    cursorX += w + GAP * 2;
    rowH = Math.max(rowH, h);
  }
  const width = Math.max(...modules.map((m) => m.x + m.w), 0) + PAD;
  const height = Math.max(...modules.map((m) => m.y + m.h), 0) + PAD;
  return { modules, nodeIndex, width, height };
}

function nodeCenter(pos: NodePos): { x: number; y: number } {
  return { x: pos.x + NODE_W / 2, y: pos.y + NODE_H / 2 };
}

export default function SystemMapCanvas({ map }: { map: SystemMap }) {
  const router = useRouter();
  const layout = useMemo(() => computeLayout(map), [map]);
  const [view, setView] = useState({ x: 0, y: 0, scale: 0.8 });
  const drag = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  function toWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - view.x) / view.scale,
      y: (clientY - rect.top - view.y) / view.scale,
    };
  }

  function onPointerDown(e: React.PointerEvent<SVGSVGElement>) {
    // chỉ pan khi bấm vào nền, không phải node
    if ((e.target as Element).closest("[data-node]")) return;
    drag.current = { startX: e.clientX, startY: e.clientY, originX: view.x, originY: view.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!drag.current) return;
    setView((v) => ({
      ...v,
      x: drag.current!.originX + (e.clientX - drag.current!.startX),
      y: drag.current!.originY + (e.clientY - drag.current!.startY),
    }));
  }

  function onPointerUp() {
    drag.current = null;
  }

  function onWheel(e: React.WheelEvent<SVGSVGElement>) {
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setView((v) => {
      const scale = Math.min(2.5, Math.max(0.2, v.scale * factor));
      // zoom quanh con trỏ: giữ điểm thế giới dưới con trỏ đứng yên
      const before = toWorld(e.clientX, e.clientY);
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return { ...v, scale };
      const x = e.clientX - rect.left - before.x * scale;
      const y = e.clientY - rect.top - before.y * scale;
      return { x, y, scale };
    });
  }

  function reset() {
    setView({ x: 0, y: 0, scale: 0.8 });
  }

  function zoomBy(factor: number) {
    setView((v) => ({ ...v, scale: Math.min(2.5, Math.max(0.2, v.scale * factor)) }));
  }

  return (
    <div style={{ position: "relative" }}>
      <div className="actions" style={{ position: "absolute", bottom: 8, left: 8, zIndex: 2 }}>
        <button type="button" className="secondary" onClick={() => zoomBy(1.25)} aria-label="Zoom in">
          +
        </button>
        <button type="button" className="secondary" onClick={() => zoomBy(1 / 1.25)} aria-label="Zoom out">
          −
        </button>
        <button type="button" className="secondary" onClick={reset}>
          Fit
        </button>
        <span className="muted" style={{ alignSelf: "center", marginLeft: 8 }}>
          {map.stats.screens} screens · {map.stats.transitions} transitions · kéo để pan, lăn chuột để zoom
        </span>
      </div>
      <svg
        ref={svgRef}
        width="100%"
        height="640"
        style={{
          display: "block",
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 8,
          cursor: drag.current ? "grabbing" : "grab",
          touchAction: "none",
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onWheel={onWheel}
        role="img"
        aria-label="System map of screens and transitions"
      >
        <defs>
          <marker
            id="arrow"
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L8,4 L0,8 z" fill="var(--muted)" />
          </marker>
        </defs>
        <g transform={`translate(${view.x}, ${view.y}) scale(${view.scale})`}>
          {map.edges.map((e, i) => {
            const from = layout.nodeIndex.get(e.from);
            const to = layout.nodeIndex.get(e.to);
            if (!from || !to) return null;
            const a = nodeCenter(from);
            const b = nodeCenter(to);
            // nhích điểm đầu/cuối ra khỏi tâm node để mũi tên không chìm vào box
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = Math.hypot(dx, dy) || 1;
            const trim = Math.min(40, len / 2 - 4);
            const x1 = a.x + (dx / len) * trim;
            const y1 = a.y + (dy / len) * trim;
            const x2 = b.x - (dx / len) * trim;
            const y2 = b.y - (dy / len) * trim;
            const ctrlX = (x1 + x2) / 2 - dy / 10;
            const ctrlY = (y1 + y2) / 2 + dx / 10;
            return (
              <g key={`${e.from}-${e.to}-${i}`}>
                <path
                  d={`M ${x1} ${y1} Q ${ctrlX} ${ctrlY} ${x2} ${y2}`}
                  fill="none"
                  stroke="var(--muted)"
                  strokeWidth={e.role === "side" ? 1 : 1.6}
                  strokeDasharray={e.role === "side" ? "4 3" : undefined}
                  markerEnd="url(#arrow)"
                  opacity={0.75}
                >
                  {e.trigger && <title>{e.trigger}</title>}
                </path>
                {e.trigger && view.scale > 0.95 && (
                  <text
                    x={(x1 + 2 * ctrlX + x2) / 4}
                    y={(y1 + 2 * ctrlY + y2) / 4}
                    fill="var(--muted)"
                    fontSize={10}
                    textAnchor="middle"
                  >
                    {e.trigger}
                  </text>
                )}
              </g>
            );
          })}
          {layout.modules.map((mod) => (
            <g key={mod.name}>
              <rect
                x={mod.x}
                y={mod.y}
                width={mod.w}
                height={mod.h}
                rx={10}
                fill="none"
                stroke="var(--border)"
                strokeWidth={1.5}
              />
              <text x={mod.x + PAD} y={mod.y + 22} fill="var(--muted)" fontSize={12} fontWeight={600}>
                {mod.name}
              </text>
              {mod.nodes.map((n) => (
                <g
                  key={n.code}
                  data-node={n.code}
                  transform={`translate(${n.x}, ${n.y})`}
                  style={{ cursor: "pointer" }}
                  onClick={() => router.push(`/screens/${encodeURIComponent(n.code)}`)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      router.push(`/screens/${encodeURIComponent(n.code)}`);
                    }
                  }}
                  role="link"
                  tabIndex={0}
                  aria-label={`${n.code} ${n.name}`}
                >
                  <rect
                    width={NODE_W}
                    height={NODE_H}
                    rx={8}
                    fill="var(--bg)"
                    stroke={
                      n.status === "deprecated" ? "var(--error)" : n.isEntry ? "var(--accent)" : "var(--border)"
                    }
                    strokeWidth={n.isEntry || n.status === "deprecated" ? 2 : 1}
                    strokeDasharray={n.status === "deprecated" ? "5 3" : undefined}
                  />
                  <text x={10} y={22} fill="var(--fg)" fontSize={12.5} fontWeight={600}>
                    {n.code}
                  </text>
                  <text x={10} y={40} fill="var(--muted)" fontSize={11}>
                    {n.name.length > 22 ? `${n.name.slice(0, 21)}…` : n.name}
                  </text>
                  <text x={NODE_W - 10} y={22} fill="var(--muted)" fontSize={9.5} textAnchor="end">
                    {n.type}
                  </text>
                </g>
              ))}
            </g>
          ))}
        </g>
      </svg>
    </div>
  );
}
