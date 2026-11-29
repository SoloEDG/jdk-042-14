import type { PerformancePlan, ShowDocument } from '../../../shared/types';
import { scheduleShow } from './schedule';
import { buildThermalReport } from './report';

/**
 * Builds the executable plan. The thermal pass always runs so the temperature story is
 * available even when the show is comfortable; a second pass with the heat constraint
 * disabled supplies the baseline duration for the "waiting added by cooling" figure.
 */
export function compileShowWithThermal(document: ShowDocument): PerformancePlan {
  const baseline = scheduleShow(document, false);
  const scheduled = scheduleShow(document, true);
  const thermal = buildThermalReport(document.thermal, scheduled, baseline.duration);
  return {
    events: scheduled.events,
    cues: scheduled.cues,
    duration: scheduled.duration,
    peak: scheduled.peak,
    thermal,
  };
}
