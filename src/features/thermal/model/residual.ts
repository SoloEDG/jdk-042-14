import { CELL_COUNT, type ThermalSettings, type ThermalReport } from '../../../shared/types';

/** The residue a finished show leaves behind, ready to seed the next one. */
export interface Residual {
  temperatures: number[];
  source: string;
  peak: number;
  savedAt: string;
}

export function residualFrom(report: ThermalReport, title: string): Residual {
  return {
    temperatures: report.finalTemps.slice(0, CELL_COUNT),
    source: title,
    peak: Math.max(...report.finalTemps),
    savedAt: new Date().toISOString(),
  };
}

export function applyResidual(settings: ThermalSettings, residual: Residual | null): ThermalSettings {
  if (!residual || residual.temperatures.length !== CELL_COUNT) {
    return { ...settings, carryHeat: false, residualTemperature: null, residualSource: '' };
  }
  return {
    ...settings,
    carryHeat: true,
    residualTemperature: residual.temperatures.slice(),
    residualSource: residual.source.slice(0, 80),
  };
}

export function clearResidual(settings: ThermalSettings): ThermalSettings {
  return { ...settings, carryHeat: false, residualTemperature: null, residualSource: '' };
}

const KEY = 'fold-xh001-residual-v1';

/** Keeps the last run's residue outside the show file so a different show can pick it up. */
export function saveResidual(residual: Residual | null): void {
  try {
    if (residual) localStorage.setItem(KEY, JSON.stringify(residual));
    else localStorage.removeItem(KEY);
  } catch { /* storage is optional; the show file still carries the temperatures */ }
}

export function loadResidual(): Residual | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Residual;
    if (!parsed || !Array.isArray(parsed.temperatures) || parsed.temperatures.length !== CELL_COUNT) return null;
    if (!parsed.temperatures.every(value => typeof value === 'number' && Number.isFinite(value))) return null;
    return parsed;
  } catch { return null; }
}
