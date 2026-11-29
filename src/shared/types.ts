export const COLS = 32;
export const ROWS = 12;
export const CELL_COUNT = COLS * ROWS;
export const AMBIENT_TEMPERATURE = 24;

export type Order = 'rows' | 'columns' | 'radial' | 'scatter';
export type ThermalSource = 'own' | 'neighbor' | 'initial' | 'residual';

export interface SceneLock { start: number; end: number }
export interface Scene { id: string; name: string; cells: number[]; hold: number; lockedWindow?: SceneLock }

export interface FlipRules { order: Order; capacity: number; duration: number; stagger: number }

/** A shared heat-dissipation rectangle. Every disc inside uses the same cooling coefficient. */
export interface ThermalZone { id: string; name: string; x: number; y: number; width: number; height: number; cooling: number }
export interface ThermalSettings {
  heatPerFlip: number;
  cooling: number;
  neighborTransfer: number;
  hotLimit: number;
  initialTemperature: number;
  zones: ThermalZone[];
  carryHeat: boolean;
  residualTemperature: number[] | null;
  residualSource: string;
}

export interface SoundSettings { enabled: boolean; volume: number; tone: number; spread: number }

export interface ShowDocument {
  version: 1;
  title: string;
  scenes: Scene[];
  rules: FlipRules;
  thermal: ThermalSettings;
  sound: SoundSettings;
}

export interface FlipEvent { cell: number; from: number; to: number; start: number; end: number; sceneId: string }
export interface CueSpan { sceneId: string; start: number; settled: number; end: number; flips: number; locked?: boolean }
export interface DiscState { face: number; angle: number; moving: boolean }

export interface ThermalWait {
  time: number;
  duration: number;
  cell: number;
  sceneId: string;
  kind: 'cooling' | 'frequency';
  temp: number;
  blocked: number;
  zoneId: string | null;
  zoneName: string;
}
export interface ThermalConflict {
  time: number;
  kind: 'temperature' | 'window' | 'overlap';
  cell: number | null;
  sceneId: string;
  zoneId: string | null;
  zoneName: string;
  temp: number;
  limit: number;
  message: string;
}
export interface HotspotSample {
  cell: number;
  temp: number;
  source: ThermalSource;
  zoneId: string | null;
  zoneName: string;
}
export interface TemperatureFrame { t: number; max: number; avg: number; hottest: HotspotSample[]; field: number[] }
export interface Hotspot extends HotspotSample {
  time: number;
  own: number;
  neighbor: number;
  initial: number;
}
export interface ZonePeak {
  zoneId: string | null;
  zoneName: string;
  max: number;
  time: number;
  cell: number;
}
export interface ThermalReport {
  frames: TemperatureFrame[];
  hotspots: Hotspot[];
  waits: ThermalWait[];
  conflicts: ThermalConflict[];
  zonePeaks: ZonePeak[];
  initialTemps: number[];
  finalTemps: number[];
  cellPeaks: number[];
  cellPeakTimes: number[];
  peakTemperature: number;
  addedWait: number;
  baselineDuration: number;
  sceneAddedWait: Record<string, number>;
}

export interface PerformancePlan {
  events: FlipEvent[];
  cues: CueSpan[];
  duration: number;
  peak: number;
  thermal: ThermalReport;
}
