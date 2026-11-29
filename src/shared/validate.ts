import { CELL_COUNT, COLS, ROWS, type ShowDocument, type ThermalSettings, type ThermalZone } from './types';
import { createThermalSettings } from './defaults';

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function validZone(value: unknown, ids: Set<string>): value is ThermalZone {
  if (!value || typeof value !== 'object') return false;
  const zone = value as ThermalZone;
  if (typeof zone.id !== 'string' || !zone.id || ids.has(zone.id)) return false;
  if (typeof zone.name !== 'string' || zone.name.length > 40) return false;
  if (!Number.isInteger(zone.x) || !Number.isInteger(zone.y) || !Number.isInteger(zone.width) || !Number.isInteger(zone.height)) return false;
  if (zone.width < 1 || zone.height < 1 || zone.x < 0 || zone.y < 0) return false;
  if (zone.x + zone.width > COLS || zone.y + zone.height > ROWS) return false;
  if (!inRange(zone.cooling, 0.001, 2)) return false;
  return true;
}

export function validateThermal(value: unknown): ThermalSettings {
  if (!value || typeof value !== 'object') throw new Error('缺少热约束设置，无法编排降温。');
  const thermal = value as ThermalSettings;
  if (!inRange(thermal.heatPerFlip, 0.1, 80)) throw new Error('单片发热需要介于 0.1–80 °C。');
  if (!inRange(thermal.cooling, 0.001, 2)) throw new Error('冷却系数需要介于 0.001–2 / 秒。');
  if (!inRange(thermal.neighborTransfer, 0, 1)) throw new Error('相邻传热需要介于 0–1。');
  if (!inRange(thermal.hotLimit, 26, 120)) throw new Error('高温阈值需要介于 26–120 °C。');
  if (!inRange(thermal.initialTemperature, 24, 200)) throw new Error('演出初温需要介于 24–200 °C。');
  if (thermal.initialTemperature > thermal.hotLimit) throw new Error('演出初温不能高于高温阈值，否则整场从超温状态开始。');
  if (!Array.isArray(thermal.zones) || thermal.zones.length > 8) throw new Error('共用散热区最多 8 个。');
  const ids = new Set<string>();
  for (const zone of thermal.zones) {
    if (!validZone(zone, ids)) throw new Error('散热区编号重复，或范围、冷却系数无效。');
    ids.add(zone.id);
  }
  if (typeof thermal.carryHeat !== 'boolean') throw new Error('余热承接开关无效。');
  if (thermal.residualTemperature === null || thermal.residualTemperature === undefined) {
    if (thermal.carryHeat) throw new Error('已开启余热承接，但缺少上一场的余热温度数据。');
    return { ...thermal, zones: thermal.zones.map(zone => ({ ...zone })), residualTemperature: null, residualSource: typeof thermal.residualSource === 'string' ? thermal.residualSource.slice(0, 80) : '' };
  }
  if (!Array.isArray(thermal.residualTemperature) || thermal.residualTemperature.length !== CELL_COUNT) {
    throw new Error('余热温度需要完整的 32 × 12 个数值。');
  }
  if (!thermal.residualTemperature.every(temp => inRange(temp, 24, 200))) throw new Error('余热温度超出 24–200 °C 范围。');
  return {
    ...thermal,
    zones: thermal.zones.map(zone => ({ ...zone })),
    residualTemperature: thermal.residualTemperature.slice(),
    residualSource: typeof thermal.residualSource === 'string' ? thermal.residualSource.slice(0, 80) : '',
  };
}

/** Validates a saved show. A bad thermal block throws with a message that names the problem
 *  so the caller can keep the currently open show untouched. */
export function validateDocument(value: unknown): ShowDocument {
  if (!value || typeof value !== 'object') throw new Error('请选择有效的演出文件。');
  const data = value as ShowDocument;
  if (data.version !== 1) throw new Error('这份演出文件的版本暂不支持。');
  if (typeof data.title !== 'string' || data.title.length > 80) throw new Error('演出名称无效。');
  if (!Array.isArray(data.scenes) || !data.scenes.length || data.scenes.length > 12) throw new Error('演出需要 1–12 个场景。');
  const ids = new Set<string>();
  for (const scene of data.scenes) {
    if (!scene || typeof scene.id !== 'string' || !scene.id || ids.has(scene.id)) throw new Error('场景标识重复或缺失。');
    ids.add(scene.id);
    if (typeof scene.name !== 'string' || scene.name.length > 80 || !inRange(scene.hold, 0.2, 5)) throw new Error('场景名称或驻留时间无效。');
    if (!Array.isArray(scene.cells) || scene.cells.length !== CELL_COUNT || !scene.cells.every(v => v === 0 || v === 1)) throw new Error('点阵数据需要完整的 32 × 12 个二值圆片。');
    if (scene.lockedWindow !== undefined && scene.lockedWindow !== null) {
      const win = scene.lockedWindow;
      if (!inRange(win.start, 0, 3600) || !inRange(win.end, 0, 3600) || win.end <= win.start) throw new Error('场景锁定窗口需要有效的起止时间。');
    }
  }
  const r = data.rules, s = data.sound;
  if (!r || !['rows','columns','radial','scatter'].includes(r.order) || !inRange(r.capacity,1,48) || !Number.isInteger(r.capacity) || !inRange(r.duration,80,400) || !inRange(r.stagger,0,40)) throw new Error('翻转规则超出支持范围。');
  if (!s || typeof s.enabled !== 'boolean' || !inRange(s.volume,0,1) || !inRange(s.tone,0,1) || !inRange(s.spread,0,1)) throw new Error('声场参数无效。');
  // Files saved before the heat model existed open with the default model instead of failing;
  // a present-but-invalid heat model is rejected so the open show stays untouched.
  const thermal = data.thermal === undefined ? createThermalSettings() : validateThermal(data.thermal);
  return structuredClone({ ...data, thermal });
}
