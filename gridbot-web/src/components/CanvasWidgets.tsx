import React, { useEffect, useRef, useState } from "react";

function useThemeTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return undefined;
    const observer = new MutationObserver(() => setTick((t) => t + 1));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-app-theme"],
    });
    return () => observer.disconnect();
  }, []);
  return tick;
}
import type { GridWorldEnv, StateTuple } from "../../shared/env.ts";
import {
  drawBoard,
  drawChart,
  drawLoopDiagram,
  type BoardGeometry,
  type ChartSeries,
  type DrawBoardOptions,
} from "../canvas/renderBoard.ts";

interface BoardCanvasProps {
  env: GridWorldEnv;
  state: StateTuple | null;
  options: DrawBoardOptions;
  onCellClick?: (r: number, c: number) => void;
  renderKey: number | string;
}

export const BoardCanvas: React.FC<BoardCanvasProps> = ({
  env,
  state,
  options,
  onCellClick,
  renderKey,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const geomRef = useRef<BoardGeometry | null>(null);
  const themeTick = useThemeTick();

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const paint = () => {
      const rect = wrap.getBoundingClientRect();
      const w = Math.max(100, Math.floor(rect.width));
      const h = Math.max(100, Math.floor(rect.height));
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      geomRef.current = drawBoard(ctx, w, h, env, state, options);
      ctx.restore();
    };

    paint();
    const ro = new ResizeObserver(paint);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [env, state, options, renderKey, themeTick]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onCellClick || !geomRef.current || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const g = geomRef.current;
    const c = Math.floor((x - g.ox) / g.cs);
    const r = Math.floor((y - g.oy) / g.cs);
    if (r >= 0 && r < g.rows && c >= 0 && c < g.cols) {
      onCellClick(r, c);
    }
  };

  return (
    <div ref={wrapRef} style={{ width: "100%", height: "100%" }}>
      <canvas
        ref={canvasRef}
        onClick={handleClick}
        style={{
          width: "100%",
          height: "100%",
          display: "block",
          cursor: onCellClick ? "pointer" : "default",
        }}
      />
    </div>
  );
};

interface LoopCanvasProps {
  last: { a: number; r: number; s2: StateTuple } | null;
  pulse: number;
  stateText: (s: StateTuple) => string;
  renderKey: number | string;
}

export const LoopCanvas: React.FC<LoopCanvasProps> = ({ last, pulse, stateText, renderKey }) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const themeTick = useThemeTick();

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const paint = () => {
      const rect = wrap.getBoundingClientRect();
      const w = Math.max(200, Math.floor(rect.width));
      const h = Math.max(80, Math.floor(rect.height));
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      drawLoopDiagram(ctx, w, h, last, pulse, stateText);
      ctx.restore();
    };

    paint();
    const ro = new ResizeObserver(paint);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [last, pulse, stateText, renderKey, themeTick]);

  return (
    <div ref={wrapRef} style={{ width: "100%", height: "98px" }}>
      <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block" }} />
    </div>
  );
};

interface ChartCanvasProps {
  title: string;
  series: ChartSeries[];
  minX?: number;
  note?: string;
  renderKey: number | string;
}

export const ChartCanvas: React.FC<ChartCanvasProps> = ({
  title,
  series,
  minX = 50,
  note,
  renderKey,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const themeTick = useThemeTick();

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const paint = () => {
      const rect = wrap.getBoundingClientRect();
      const w = Math.max(160, Math.floor(rect.width));
      const h = Math.max(120, Math.floor(rect.height));
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      drawChart(ctx, w, h, title, series, minX, note);
      ctx.restore();
    };

    paint();
    const ro = new ResizeObserver(paint);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [title, series, minX, note, renderKey, themeTick]);

  return (
    <div ref={wrapRef} style={{ width: "100%", height: "100%" }}>
      <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block" }} />
    </div>
  );
};
