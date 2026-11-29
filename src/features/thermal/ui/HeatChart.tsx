import { useMemo } from 'react';
import type { CueSpan, ThermalReport } from '../../../shared/types';

interface Props {
  report: ThermalReport;
  cues: CueSpan[];
  hotLimit: number;
  time: number;
  duration: number;
  onSeek: (time: number) => void;
}

const WIDTH = 660, HEIGHT = 150, PAD_L = 36, PAD_R = 12, PAD_T = 12, PAD_B = 22;

export function HeatChart({ report, cues, hotLimit, time, duration, onSeek }: Props) {
  const maxTemp = useMemo(() => Math.max(hotLimit + 4, report.peakTemperature + 2), [report, hotLimit]);
  const span = Math.max(0.01, duration);
  const x = (t: number) => PAD_L + Math.min(1, Math.max(0, t / span)) * (WIDTH - PAD_L - PAD_R);
  const y = (temp: number) => PAD_T + (1 - (temp - 24) / (maxTemp - 24)) * (HEIGHT - PAD_T - PAD_B);
  const path = (key: 'max' | 'avg') => report.frames.map((frame, index) => `${index === 0 ? 'M' : 'L'}${x(frame.t).toFixed(1)},${y(frame[key]).toFixed(1)}`).join(' ');
  const area = report.frames.length > 1 ? `${path('max')} L${x(duration).toFixed(1)},${y(24).toFixed(1)} L${x(0).toFixed(1)},${y(24).toFixed(1)} Z` : '';
  const ticks = Array.from(new Set([24, Math.round((24 + hotLimit) / 2), hotLimit, Math.round(maxTemp)]));
  return <div className="heat-chart">
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`整场温度演变，峰值 ${report.peakTemperature.toFixed(1)}°C，阈值 ${hotLimit}°C`}
      onClick={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        const ratio = (event.clientX - rect.left) / rect.width * WIDTH;
        onSeek(Math.max(0, Math.min(1, (ratio - PAD_L) / (WIDTH - PAD_L - PAD_R))) * duration);
      }}>
      <rect x={PAD_L} y={PAD_T} width={WIDTH - PAD_L - PAD_R} height={HEIGHT - PAD_T - PAD_B} className="chart-bg"/>
      {cues.map((cue, index) => <g key={cue.sceneId}>
        <rect x={x(cue.start)} y={PAD_T} width={Math.max(1, x(cue.end) - x(cue.start))} height={HEIGHT - PAD_T - PAD_B} className={index % 2 ? 'scene-band odd' : 'scene-band'}/>
        <text x={x(cue.start) + 3} y={HEIGHT - 8} className="scene-text">{String(index + 1).padStart(2, '0')}</text>
      </g>)}
      {ticks.map(temp => <g key={temp}>
        <line x1={PAD_L} x2={WIDTH - PAD_R} y1={y(temp)} y2={y(temp)} className={temp === hotLimit ? 'limit-line' : 'grid-line'}/>
        <text x={PAD_L - 5} y={y(temp) + 3} className="axis-text" textAnchor="end">{temp}°</text>
      </g>)}
      {area && <path d={area} className="temp-area"/>}
      {report.frames.length > 1 && <path d={path('max')} className="temp-max"/>}
      {report.frames.length > 1 && <path d={path('avg')} className="temp-avg"/>}
      {report.waits.slice(0, 120).map((wait, index) => <rect key={index}
        x={x(wait.time)} y={y(hotLimit)} width={Math.max(2, x(wait.time + wait.duration) - x(wait.time))} height={Math.max(2, HEIGHT - PAD_B - y(hotLimit))}
        className={wait.kind === 'frequency' ? 'wait-freq' : 'wait-cool'}>
        <title>{`${wait.time.toFixed(2)}s · ${wait.kind === 'frequency' ? '降低启动频率' : '单片降温等待'} ${wait.duration.toFixed(2)}s · ${wait.zoneName} · ${wait.temp.toFixed(1)}°C`}</title>
      </rect>)}
      <line x1={x(time)} x2={x(time)} y1={PAD_T} y2={HEIGHT - PAD_B} className="playhead"/>
      <text x={WIDTH - PAD_R} y={HEIGHT - 8} className="axis-text" textAnchor="end">{duration.toFixed(1)}s</text>
    </svg>
    <div className="chart-legend">
      <span><i className="legend-max"/>全场最高</span>
      <span><i className="legend-avg"/>平均</span>
      <span><i className="legend-limit"/>高温阈值</span>
      <span><i className="legend-cool"/>单片降温等待</span>
      <span><i className="legend-freq"/>降低启动频率</span>
    </div>
  </div>;
}
