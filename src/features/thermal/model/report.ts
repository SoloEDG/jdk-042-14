import {
  CELL_COUNT,
  type TemperatureFrame,
  type ThermalReport,
  type ThermalSettings,
  type HotspotSample,
  type ThermalSource,
  type ZonePeak,
} from '../../../shared/types';
import {
  FIELD_FLOOR,
  advanceDecomposition,
  attributionAt,
  buildFieldPlan,
  createDecomposition,
  dominantSource,
  injectHeat,
  maxOf,
  zoneLabel,
  type AttributionSample,
} from './field';
import type { ScheduledShow } from './schedule';

const STEP = 0.1;
const MAX_FRAMES = 600;
const TOP_HOTSPOTS = 10;
const FRAME_HOTTEST = 4;

interface CellPeak { temp: number; time: number; source: ThermalSource; attribution: AttributionSample }

/**
 * Replays the finished schedule through the same heat model and records the whole story:
 * frames for the chart, per-disc peaks with their dominant heat source, per-zone peaks,
 * and the final residue so the next show can carry it over.
 */
export function buildThermalReport(settings: ThermalSettings, schedule: ScheduledShow, baselineDuration: number): ThermalReport {
  const plan = buildFieldPlan(settings);
  const state = createDecomposition(schedule.initialTemps);
  const starts = [...schedule.events].sort((a, b) => a.start - b.start || a.cell - b.cell).map(event => ({ t: event.start, cell: event.cell }));
  const frameStep = Math.max(0.1, schedule.duration / MAX_FRAMES);
  const frames: TemperatureFrame[] = [];
  const peaks: CellPeak[] = Array.from({ length: CELL_COUNT }, () => ({
    temp: -Infinity, time: 0, source: 'initial' as ThermalSource,
    attribution: { own: 0, neighbor: 0, initial: 0 },
  }));
  const scratch = new Float64Array(CELL_COUNT);
  const cells = Array.from({ length: CELL_COUNT }, (_, cell) => cell);
  const finish = schedule.duration;
  let time = 0, peakTemperature = 0;

  /** Peaks are tracked at every instant heat is injected, so a spike between chart frames is not lost. */
  const trackPeaks = (at: number) => {
    let max = -Infinity;
    for (const cell of cells) {
      const temp = FIELD_FLOOR + state.total[cell];
      if (temp > max) max = temp;
      if (temp > peaks[cell].temp + 1e-9) {
        const attribution = attributionAt(state, cell);
        peaks[cell] = { temp, time: at, source: dominantSource(settings, attribution), attribution };
      }
    }
    if (max > peakTemperature) peakTemperature = max;
  };

  const sample = (at: number) => {
    trackPeaks(at);
    let max = -Infinity, sum = 0;
    const field = new Array<number>(CELL_COUNT);
    for (const cell of cells) {
      const temp = FIELD_FLOOR + state.total[cell];
      field[cell] = temp;
      sum += temp;
      if (temp > max) max = temp;
    }
    const hottest: HotspotSample[] = cells
      .slice()
      .sort((a, b) => state.total[b] - state.total[a])
      .slice(0, FRAME_HOTTEST)
      .map(cell => ({
        cell, temp: FIELD_FLOOR + state.total[cell],
        source: dominantSource(settings, attributionAt(state, cell)),
        ...zoneLabel(plan.zoneOf[cell]),
      }));
    frames.push({ t: at, max, avg: sum / CELL_COUNT, hottest, field });
  };

  sample(0);
  let nextFrame = frameStep;
  let index = 0;
  while (true) {
    let injected = false;
    while (index < starts.length && starts[index].t <= time + 1e-9) {
      injectHeat(plan, state, starts[index].cell, settings.heatPerFlip);
      index++;
      injected = true;
    }
    if (injected) trackPeaks(time);
    if (time >= finish - 1e-9) break;
    const nextStart = index < starts.length ? starts[index].t : Infinity;
    const target = Math.min(finish, nextFrame, nextStart);
    if (!(target > time + 1e-9)) {
      if (nextStart <= time + 1e-9) continue;
      break;
    }
    while (time < target - 1e-9) {
      const dt = Math.min(STEP, target - time);
      advanceDecomposition(plan, state, dt, scratch);
      time += dt;
    }
    if (time >= nextFrame - 1e-9) { sample(time); nextFrame += frameStep; }
  }
  if (frames[frames.length - 1].t < finish - 1e-9) sample(finish);

  const finalTemps = Array.from({ length: CELL_COUNT }, (_, cell) => FIELD_FLOOR + state.total[cell]);
  const hotspots = cells
    .filter(cell => Number.isFinite(peaks[cell].temp))
    .sort((a, b) => peaks[b].temp - peaks[a].temp)
    .slice(0, TOP_HOTSPOTS)
    .map(cell => ({
      cell, temp: peaks[cell].temp, time: peaks[cell].time, source: peaks[cell].source,
      own: peaks[cell].attribution.own, neighbor: peaks[cell].attribution.neighbor, initial: peaks[cell].attribution.initial,
      ...zoneLabel(plan.zoneOf[cell]),
    }));

  const zonePeaks: ZonePeak[] = [];
  for (const zoneId of [null as string | null, ...settings.zones.map(zone => zone.id)]) {
    const zone = zoneId ? settings.zones.find(item => item.id === zoneId) ?? null : null;
    let best = -Infinity, bestCell = 0, bestTime = 0;
    for (const cell of cells) {
      if ((plan.zoneOf[cell]?.id ?? null) !== zoneId) continue;
      if (peaks[cell].temp > best) { best = peaks[cell].temp; bestCell = cell; bestTime = peaks[cell].time; }
    }
    if (Number.isFinite(best)) zonePeaks.push({ ...zoneLabel(zone), max: best, time: bestTime, cell: bestCell });
  }
  zonePeaks.sort((a, b) => b.max - a.max);

  return {
    frames, hotspots, waits: schedule.waits, conflicts: schedule.conflicts, zonePeaks,
    initialTemps: Array.from(schedule.initialTemps),
    finalTemps,
    cellPeaks: peaks.map(peak => Number.isFinite(peak.temp) ? peak.temp : FIELD_FLOOR),
    cellPeakTimes: peaks.map(peak => peak.time),
    peakTemperature: Math.max(peakTemperature, maxOf(state.total) + FIELD_FLOOR),
    addedWait: schedule.waits.reduce((sum, wait) => sum + wait.duration, 0),
    baselineDuration,
    sceneAddedWait: schedule.sceneWaits,
  };
}

export function temperatureAt(report: ThermalReport, time: number): TemperatureFrame {
  const frames = report.frames;
  if (!frames.length) return { t: 0, max: 0, avg: 0, hottest: [], field: [] };
  if (time <= frames[0].t) return frames[0];
  if (time >= frames[frames.length - 1].t) return frames[frames.length - 1];
  let low = 0, high = frames.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (frames[mid].t <= time) low = mid; else high = mid;
  }
  return frames[low];
}
