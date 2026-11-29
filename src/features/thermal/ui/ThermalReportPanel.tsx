import type { PerformancePlan, ShowDocument, ThermalReport, ThermalWait } from '../../../shared/types';
import { COLS } from '../../../shared/types';
import { sourceLabels } from '../model/field';
import { HeatChart } from './HeatChart';

interface Props {
  plan: PerformancePlan;
  report: ThermalReport;
  document: ShowDocument;
  time: number;
  onSeek: (time: number) => void;
  onFocus: (time: number, cell: number | null) => void;
  onCaptureResidual: () => void;
}

const SOURCE_CLASS: Record<string, string> = { own: 'own', neighbor: 'neighbor', initial: 'initial', residual: 'residual' };

function waitLabel(wait: ThermalWait): string {
  return wait.kind === 'frequency' ? '降低启动频率' : '单片降温';
}

function at(temp: number): string { return `${temp.toFixed(1)}°C`; }

export function ThermalReportPanel({ plan, report, document, time, onSeek, onFocus, onCaptureResidual }: Props) {
  const labels = sourceLabels(document.thermal);
  const limit = document.thermal.hotLimit;
  const over = report.conflicts.filter(item => item.kind !== 'overlap');
  const sceneWaits = Object.entries(report.sceneAddedWait).filter(([, value]) => value > 0.0005);
  const frame = report.frames.reduce((best, item) => Math.abs(item.t - time) < Math.abs(best.t - time) ? item : best, report.frames[0]);
  return <section className="panel thermal-report">
    <div className="panel-title"><h2>温度演变 <span className="mono">/ {report.frames.length} SAMPLES</span></h2><span className="mini-icon">◒</span></div>
    <div className="thermo-stats">
      <div><small>峰值</small><b className={report.peakTemperature > limit ? 'over' : ''}>{at(report.peakTemperature)}</b></div>
      <div><small>当前最高</small><b>{frame ? at(frame.max) : '—'}</b></div>
      <div><small>降温等待</small><b>{report.addedWait.toFixed(2)}<small>s</small></b></div>
      <div><small>高温阈值</small><b>{limit}<small>°C</small></b></div>
    </div>
    <HeatChart report={report} cues={plan.cues} hotLimit={limit} time={time} duration={plan.duration} onSeek={onSeek}/>
    <div className="report-actions">
      <span>结束温度场最高 {at(Math.max(...report.finalTemps))}</span>
      <button disabled={report.conflicts.some(item => item.kind === 'temperature')} title={report.conflicts.some(item => item.kind === 'temperature') ? '存在超温冲突时不能记录余热' : '把当前结束温度场存为下一场可承接的余热'} onClick={onCaptureResidual}>记录本次编排余热</button>
    </div>
    {report.addedWait > 0.0005 && <p className="hint">
      降温等待合计 {report.addedWait.toFixed(2)} 秒：单片等待 {report.waits.filter(wait => wait.kind === 'cooling').reduce((sum, wait) => sum + wait.duration, 0).toFixed(2)}s，
      降低启动频率 {report.waits.filter(wait => wait.kind === 'frequency').reduce((sum, wait) => sum + wait.duration, 0).toFixed(2)}s。
      基础编排 {report.baselineDuration.toFixed(2)}s → 实际 {plan.duration.toFixed(2)}s
      {Math.abs(plan.duration - report.baselineDuration - report.addedWait) > 0.02 ? '（差额还包含锁定窗口前留出的空档）' : ''}。
      {sceneWaits.length > 0 && <>等待最多的是{[...sceneWaits].sort((a, b) => b[1] - a[1]).map(([id, value]) => {
        const scene = document.scenes.find(item => item.id === id);
        return `${scene ? scene.name : id} ${value.toFixed(2)}s`;
      }).join('、')}。</>}
    </p>}
    {over.length > 0 && <div className="thermo-conflicts" role="alert">
      <div className="zone-heading"><span>无法满足</span><small className="mono">{over.length} 处</small></div>
      {over.slice(0, 4).map((conflict, index) => <button key={index} className="conflict-link" onClick={() => onFocus(conflict.time, conflict.cell)}>
        <span className="mono">{conflict.time.toFixed(2)}s</span>
        <span>{conflict.zoneName}{conflict.cell !== null ? ` · ${conflict.cell % COLS + 1}列${Math.floor(conflict.cell / COLS) + 1}行` : ''} · {conflict.temp.toFixed(1)}°C</span>
        <small>{conflict.kind === 'window' ? '锁定窗口' : '超温'}</small>
      </button>)}
    </div>}
    <div className="hotspot-table">
      <div className="zone-heading"><span>热点来源</span><small className="mono">逐片峰值 / 当前归属</small></div>
      <table>
        <caption className="sr-only">热点圆片的峰值温度、出现时间与热量来源</caption>
        <thead><tr><th scope="col">位置</th><th scope="col">峰值</th><th scope="col">时刻</th><th scope="col">来源</th><th scope="col">散热区</th></tr></thead>
        <tbody>{report.hotspots.map(hotspot => <tr key={hotspot.cell} onClick={() => onFocus(hotspot.time, hotspot.cell)} tabIndex={0} onKeyDown={event => { if (event.key === 'Enter') onFocus(hotspot.time, hotspot.cell); }}>
          <td className="mono">{hotspot.cell % COLS + 1}<span>列</span>{Math.floor(hotspot.cell / COLS) + 1}<span>行</span></td>
          <td className="mono">{hotspot.temp.toFixed(1)}</td>
          <td className="mono">{hotspot.time.toFixed(1)}s</td>
          <td><i className={`source-dot ${SOURCE_CLASS[hotspot.source]}`}/>{labels[hotspot.source]}<small> 自身 {hotspot.own.toFixed(1)} / 邻片 {hotspot.neighbor.toFixed(1)} / 起始 {hotspot.initial.toFixed(1)}</small></td>
          <td>{hotspot.zoneName}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="zone-peaks">
      <div className="zone-heading"><span>散热区峰值</span><small className="mono">{report.zonePeaks.length} 区</small></div>
      {report.zonePeaks.slice(0, 5).map(zone => <div key={zone.zoneId ?? 'default'} className="zone-peak-row">
        <span>{zone.zoneName}</span><span className="mono">{zone.max.toFixed(1)}°C</span><small className="mono">{zone.time.toFixed(1)}s</small>
      </div>)}
    </div>
    {report.waits.length > 0 && <div className="wait-list">
      <div className="zone-heading"><span>为降温增加的等待</span><small className="mono">{report.waits.length} 次</small></div>
      <ul>{report.waits.slice(0, 8).map((wait, index) => <li key={index}>
        <button onClick={() => onFocus(wait.time, wait.cell)}>
          <span className="mono">{wait.time.toFixed(2)}s</span>
          <span>{waitLabel(wait)} · +{wait.duration.toFixed(2)}s</span>
          <small>{wait.zoneName} · {wait.blocked} 枚 · {wait.temp.toFixed(1)}°C</small>
        </button>
      </li>)}</ul>
      {report.waits.length > 8 && <p className="hint">另有 {report.waits.length - 8} 次较短等待未列出。</p>}
    </div>}
  </section>;
}
