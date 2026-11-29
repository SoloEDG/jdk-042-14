import { useEffect, useMemo, useRef, useState } from 'react';
import { Board, PatternPanel, createScene, paintCell } from '../features/patterns';
import { RulesPanel } from '../features/rules';
import { Timeline, compileShow, formatTime, hottestAt, samplePlan, sampleTemperatures, useTransport } from '../features/choreography';
import { MechanicalAudio, SoundPanel } from '../features/sound';
import { RecordingPanel, downloadBlob, safeName, useRecorder } from '../features/recording';
import { HeatField, ThermalPanel, ThermalReportPanel, sourceLabels } from '../features/thermal';
import { applyResidual, clearResidual, loadResidual, residualFrom, saveResidual, type Residual } from '../features/thermal/model/residual';
import { validateDocument } from '../shared/validate';
import { COLS, type Scene, type ThermalConflict, type ThermalSettings, type ThermalSource } from '../shared/types';
import { useDocument } from './useDocument';

function focusLabel(cell: number): string {
  return `${cell % COLS + 1} 列 / ${Math.floor(cell / COLS) + 1} 行`;
}

export function App() {
  const { document: show, setDocument: setShow, notice, setNotice } = useDocument();
  const [selected, setSelected] = useState(show.scenes[0].id);
  const [focus, setFocus] = useState<{ time: number; cell: number | null } | null>(null);
  // Moving the pattern or the plan invalidates a previously highlighted conflict.
  useEffect(() => { setFocus(null); }, [show.scenes, show.rules, show.thermal]);
  const [heatView, setHeatView] = useState(true);
  const scene = show.scenes.find(item => item.id === selected) ?? show.scenes[0];
  // Title and sound edits don't affect timing, so they shouldn't rebuild the heat plan.
  const plan = useMemo(() => compileShow(show), [show.scenes, show.rules, show.thermal]);
  const transport = useTransport(plan.duration), recorder = useRecorder();
  const audio = useRef<MechanicalAudio | null>(null), input = useRef<HTMLInputElement>(null);
  const locked = transport.playing || recorder.recording;
  const previewing = transport.playing || transport.time > 0;
  const discs = useMemo(() => previewing ? samplePlan(plan, transport.time) : scene.cells.map(face => ({ face, angle: 0, moving: false })), [plan, transport.time, scene, previewing]);
  const temps = useMemo(() => previewing ? sampleTemperatures(plan, transport.time) : plan.thermal.initialTemps, [plan, transport.time, previewing]);
  const hottest = useMemo(() => previewing ? hottestAt(plan, transport.time) : [], [plan, transport.time, previewing]);
  const [residual, setResidual] = useState<Residual | null>(() => loadResidual());
  // Only a performance that actually ran leaves usable residue; the draft's ending
  // temperature is offered separately via "记录本次编排余热".
  useEffect(() => { saveResidual(residual); }, [residual]);
  const wasPlaying = useRef(false);
  useEffect(() => {
    if (wasPlaying.current && !transport.playing && plan.duration > 0 && transport.time >= plan.duration - 0.05) {
      setResidual(residualFrom(plan.thermal, show.title));
    }
    wasPlaying.current = transport.playing;
  }, [transport.playing, transport.time, plan, show.title]);
  useEffect(() => { if (recorder.justFinished) setResidual(residualFrom(plan.thermal, show.title)); }, [recorder.justFinished, plan.thermal, show.title]);
  const low = Math.min(...plan.thermal.initialTemps);
  const conflicts = plan.thermal.conflicts;
  const firstConflict = conflicts[0] ?? null;
  useEffect(() => { audio.current = new MechanicalAudio(); return () => audio.current?.dispose(); }, []);
  useEffect(() => { if (!transport.playing) audio.current?.stop(); }, [transport.playing]);

  function editScene(next: Scene) {
    transport.stop(); setShow(current => ({ ...current, scenes: current.scenes.map(item => item.id === next.id ? next : item) }));
  }
  function changeThermal(thermal: ThermalSettings) { transport.stop(); setShow(current => ({ ...current, thermal })); }
  function focusConflict(conflict: ThermalConflict) {
    transport.seek(Math.max(0, Math.min(plan.duration, conflict.time)));
    setFocus({ time: conflict.time, cell: conflict.cell });
  }
  async function play() {
    try {
      const ready = await audio.current?.play(plan, show.sound, transport.time >= plan.duration ? 0 : transport.time);
      if (ready) transport.play();
    } catch { setNotice('浏览器未能开启声音。请再次点击播放。'); }
  }
  function changeScenes(scenes: Scene[]) { transport.stop(); setShow(current => ({ ...current, scenes })); }
  async function importFile(file: File) {
    try {
      if (file.size > 2000000) throw new Error('演出文件超过 2 MB，请检查文件。');
      const text = await file.text();
      let parsed: unknown;
      try { parsed = JSON.parse(text); } catch { throw new Error('文件不是有效的演出 JSON，当前演出未改动。'); }
      // Validation is all-or-nothing: a bad heat model leaves the open show untouched.
      const next = validateDocument(parsed);
      transport.stop(); setShow(next); setSelected(next.scenes[0].id); setNotice('演出文件已载入，热模型与余热设置一并恢复。');
    } catch (error) { setNotice(`${error instanceof Error ? error.message : '文件无法读取。'}（当前演出已保留）`); }
  }
  const liveScene = show.scenes.find(s => plan.cues.some(c => c.sceneId === s.id && transport.time >= c.start && transport.time < c.end));
  return <div className="studio"><header className="topbar"><div className="brand"><b>FOLD<span>●</span></b><div>机械翻点屏<br/><small>CHOREOGRAPHY STUDIO</small></div></div>
    <div className="project-name"><input aria-label="演出名称" maxLength={80} disabled={locked} value={show.title} onChange={e => setShow({ ...show, title: e.target.value })}/><span className="save-state"><i/>本地自动保存</span></div>
    <div className="project-actions"><button disabled={locked} onClick={() => input.current?.click()}>打开演出</button><button onClick={() => downloadBlob(new Blob([JSON.stringify(show, null, 2)], { type: 'application/json' }), `${safeName(show.title)}.json`)}>↓ 保存文件</button><input ref={input} hidden type="file" accept=".json,application/json" onChange={e => { const file = e.target.files?.[0]; if (file) void importFile(file); e.target.value = ''; }}/></div>
  </header>
  {notice && <div className="notice" role="status">{notice}<button aria-label="关闭提示" onClick={() => setNotice('')}>×</button></div>}
  <main><div className="work-heading"><div><span className="eyebrow">THE MECHANICAL STAGE</span><h1>让图案，响起来。</h1></div><div className="device-tag mono"><span className="dot yellow"/>32 × 12 / FLIP-DOT</div></div>
    <div className="workspace"><PatternPanel scene={scene} disabled={locked} onChange={editScene}/>
      <section className="stage"><div className="stage-toolbar"><span className="stage-label"><i className={transport.playing ? 'dot yellow' : 'dot muted'}/>{transport.playing ? '演出中' : previewing ? '预览已暂停' : '图案编辑'}<span className="separator">/</span>{previewing ? liveScene?.name ?? '演出结束' : scene.name}</span><span className="mono">{discs.filter(d => d.moving).length} / {show.rules.capacity} 在途</span></div>
      {heatView
        ? <HeatField discs={discs} temps={temps} hotLimit={show.thermal.hotLimit} low={low} focusCell={focus?.cell ?? null} label={`机械翻点屏热场，当前最高 ${temps.length ? Math.max(...temps).toFixed(1) : show.thermal.initialTemperature}°C`} onPaint={(cell, value) => { if (!locked && !previewing) editScene(paintCell(scene, cell, value)); }} editable={!locked && !previewing}/>
        : <Board discs={discs} editing={!locked && !previewing} onPaint={(cell, value) => editScene(paintCell(scene, cell, value))}/>}
      {firstConflict && <button className="stage-conflict" onClick={() => focusConflict(firstConflict)}>
        <b>热约束无法满足</b>
        <span className="mono">{firstConflict.time.toFixed(2)}s</span>
        <span>{firstConflict.zoneName}{firstConflict.cell !== null ? ` · ${focusLabel(firstConflict.cell)} · ${firstConflict.temp.toFixed(1)}°C` : ''}</span>
        <small>查看最先冲突 →</small>
      </button>}
      <div className="stage-footer"><span><button className={`heat-toggle ${heatView ? 'on' : ''}`} onClick={() => setHeatView(value => !value)}>{heatView ? '● 显示热场' : '○ 隐藏热场'}</button>{previewing && hottest.length > 0 && <span className="hot-readout">最热 {focusLabel(hottest[0].cell)} {hottest[0].temp.toFixed(1)}°C · {sourceLabels(show.thermal)[hottest[0].source as ThermalSource]}</span>}</span><span>{previewing ? '停止后返回图案编辑' : '点击圆片绘制 · 拖动连续涂画'}</span></div>
      <div className="transport"><div className="transport-buttons"><button className="stop-button" aria-label="停止并返回编辑" disabled={recorder.recording} onClick={transport.stop}>■</button><button className="play-button" disabled={recorder.recording} onClick={transport.playing ? transport.pause : play}>{transport.playing ? 'Ⅱ 暂停演出' : '▶ 播放演出'}</button></div><div className="time-display mono">{formatTime(transport.time)}<small> / {formatTime(plan.duration)}</small></div><div className="plan-stat"><b>{plan.events.length}</b> 次翻转<span>峰值并发 {plan.peak}</span><span className={plan.thermal.peakTemperature > show.thermal.hotLimit ? 'over' : ''}>峰值 {plan.thermal.peakTemperature.toFixed(1)}°C</span></div></div>
      </section><RulesPanel rules={show.rules} disabled={locked} onChange={rules => { transport.stop(); setShow({ ...show, rules }); }}/>
      <div className="bottom-main"><Timeline scenes={show.scenes} selected={scene.id} plan={plan} time={transport.time} disabled={locked} onSelect={id => { transport.stop(); setSelected(id); }} onSeek={time => { if (!recorder.recording) transport.seek(time); }} onHold={(id, value) => changeScenes(show.scenes.map(s => s.id === id ? { ...s, hold: value } : s))} onAdd={() => { const next = createScene(); changeScenes([...show.scenes, next]); setSelected(next.id); }} onRemove={id => { const next = show.scenes.filter(s => s.id !== id); changeScenes(next); if (id === scene.id) setSelected(next[0].id); }} onMove={(id, delta) => { const next = [...show.scenes], i = next.findIndex(s => s.id === id); [next[i], next[i + delta]] = [next[i + delta], next[i]]; changeScenes(next); }} onWindow={(id, window) => changeScenes(show.scenes.map(s => s.id === id ? { ...s, lockedWindow: window ?? undefined } : s))}/>
        <RecordingPanel duration={plan.duration} events={plan.events.length} recording={recorder.recording} progress={recorder.progress} message={recorder.message} peak={plan.thermal.peakTemperature} hotLimit={show.thermal.hotLimit} addedWait={plan.thermal.addedWait} onCancel={recorder.cancel} onRecord={() => { transport.stop(); void recorder.start(structuredClone(show), plan, heatView ? { showHeat: true, hotLimit: show.thermal.hotLimit } : undefined); }}/></div>
        <ThermalReportPanel plan={plan} report={plan.thermal} document={show} time={transport.time} onSeek={time => { if (!recorder.recording) transport.seek(time); }} onFocus={(time, cell) => { transport.seek(Math.max(0, Math.min(plan.duration, time))); setFocus({ time, cell }); }} onCaptureResidual={() => setResidual(residualFrom(plan.thermal, show.title))}/>
        <ThermalPanel settings={show.thermal} disabled={locked} onChange={changeThermal} residual={residual} conflicts={conflicts} onApplyResidual={() => changeThermal(applyResidual(show.thermal, residual))} onClearResidual={() => changeThermal(clearResidual(show.thermal))} onFocusConflict={focusConflict}/>
        {focus && <div className="focus-note" role="status"><span className="mono">{focus.time.toFixed(2)}s</span>{focus.cell !== null ? `聚焦 ${focusLabel(focus.cell)}` : '锁定窗口冲突'}<button aria-label="清除聚焦" onClick={() => setFocus(null)}>×</button></div>}
        <SoundPanel settings={show.sound} disabled={locked} onChange={sound => { transport.stop(); setShow({ ...show, sound }); }} onTest={play}/>
      </div>
    </main><footer className="app-footer"><span>FOLD · 把每一次翻转编进节奏</span><span className="mono">LOCAL WORKSPACE / xh-001</span></footer></div>;
}
