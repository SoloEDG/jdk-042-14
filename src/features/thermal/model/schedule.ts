import {
  CELL_COUNT,
  type CueSpan,
  type FlipEvent,
  type Scene,
  type SceneLock,
  type ShowDocument,
  type ThermalConflict,
  type ThermalSettings,
  type ThermalWait,
} from '../../../shared/types';
import { orderCells } from '../../rules';
import {
  FIELD_FLOOR,
  advanceDecomposition,
  buildFieldPlan,
  createDecomposition,
  injectHeat,
  maxOf,
  type Decomposition,
  type FieldPlan,
} from './field';

const STEP = 0.1;
const PROJECT_LIMIT = 240;
const EPS = 1e-6;

export interface InitialTemps { values: Float64Array; carried: boolean }

/** The temperature every disc starts at: either the configured value or the previous show's residue. */
export function resolveInitialTemps(settings: ThermalSettings): InitialTemps {
  const carried = settings.carryHeat && Array.isArray(settings.residualTemperature) && settings.residualTemperature.length === CELL_COUNT;
  const values = new Float64Array(CELL_COUNT);
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    const raw = carried ? settings.residualTemperature![cell] : settings.initialTemperature;
    values[cell] = Math.max(FIELD_FLOOR, Number.isFinite(raw) ? raw : settings.initialTemperature);
  }
  return { values, carried };
}

class Engine {
  readonly plan: FieldPlan;
  state: Decomposition;
  time = 0;
  private scratch = new Float64Array(CELL_COUNT);

  constructor(plan: FieldPlan, state: Decomposition, time = 0) {
    this.plan = plan;
    this.state = state;
    this.time = time;
  }
  clone(): Engine {
    return new Engine(this.plan, {
      total: this.state.total.slice(),
      own: this.state.own.slice(),
      initial: this.state.initial.slice(),
    }, this.time);
  }
  advanceBy(dt: number): void {
    advanceDecomposition(this.plan, this.state, dt, this.scratch);
    this.time += dt;
  }
  advanceTo(target: number): void {
    let remaining = target - this.time;
    if (remaining <= EPS) return;
    const whole = Math.floor(remaining / STEP);
    for (let i = 0; i < whole; i++) this.advanceBy(STEP);
    remaining -= whole * STEP;
    if (remaining > EPS) this.advanceBy(remaining);
  }
  heat(cell: number): void { injectHeat(this.plan, this.state, cell, this.plan.settings.heatPerFlip); }
  temp(cell: number): number { return FIELD_FLOOR + this.state.total[cell]; }
  canStart(cell: number): boolean {
    const next = this.temp(cell) + this.plan.settings.heatPerFlip / this.plan.capacity[cell];
    return next <= this.plan.settings.hotLimit + 1e-9;
  }
}

function zoneInfo(plan: FieldPlan, cell: number): { zoneId: string | null; zoneName: string } {
  const zone = plan.zoneOf[cell];
  return zone ? { zoneId: zone.id, zoneName: zone.name } : { zoneId: null, zoneName: '全域默认' };
}

function where(cell: number): string {
  return `${cell % 32 + 1} 列 / ${Math.floor(cell / 32) + 1} 行`;
}

interface Projection { time: number; ready: number[] }

/**
 * Copies the current field and simulates pure cooling until at least one pending disc can
 * start again. Returns null when no pending disc can ever restart within the horizon, which
 * is the signal for a hard temperature conflict.
 */
function projectReady(engine: Engine, pending: number[]): Projection | null {
  const probe = engine.clone();
  let previous = maxOf(probe.state.total);
  while (probe.time - engine.time < PROJECT_LIMIT) {
    probe.advanceBy(STEP);
    const ready = pending.filter(cell => probe.canStart(cell));
    if (ready.length) return { time: probe.time, ready };
    const current = maxOf(probe.state.total);
    if (previous - current < 1e-7) return null;
    previous = current;
  }
  return null;
}

interface SceneRun {
  settled: number;
  end: number;
  events: FlipEvent[];
  waits: ThermalWait[];
  conflicts: ThermalConflict[];
  /** First flip that starts after a locked window has already closed. */
  outside: { time: number; cell: number } | null;
}

interface RunOptions {
  engine: Engine;
  scene: Scene;
  previous: number[];
  floor: number;
  window: SceneLock | null;
  order: number[];
  rules: ShowDocument['rules'];
  thermal: boolean;
}

/**
 * Packs one scene: discs that are cool enough start immediately, discs that are still hot
 * wait locally while the rest of the board keeps flipping, and the scene's dwell is spent
 * cooling the whole field before the next scene starts.
 */
function runScene(options: RunOptions): SceneRun {
  const { engine, scene, previous, window, order, rules, thermal } = options;
  const events: FlipEvent[] = [], waits: ThermalWait[] = [], conflicts: ThermalConflict[] = [];
  const pending = order.map((cell, rank) => ({ cell, rank }));
  const slots = Array(rules.capacity).fill(options.floor) as number[];
  const limit = engine.plan.settings.hotLimit;
  let nextStart = options.floor, settled = options.floor, stalled = false;
  let outside: SceneRun['outside'] = null;
  engine.advanceTo(options.floor);

  const pickHottest = (cells: number[]): number =>
    cells.reduce((best, cell) => engine.temp(cell) > engine.temp(best) ? cell : best, cells[0]);

  while (pending.length) {
    const base = Math.max(nextStart, Math.min(...slots), engine.time);
    engine.advanceTo(base);
    let ready = thermal ? pending.filter(item => engine.canStart(item.cell)) : pending.slice();
    // A disc that is too hot right now has to sit out some flips; the scheduler only
    // lowers its overall start frequency, it never lengthens a single flip.
    const blockedNow = thermal ? pending.filter(item => !engine.canStart(item.cell)).length : 0;
    let start = base;
    if (!ready.length) {
      const projected = stalled ? null : projectReady(engine, pending.map(item => item.cell));
      if (projected) {
        engine.advanceTo(projected.time);
        start = projected.time;
        const allowed = new Set(projected.ready);
        ready = pending.filter(item => allowed.has(item.cell));
        const gated = pickHottest(pending.map(item => item.cell));
        waits.push({
          time: base, duration: start - base, cell: gated, sceneId: scene.id,
          // While several discs are too hot the show lowers its start frequency; a lone
          // blocked disc is just that disc waiting out the heat conducted from its neighbour.
          kind: blockedNow > 1 ? 'frequency' : 'cooling',
          temp: engine.temp(gated), blocked: blockedNow, ...zoneInfo(engine.plan, gated),
        });
      } else {
        stalled = true;
        const gated = pickHottest(pending.map(item => item.cell));
        const temp = engine.temp(gated), zone = zoneInfo(engine.plan, gated);
        // One temperature conflict per scene is enough; later discs inherit the same cause.
        if (!conflicts.some(item => item.kind === 'temperature')) conflicts.push({
          time: base, kind: 'temperature', cell: gated, sceneId: scene.id, ...zone, temp, limit,
          message: `线圈 ${where(gated)} 在 ${base.toFixed(2)} 秒仍有 ${temp.toFixed(1)}°C，再多等待也无法让下一次翻转压到 ${limit}°C 以下（散热区「${zone.zoneName}」）。场景「${scene.name}」只能超温继续，请降低初温或提高散热。`,
        });
        ready = pending.slice();
      }
    }
    ready.sort((a, b) => a.rank - b.rank);
    const item = ready[0];
    const slot = slots.indexOf(Math.min(...slots));
    const end = start + rules.duration / 1000;
    if (window && start >= window.end - EPS && !outside) outside = { time: start, cell: item.cell };
    events.push({ cell: item.cell, from: previous[item.cell], to: scene.cells[item.cell], start, end, sceneId: scene.id });
    slots[slot] = end;
    if (thermal) engine.heat(item.cell);
    nextStart = start + rules.stagger / 1000;
    settled = Math.max(settled, end);
    pending.splice(pending.findIndex(entry => entry.cell === item.cell), 1);
  }
  return { settled, end: settled + scene.hold, events, waits, conflicts, outside };
}

/** A locked window is a hard, non-drifting interval: the scene starts at the window, never after it. */
function lockConflicts(options: RunOptions, run: SceneRun): ThermalConflict[] {
  const window = options.window;
  if (!window) return [];
  if (run.outside) {
    const { time, cell } = run.outside;
    const zone = zoneInfo(options.engine.plan, cell);
    return [{
      time, kind: 'window', cell, sceneId: options.scene.id, ...zone,
      temp: options.engine.temp(cell), limit: options.engine.plan.settings.hotLimit,
      message: `场景「${options.scene.name}」无法在锁定窗口 ${window.start.toFixed(2)}–${window.end.toFixed(2)} 秒内完成：最先越界的是「${zone.zoneName}」${where(cell)}，它在 ${time.toFixed(2)} 秒才开始翻转。窗口保持原位，不会向后漂移。`,
    }];
  }
  if (run.settled > window.end + 1e-6) {
    const last = run.events.reduce((best, event) => event.end > best.end ? event : best, run.events[0]);
    const cell = last ? last.cell : 0;
    const zone = zoneInfo(options.engine.plan, cell);
    return [{
      time: last ? last.end : window.end, kind: 'window', cell, sceneId: options.scene.id, ...zone,
      temp: options.engine.temp(cell), limit: options.engine.plan.settings.hotLimit,
      message: `场景「${options.scene.name}」最后一次翻转要到 ${(last ? last.end : window.end).toFixed(2)} 秒才结束，超出锁定窗口 ${window.start.toFixed(2)}–${window.end.toFixed(2)} 秒。最先冲突的是「${zone.zoneName}」${where(cell)}。窗口保持原位，不会向后漂移。`,
    }];
  }
  return [];
}

export interface ScheduledShow {
  events: FlipEvent[];
  cues: CueSpan[];
  duration: number;
  peak: number;
  waits: ThermalWait[];
  conflicts: ThermalConflict[];
  sceneWaits: Record<string, number>;
  sceneStart: Record<string, number>;
  initialTemps: Float64Array;
  initialCarried: boolean;
}

export function scheduleShow(document: ShowDocument, thermal: boolean): ScheduledShow {
  const settings = document.thermal;
  const initial = resolveInitialTemps(settings);
  const plan = buildFieldPlan(settings);
  let engine = new Engine(plan, createDecomposition(initial.values));
  let cells = Array(CELL_COUNT).fill(0) as number[];
  let cursor = 0;
  const events: FlipEvent[] = [], cues: CueSpan[] = [], waits: ThermalWait[] = [], conflicts: ThermalConflict[] = [];
  const sceneWaits: Record<string, number> = {}, sceneStart: Record<string, number> = {};

  for (const scene of document.scenes) {
    const lock = thermal && scene.lockedWindow && scene.lockedWindow.end > scene.lockedWindow.start ? scene.lockedWindow : null;
    let floor = cursor;
    if (lock && lock.start > floor) floor = lock.start;
    if (lock && floor >= lock.end - EPS) {
      const cell = scene.cells.findIndex((value, index) => value !== cells[index]);
      const info = cell >= 0 ? zoneInfo(plan, cell) : { zoneId: null, zoneName: '全域默认' };
      conflicts.push({
        time: lock.end, kind: 'window', cell: cell >= 0 ? cell : null, sceneId: scene.id, ...info,
        temp: maxOf(engine.state.total) + FIELD_FLOOR, limit: settings.hotLimit,
        message: `场景「${scene.name}」的锁定窗口 ${lock.start.toFixed(2)}–${lock.end.toFixed(2)} 秒在上一场景结束（${cursor.toFixed(2)} 秒）前就已关闭。窗口保持原位，不会向后漂移。`,
      });
    }
    const order = orderCells(scene.cells.flatMap((value, index) => value !== cells[index] ? [index] : []), document.rules.order);
    const trial = engine.clone();
    const options: RunOptions = { engine: trial, scene, previous: cells, floor, window: lock, order, rules: document.rules, thermal };
    // Never speed up the rule's start interval to squeeze into a window: the window either
    // fits under the show's own rules, or the first offending region/time is reported.
    const run = runScene(options);
    events.push(...run.events);
    waits.push(...run.waits);
    conflicts.push(...lockConflicts(options, run), ...run.conflicts);
    const start = run.events.reduce((best, event) => Math.min(best, event.start), Number.POSITIVE_INFINITY);
    const resolvedStart = run.events.length ? start : floor;
    cues.push({ sceneId: scene.id, start: resolvedStart, settled: run.settled, end: run.end, flips: order.length, locked: !!lock });
    sceneStart[scene.id] = resolvedStart;
    sceneWaits[scene.id] = run.waits.reduce((sum, wait) => sum + wait.duration, 0);
    engine = trial;
    cursor = run.end;
    cells = scene.cells.slice();
  }
  const boundaries = events.flatMap(event => [{ t: event.start, delta: 1 }, { t: event.end, delta: -1 }]).sort((a, b) => a.t - b.t || a.delta - b.delta);
  let peak = 0, active = 0;
  for (const boundary of boundaries) { active += boundary.delta; peak = Math.max(peak, active); }
  return {
    events, cues, waits, conflicts, duration: cursor, peak,
    sceneWaits, sceneStart, initialTemps: initial.values, initialCarried: initial.carried,
  };
}
