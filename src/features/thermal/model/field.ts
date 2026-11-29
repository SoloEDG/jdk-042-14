import { CELL_COUNT, COLS, AMBIENT_TEMPERATURE, type ThermalSettings, type ThermalSource, type ThermalZone } from '../../../shared/types';

export const FIELD_FLOOR = AMBIENT_TEMPERATURE;

export interface FieldPlan {
  settings: ThermalSettings;
  /** Per-cell heat capacity: 1 + (number of couplings × rate). Shared by all fields. */
  capacity: Float64Array;
  /** Cooling coefficient per cell, including any shared-zone override. */
  cooling: Float64Array;
  /** Stable flat list of adjacent cell pairs (right and below). */
  pairs: Int32Array;
  pairRate: number;
  zoneOf: (ThermalZone | null)[];
}

function zoneContains(zone: ThermalZone, cell: number): boolean {
  const x = cell % COLS, y = Math.floor(cell / COLS);
  return x >= zone.x && x < zone.x + zone.width && y >= zone.y && y < zone.y + zone.height;
}

export function buildFieldPlan(settings: ThermalSettings): FieldPlan {
  const cooling = new Float64Array(CELL_COUNT).fill(settings.cooling);
  const zoneOf: (ThermalZone | null)[] = Array(CELL_COUNT).fill(null);
  // Later zones win when rectangles overlap, so the panel lists them top-down.
  for (const zone of settings.zones) {
    for (let cell = 0; cell < CELL_COUNT; cell++) {
      if (!zoneContains(zone, cell)) continue;
      cooling[cell] = zone.cooling;
      zoneOf[cell] = zone;
    }
  }
  const pairs: number[] = [];
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    if (cell % COLS + 1 < COLS) pairs.push(cell, cell + 1);
    if (cell + COLS < CELL_COUNT) pairs.push(cell, cell + COLS);
  }
  const capacity = new Float64Array(CELL_COUNT).fill(1);
  const rate = Math.max(0, settings.neighborTransfer);
  if (rate > 0) for (const cell of pairs) capacity[cell] += rate;
  return { settings, capacity, cooling, pairs: Int32Array.from(pairs), pairRate: rate, zoneOf };
}

/**
 * Advances an "excess above ambient" field by `dt` seconds: symmetric neighbour exchange,
 * then exponential cooling. Zero excess means ambient, so no floor clamping is needed.
 */
export function advanceExcess(plan: FieldPlan, field: Float64Array, dt: number, scratch?: Float64Array): void {
  const { capacity, cooling, pairs, pairRate } = plan;
  if (!(dt > 0)) return;
  if (pairRate > 0 && pairs.length) {
    const before = scratch ?? field.slice();
    before.set(field);
    for (let i = 0; i < pairs.length; i += 2) {
      const a = pairs[i], b = pairs[i + 1];
      const flow = (before[a] - before[b]) * pairRate * dt;
      field[a] -= flow / capacity[a];
      field[b] += flow / capacity[b];
    }
  }
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    field[cell] *= Math.exp(-cooling[cell] / capacity[cell] * dt);
    if (field[cell] < 0) field[cell] = 0;
  }
}

function cool(plan: FieldPlan, field: Float64Array, dt: number): void {
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    field[cell] *= Math.exp(-plan.cooling[cell] / plan.capacity[cell] * dt);
    if (field[cell] < 0) field[cell] = 0;
  }
}

/**
 * Linear heat decomposition, all in excess-over-ambient units:
 * `total` is the real field; `own` only contains heat injected by this disc;
 * `initial` is the configured starting heat decaying with no injections.
 * Neighbour transfer is whatever remains. This stays exact because the model is linear.
 */
export interface Decomposition { total: Float64Array; own: Float64Array; initial: Float64Array }

export function createDecomposition(initialTemps: ArrayLike<number>): Decomposition {
  const total = new Float64Array(CELL_COUNT);
  for (let cell = 0; cell < CELL_COUNT; cell++) total[cell] = Math.max(0, initialTemps[cell] - FIELD_FLOOR);
  return { total, own: new Float64Array(CELL_COUNT), initial: total.slice() };
}

/**
 * Advances all three fields together. `own` and `initial` are origin tags: heat injected by
 * a disc's own flips, and heat its starting temperature contributed. When tagged heat leaves
 * a cell it does not take its tag along — it becomes "carried in from a neighbour" at the
 * destination — so every disc's heat splits into own / neighbour / starting temperature.
 */
export function advanceDecomposition(plan: FieldPlan, state: Decomposition, dt: number, scratch?: Float64Array): void {
  const { capacity, pairs, pairRate } = plan;
  if (!(dt > 0)) return;
  const { total, own, initial } = state;
  if (pairRate > 0 && pairs.length) {
    const totalBefore = scratch && scratch.length === CELL_COUNT ? scratch : total.slice();
    totalBefore.set(total);
    for (let i = 0; i < pairs.length; i += 2) {
      const a = pairs[i], b = pairs[i + 1];
      const flow = (totalBefore[a] - totalBefore[b]) * pairRate * dt;
      if (flow === 0) continue;
      const from = flow > 0 ? a : b, to = flow > 0 ? b : a;
      const movedTotal = Math.abs(flow) / capacity[from];
      total[from] -= movedTotal;
      total[to] += Math.abs(flow) / capacity[to];
      // Only the fraction that left keeps no origin tag; leftover tagged heat stays put.
      const sourceTotal = totalBefore[from];
      if (sourceTotal > 1e-12) {
        const share = Math.min(1, movedTotal / sourceTotal);
        own[from] = Math.max(0, own[from] * (1 - share));
        initial[from] = Math.max(0, initial[from] * (1 - share));
      }
    }
  }
  cool(plan, total, dt);
  cool(plan, own, dt);
  cool(plan, initial, dt);
}

export function injectHeat(plan: FieldPlan, state: Decomposition, cell: number, amount: number): void {
  const heat = amount / plan.capacity[cell];
  state.total[cell] += heat;
  state.own[cell] += heat;
}

export interface AttributionSample { own: number; neighbor: number; initial: number }

export function attributionAt(state: Decomposition, cell: number): AttributionSample {
  const excess = Math.max(0, state.total[cell]);
  const own = Math.min(excess, Math.max(0, state.own[cell]));
  const initial = Math.min(excess - own, Math.max(0, state.initial[cell]));
  return { own, neighbor: Math.max(0, excess - own - initial), initial };
}

export function dominantSource(settings: ThermalSettings, sample: AttributionSample): ThermalSource {
  const initialSource: ThermalSource = settings.carryHeat ? 'residual' : 'initial';
  // Floating-point dust must not be blamed on neighbours.
  if (sample.neighbor <= 1e-6) return sample.own >= sample.initial ? 'own' : initialSource;
  let best: ThermalSource = initialSource, value = sample.initial;
  if (sample.own > value) { best = 'own'; value = sample.own; }
  if (sample.neighbor > value) best = 'neighbor';
  return best;
}

export function sourceLabels(settings: ThermalSettings): Record<ThermalSource, string> {
  return {
    own: '自身翻转',
    neighbor: settings.neighborTransfer > 0 ? '邻片传热' : '邻片传热（未启用）',
    initial: settings.carryHeat ? '承接余热' : '设定初温',
    residual: '承接余热',
  };
}

export function zoneLabel(zone: ThermalZone | null): { zoneId: string | null; zoneName: string } {
  return zone ? { zoneId: zone.id, zoneName: zone.name } : { zoneId: null, zoneName: '全域默认' };
}

export function maxOf(temps: ArrayLike<number>): number {
  let max = -Infinity;
  for (let i = 0; i < temps.length; i++) if (temps[i] > max) max = temps[i];
  return max;
}

export function sumOf(temps: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < temps.length; i++) sum += temps[i];
  return sum;
}
