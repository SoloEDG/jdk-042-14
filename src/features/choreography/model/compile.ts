import type { PerformancePlan, ShowDocument } from '../../../shared/types';
import { compileShowWithThermal } from '../../thermal';

/** The executable plan: pattern order and dwell feed the thermal scheduler. */
export function compileShow(document: ShowDocument): PerformancePlan {
  return compileShowWithThermal(document);
}
