import type { ThermalSettings, ThermalZone, ThermalConflict } from '../../../shared/types';
import { COLS, ROWS } from '../../../shared/types';

interface Props {
  settings: ThermalSettings;
  disabled: boolean;
  onChange: (settings: ThermalSettings) => void;
  residual: { temperatures: number[]; source: string; peak: number } | null;
  conflicts: ThermalConflict[];
  onApplyResidual: () => void;
  onClearResidual: () => void;
  onFocusConflict: (conflict: ThermalConflict) => void;
}

function numberOr(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function ZoneEditor({ zone, disabled, onChange, onRemove }: { zone: ThermalZone; disabled: boolean; onChange: (zone: ThermalZone) => void; onRemove: () => void }) {
  const field = (key: 'x' | 'y' | 'width' | 'height', min: number, max: number, step = 1) => (
    <input aria-label={`${zone.name}${key === 'x' ? '列起步' : key === 'y' ? '行起步' : key === 'width' ? '宽' : '高'}`} disabled={disabled} type="number" min={min} max={max} step={step}
      value={zone[key]} onChange={event => {
        const next = numberOr(event.target.value, zone[key]);
        if (next < min || next > max) return;
        onChange({ ...zone, [key]: Math.round(next) });
      }}/>
  );
  const cooling = <input aria-label={`${zone.name}局部冷却`} disabled={disabled} type="number" min={0.001} max={2} step={0.01}
    value={zone.cooling} onChange={event => {
      const next = numberOr(event.target.value, zone.cooling);
      if (next < 0.001 || next > 2) return;
      onChange({ ...zone, cooling: next });
    }}/>;
  return <div className="zone-row">
    <input aria-label="散热区名称" disabled={disabled} maxLength={40} value={zone.name} onChange={event => onChange({ ...zone, name: event.target.value })}/>
    <div className="zone-grid">
      <label>列起步{field('x', 0, COLS - 1)}</label>
      <label>行起步{field('y', 0, ROWS - 1)}</label>
      <label>宽{field('width', 1, COLS)}</label>
      <label>高{field('height', 1, ROWS)}</label>
    </div>
    <div className="zone-footer">
      <label>局部冷却 {cooling} <small>/秒</small></label>
      <button aria-label={`删除${zone.name}`} disabled={disabled} onClick={onRemove}>删除</button>
    </div>
  </div>;
}

export function ThermalPanel({ settings, disabled, onChange, residual, conflicts, onApplyResidual, onClearResidual, onFocusConflict }: Props) {
  const update = <K extends keyof ThermalSettings>(key: K, value: ThermalSettings[K]) => onChange({ ...settings, [key]: value });
  const updateZone = (index: number, zone: ThermalZone) => onChange({ ...settings, zones: settings.zones.map((item, i) => i === index ? zone : item) });
  const peak = settings.residualTemperature ? Math.max(...settings.residualTemperature) : settings.initialTemperature;
  return <section className="panel thermal-panel">
    <div className="panel-title"><h2>热约束</h2><span className="mono">HEAT MODEL</span></div>
    <fieldset disabled={disabled}>
      <label>单片发热 <output>{settings.heatPerFlip.toFixed(1)} <small>°C</small></output><input aria-label="单片发热" type="range" min="0.5" max="40" step="0.5" value={settings.heatPerFlip} onChange={event => update('heatPerFlip', +event.target.value)}/></label>
      <label>冷却系数 <output>{settings.cooling.toFixed(2)} <small>/秒</small></output><input aria-label="冷却系数" type="range" min="0.01" max="1" step="0.01" value={settings.cooling} onChange={event => update('cooling', +event.target.value)}/></label>
      <label>相邻传热 <output>{settings.neighborTransfer.toFixed(2)}</output><input aria-label="相邻传热" type="range" min="0" max="0.5" step="0.01" value={settings.neighborTransfer} onChange={event => update('neighborTransfer', +event.target.value)}/></label>
      <label>高温阈值 <output>{settings.hotLimit} <small>°C</small></output><input aria-label="高温阈值" type="range" min="30" max="110" step="1" value={settings.hotLimit} onChange={event => {
        const hotLimit = +event.target.value;
        onChange({ ...settings, hotLimit, initialTemperature: Math.min(settings.initialTemperature, hotLimit) });
      }}/></label>
      <label>演出初温 <output>{settings.initialTemperature.toFixed(1)} <small>°C</small></output><input aria-label="演出初温" type="range" min="24" max={Math.max(24, settings.hotLimit - 1)} step="0.5" value={Math.min(settings.initialTemperature, Math.max(24, settings.hotLimit - 1))} onChange={event => update('initialTemperature', Math.min(+event.target.value, Math.max(24, settings.hotLimit - 1)))}/></label>
    </fieldset>

    <div className="thermal-carry">
      <div className="carry-heading"><span>承接上一场余热</span><span className={`dot ${settings.carryHeat ? 'yellow' : 'muted'}`}/></div>
      <p className="hint">{settings.carryHeat
        ? `从「${settings.residualSource || '上一场'}」结束时的温度场出发，最高 ${peak.toFixed(1)}°C。`
        : '当前从设定初温出发，不继承上一场余热。'}</p>
      <div className="button-row">
        <button disabled={disabled || !residual} onClick={onApplyResidual}>承接上一场余热</button>
        <button disabled={disabled || !settings.carryHeat} onClick={onClearResidual}>清除余热</button>
      </div>
      {residual && <small className="hint">可用余热：「{residual.source}」峰值 {residual.peak.toFixed(1)}°C</small>}
    </div>

    <div className="thermal-zones">
      <div className="zone-heading"><span>共用散热区</span><button disabled={disabled || settings.zones.length >= 8} onClick={() => {
        onChange({ ...settings, zones: [...settings.zones, { id: `zone-${crypto.randomUUID().slice(0, 6)}`, name: `散热区 ${settings.zones.length + 1}`, x: 0, y: 0, width: 8, height: ROWS, cooling: Math.max(0.02, settings.cooling * 2) }] });
      }}>＋ 添加</button></div>
      <p className="hint">同一矩形内的线圈共用散热条件；后加入的区覆盖先前的区。</p>
      {settings.zones.map((zone, index) => <ZoneEditor key={zone.id} zone={zone} disabled={disabled} onChange={next => updateZone(index, next)} onRemove={() => onChange({ ...settings, zones: settings.zones.filter((_, i) => i !== index) })}/>)}
      {!settings.zones.length && <p className="hint">尚未设置散热区，全部圆片使用全局冷却系数。</p>}
    </div>

    {conflicts.length > 0 && <div className="thermal-warnings" role="status">
      <p className="hint">超温时仍生成可播放的安排并标出冲突；峰值与来源见「温度演变」。</p>
      <div className="zone-heading"><span>最先冲突</span><small className="mono">{conflicts.length} 处</small></div>
      {conflicts.slice(0, 4).map((conflict, index) => <button key={index} className="conflict-link" onClick={() => onFocusConflict(conflict)}>
        <span className="mono">{conflict.time.toFixed(2)}s</span>
        <span>{conflict.zoneName}{conflict.cell !== null ? ` · ${conflict.cell % COLS + 1}列${Math.floor(conflict.cell / COLS) + 1}行` : ''}</span>
        <small>{conflict.kind === 'window' ? '锁定窗口' : '温度上限'}</small>
      </button>)}
    </div>}
  </section>;
}
