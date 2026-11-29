import { CELL_COUNT, type DiscState, type PerformancePlan } from '../../../shared/types';
import { temperatureAt } from '../../thermal/model/report';

export function samplePlan(plan: PerformancePlan, time: number): DiscState[] {
  const discs: DiscState[] = Array.from({ length: CELL_COUNT }, () => ({ face: 0, angle: 0, moving: false }));
  for (const event of plan.events) {
    if (time < event.start) continue;
    const progress = Math.min(1, (time - event.start) / (event.end - event.start));
    const angle = progress * progress * (3 - 2 * progress);
    discs[event.cell] = { face: angle < 0.5 ? event.from : event.to, angle, moving: progress < 1 };
  }
  return discs;
}

/** Temperature overlay for a live frame, taken from the precomputed report. */
export function sampleTemperatures(plan: PerformancePlan, time: number): number[] {
  return temperatureAt(plan.thermal, time).field;
}

/** The hottest discs at a given moment, for the live readout. */
export function hottestAt(plan: PerformancePlan, time: number) {
  return temperatureAt(plan.thermal, time).hottest;
}

export function formatTime(seconds: number): string {
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toFixed(2).padStart(5, '0')}`;
}
