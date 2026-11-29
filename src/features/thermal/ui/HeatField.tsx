import { useEffect, useRef } from 'react';
import { COLS, ROWS, type DiscState } from '../../../shared/types';
import { BOARD_HEIGHT, BOARD_WIDTH, drawBoard, locateCell } from '../../patterns';

const PAD_X = 32, PAD_Y = 46, CELL = 33;

export function heatLow(initial: number[]): number { return initial.length ? Math.min(...initial) : 24; }

export function heatColor(temp: number, limit: number, low: number): string {
  const t = Math.max(0, Math.min(1, (temp - low) / Math.max(0.5, limit - low)));
  if (t < 0.5) {
    const k = t / 0.5;
    return `rgba(${Math.round(90 + 130 * k)},${Math.round(150 - 10 * k)},${Math.round(120 - 70 * k)},${0.14 + 0.4 * k})`;
  }
  const k = (t - 0.5) / 0.5;
  return `rgba(${Math.round(220 + 30 * k)},${Math.round(140 - 90 * k)},${Math.round(50 - 20 * k)},${0.55 + 0.4 * k})`;
}

/** Paints the heat layer over an already drawn board. Shared by the editor and the recorder. */
export function paintHeat(ctx: CanvasRenderingContext2D, temps: number[] | null, hotLimit: number, low: number): void {
  if (!temps || !temps.length) return;
  for (let cell = 0; cell < COLS * ROWS; cell++) {
    const temp = temps[cell] ?? low;
    if (temp <= low + 0.25) continue;
    const x = PAD_X + (cell % COLS) * CELL, y = PAD_Y + Math.floor(cell / COLS) * CELL;
    ctx.fillStyle = heatColor(temp, hotLimit, low);
    ctx.beginPath(); ctx.arc(x + 16.5, y + 16.5, 14.6, 0, Math.PI * 2); ctx.fill();
    if (temp >= hotLimit - 1e-6) {
      ctx.strokeStyle = '#8f2d15'; ctx.lineWidth = 2.1;
      ctx.beginPath(); ctx.arc(x + 16.5, y + 16.5, 15.7, 0, Math.PI * 2); ctx.stroke();
    }
  }
}

interface Props {
  discs: DiscState[];
  temps: number[] | null;
  hotLimit: number;
  low: number;
  label: string;
  /** Highlighted cell from a clicked conflict or hotspot, drawn as a ring. */
  focusCell: number | null;
  editable: boolean;
  onPaint: (cell: number, value: number) => void;
}

/** The board canvas with the heat layer on top, so hot cells stay visible while editing. */
export function HeatField({ discs, temps, hotLimit, low, label, focusCell, editable, onPaint }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stroke = useRef<{ value: number; last: number } | null>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
    drawBoard(ctx, discs, BOARD_WIDTH, BOARD_HEIGHT);
    paintHeat(ctx, temps, hotLimit, low);
    if (focusCell !== null) {
      const x = PAD_X + (focusCell % COLS) * CELL + 16.5, y = PAD_Y + Math.floor(focusCell / COLS) * CELL + 16.5;
      ctx.strokeStyle = '#f4e6b4'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(x, y, 17.4, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#2a4a58'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(x, y, 19, 0, Math.PI * 2); ctx.stroke();
    }
  }, [discs, temps, hotLimit, low, focusCell]);

  function cellAt(event: React.PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return locateCell((event.clientX - rect.left) / rect.width * BOARD_WIDTH, (event.clientY - rect.top) / rect.height * BOARD_HEIGHT);
  }
  return <canvas ref={canvas} width={BOARD_WIDTH} height={BOARD_HEIGHT}
    className={editable ? 'board editable heat-field' : 'board heat-field'}
    role="img" aria-label={label}
    onPointerDown={event => {
      if (!editable) return;
      const cell = cellAt(event); if (cell === null) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      stroke.current = { value: 1 - discs[cell].face, last: cell };
      onPaint(cell, stroke.current.value);
    }}
    onPointerMove={event => {
      if (!editable || !stroke.current) return;
      const cell = cellAt(event);
      if (cell !== null && cell !== stroke.current.last) {
        stroke.current.last = cell;
        onPaint(cell, stroke.current.value);
      }
    }}
    onPointerUp={() => { stroke.current = null; }}
    onPointerCancel={() => { stroke.current = null; }}
    onLostPointerCapture={() => { stroke.current = null; }}/>;
}
