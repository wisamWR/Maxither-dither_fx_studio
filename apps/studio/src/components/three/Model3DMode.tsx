import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PRIMITIVE_SHAPES, createPrimitive, normalizeMesh, meshStats,
  parseModelFile, renderMeshAscii, DEFAULT_3D_CHARSET,
} from '@ditherforge/core';
import type { Mesh, PrimitiveShape, Ascii3DFrame } from '@ditherforge/core';
import { CanvasRecorder, downloadRecording } from '../../lib/recorder.ts';

interface Props {
  fgColor: string;
  bgColor: string;
  onFgChange: (c: string) => void;
  onBgChange: (c: string) => void;
}

const CHARSETS: { label: string; value: string }[] = [
  { label: 'Donut', value: DEFAULT_3D_CHARSET },
  { label: 'Classic', value: ' .:-=+*#%@' },
  { label: 'Blocks', value: ' ░▒▓█' },
  { label: 'Dense', value: " .'`^\",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@" },
  { label: 'Binary', value: ' 01' },
];

const FONT_SIZE = 12;
const CHAR_W = FONT_SIZE * 0.6;
const LINE_H = FONT_SIZE * 1.2;
/** Height / width of one character cell, so the model is not squashed. */
const CELL_ASPECT = LINE_H / CHAR_W;
const LARGE_MODEL_TRIANGLES = 150_000;

type ModelSource = { kind: 'shape'; shape: PrimitiveShape } | { kind: 'file'; name: string };

function Slider({ label, value, min, max, step, onChange, format }: {
  label: string; value: number; min: number; max: number; step?: number;
  onChange: (v: number) => void; format?: (v: number) => string;
}) {
  return (
    <label className="block">
      <span className="text-xs text-neutral-400 flex justify-between">
        {label} <span className="text-neutral-500">{format ? format(value) : value}</span>
      </span>
      <input type="range" min={min} max={max} step={step ?? 1} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-green-400" />
    </label>
  );
}

function drawFrame(canvas: HTMLCanvasElement, frame: Ascii3DFrame, fg: string, bg: string) {
  const w = Math.ceil(frame.cols * CHAR_W);
  const h = Math.ceil(frame.rows * LINE_H);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.font = `${FONT_SIZE}px monospace`;
  ctx.fillStyle = fg;
  ctx.textBaseline = 'top';
  const lines = frame.text.split('\n');
  for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], 0, i * LINE_H);
}

export default function Model3DMode({ fgColor, bgColor, onFgChange, onBgChange }: Props) {
  const [source, setSource] = useState<ModelSource>({ kind: 'shape', shape: 'torus' });
  const [fileMesh, setFileMesh] = useState<Mesh | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [cols, setCols] = useState(100);
  const [charset, setCharset] = useState(DEFAULT_3D_CHARSET);
  const [autoRotate, setAutoRotate] = useState(true);
  const [speedX, setSpeedX] = useState(0.6);
  const [speedY, setSpeedY] = useState(1.0);
  const [zoom, setZoom] = useState(1);
  const [distance, setDistance] = useState(3.5);
  const [lightAngle, setLightAngle] = useState(-40);
  const [lightHeight, setLightHeight] = useState(40);
  const [ambient, setAmbient] = useState(0.12);
  const [invert, setInvert] = useState(false);

  const [fps, setFps] = useState(0);
  const [recording, setRecording] = useState(false);
  const [copied, setCopied] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<CanvasRecorder | null>(null);
  const rotation = useRef({ x: -0.4, y: 0, z: 0 });
  const drag = useRef<{ x: number; y: number } | null>(null);
  const lastFrame = useRef<Ascii3DFrame | null>(null);
  const dirty = useRef(true);

  const mesh = useMemo<Mesh | null>(() => {
    if (source.kind === 'file') return fileMesh;
    return normalizeMesh(createPrimitive(source.shape));
  }, [source, fileMesh]);

  const stats = mesh ? meshStats(mesh) : null;

  const light = useMemo<[number, number, number]>(() => {
    const az = (lightAngle * Math.PI) / 180;
    const el = (lightHeight * Math.PI) / 180;
    // Azimuth 0 = straight at the model from the viewer; negative = from the left.
    return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
  }, [lightAngle, lightHeight]);

  // Everything the render loop reads, kept in a ref so the loop is not
  // restarted on every slider move.
  const settings = useRef({ mesh, cols, charset, autoRotate, speedX, speedY, zoom, distance, light, ambient, invert, fgColor, bgColor });
  useEffect(() => {
    settings.current = { mesh, cols, charset, autoRotate, speedX, speedY, zoom, distance, light, ambient, invert, fgColor, bgColor };
    dirty.current = true;
  }, [mesh, cols, charset, autoRotate, speedX, speedY, zoom, distance, light, ambient, invert, fgColor, bgColor]);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let fpsFrames = 0;
    let fpsStart = last;

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const s = settings.current;
      const canvas = canvasRef.current;

      if (s.autoRotate && !drag.current) {
        rotation.current.x += s.speedX * dt;
        rotation.current.y += s.speedY * dt;
        dirty.current = true;
      }

      if (canvas && s.mesh && dirty.current) {
        dirty.current = false;
        const frame = renderMeshAscii(s.mesh, {
          cols: s.cols,
          rows: Math.round(s.cols / CELL_ASPECT),
          cellAspect: CELL_ASPECT,
          charset: s.charset,
          rotation: rotation.current,
          zoom: s.zoom,
          distance: s.distance,
          light: s.light,
          ambient: s.ambient,
          invert: s.invert,
        });
        lastFrame.current = frame;
        drawFrame(canvas, frame, s.fgColor, s.bgColor);
        fpsFrames++;
      }

      if (now - fpsStart >= 500) {
        setFps(Math.round((fpsFrames * 1000) / (now - fpsStart)));
        fpsFrames = 0;
        fpsStart = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Stop any recording when leaving 3D mode.
  useEffect(() => () => { recorderRef.current?.stop(); }, []);

  const loadFile = useCallback(async (file: File) => {
    setLoadError(null);
    try {
      const parsed = parseModelFile(file.name, await file.arrayBuffer());
      setFileMesh(normalizeMesh(parsed));
      setSource({ kind: 'file', name: file.name });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not read the model file');
    }
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drag.current) return;
    const dx = e.clientX - drag.current.x;
    const dy = e.clientY - drag.current.y;
    drag.current = { x: e.clientX, y: e.clientY };
    rotation.current.y -= dx * 0.01;
    rotation.current.x -= dy * 0.01;
    dirty.current = true;
  };
  const onPointerUp = () => { drag.current = null; };
  // Native listener: React's wheel handler is passive and cannot stop the page scrolling.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setZoom((z) => Math.min(3, Math.max(0.3, +(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)).toFixed(2))));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const copyFrame = async () => {
    if (!lastFrame.current) return;
    await navigator.clipboard.writeText(lastFrame.current.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const downloadText = () => {
    if (!lastFrame.current) return;
    const blob = new Blob([lastFrame.current.text], { type: 'text/plain' });
    downloadRecording(blob, 'maxither-3d.txt');
  };

  const downloadPng = () => {
    canvasRef.current?.toBlob((blob) => { if (blob) downloadRecording(blob, 'maxither-3d.png'); });
  };

  const toggleRecording = async () => {
    if (recording) {
      const blob = await recorderRef.current!.stop();
      recorderRef.current = null;
      setRecording(false);
      downloadRecording(blob, 'maxither-3d.webm');
      return;
    }
    if (!canvasRef.current) return;
    const rec = new CanvasRecorder(canvasRef.current, 30);
    rec.start();
    recorderRef.current = rec;
    setRecording(true);
  };

  const btn = (active: boolean) =>
    `px-2 py-1 text-xs rounded transition-colors ${active ? 'bg-green-500/20 text-green-400' : 'bg-neutral-800 text-neutral-400 hover:bg-neutral-700'}`;

  return (
    <div className="flex flex-col lg:grid lg:grid-cols-[300px_1fr] gap-4">
      <aside className="space-y-5 overflow-y-auto max-h-[calc(100vh-80px)] pr-1">
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-neutral-300 uppercase tracking-wider">Model</h3>
          <div className="grid grid-cols-3 gap-1">
            {PRIMITIVE_SHAPES.map((s) => (
              <button key={s.id} className={btn(source.kind === 'shape' && source.shape === s.id)}
                onClick={() => setSource({ kind: 'shape', shape: s.id })}>
                {s.label}
              </button>
            ))}
          </div>
          <button className={`${btn(source.kind === 'file')} w-full`} onClick={() => fileInputRef.current?.click()}>
            {source.kind === 'file' ? `File: ${source.name}` : 'Upload .obj / .stl'}
          </button>
          <input ref={fileInputRef} type="file" accept=".obj,.stl" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) loadFile(f); e.target.value = ''; }} />
          {loadError && <p className="text-xs text-red-400">{loadError}</p>}
          {stats && (
            <p className="text-xs text-neutral-500">
              {stats.triangles.toLocaleString()} triangles{autoRotate ? ` · ${fps} fps` : ''}
            </p>
          )}
          {stats && stats.triangles > LARGE_MODEL_TRIANGLES && (
            <p className="text-xs text-amber-400">Large model: animation may be slow. Lower the columns if it stutters.</p>
          )}
        </section>

        <section className="space-y-3 border-t border-neutral-800/50 pt-4">
          <h3 className="text-sm font-semibold text-neutral-300 uppercase tracking-wider">Motion</h3>
          <label className="flex items-center gap-2 text-xs text-neutral-400">
            <input type="checkbox" checked={autoRotate} onChange={(e) => setAutoRotate(e.target.checked)}
              className="accent-green-400" />
            Auto-rotate
          </label>
          <Slider label="Spin (Y)" value={speedY} min={-3} max={3} step={0.1} onChange={setSpeedY} format={(v) => v.toFixed(1)} />
          <Slider label="Tumble (X)" value={speedX} min={-3} max={3} step={0.1} onChange={setSpeedX} format={(v) => v.toFixed(1)} />
          <div className="flex gap-1">
            <button className={btn(false)} onClick={() => { rotation.current = { x: -0.4, y: 0, z: 0 }; dirty.current = true; }}>
              Reset view
            </button>
          </div>
          <p className="text-xs text-neutral-500">Drag the preview to rotate, scroll to zoom.</p>
        </section>

        <section className="space-y-3 border-t border-neutral-800/50 pt-4">
          <h3 className="text-sm font-semibold text-neutral-300 uppercase tracking-wider">Render</h3>
          <Slider label="Columns" value={cols} min={30} max={200} onChange={setCols} />
          <Slider label="Zoom" value={zoom} min={0.3} max={3} step={0.05} onChange={setZoom} format={(v) => v.toFixed(2)} />
          <Slider label="Perspective" value={distance} min={1.5} max={10} step={0.1} onChange={setDistance}
            format={(v) => (v < 3 ? 'strong' : v > 6 ? 'flat' : 'normal')} />
          <label className="block">
            <span className="text-xs text-neutral-400">Charset (dark -&gt; bright)</span>
            <select className="w-full bg-neutral-800 rounded px-2 py-1 text-sm text-neutral-200 mt-1"
              value={CHARSETS.some((c) => c.value === charset) ? charset : ''}
              onChange={(e) => { if (e.target.value) setCharset(e.target.value); }}>
              {CHARSETS.map((c) => <option key={c.label} value={c.value}>{c.label}</option>)}
              <option value="">Custom</option>
            </select>
            <input type="text" value={charset} onChange={(e) => setCharset(e.target.value)}
              className="w-full bg-neutral-800 rounded px-2 py-1 text-sm font-mono text-neutral-200 mt-1" />
          </label>
          <label className="flex items-center gap-2 text-xs text-neutral-400">
            <input type="checkbox" checked={invert} onChange={(e) => setInvert(e.target.checked)} className="accent-green-400" />
            Invert
          </label>
        </section>

        <section className="space-y-3 border-t border-neutral-800/50 pt-4">
          <h3 className="text-sm font-semibold text-neutral-300 uppercase tracking-wider">Light</h3>
          <Slider label="Direction" value={lightAngle} min={-90} max={90} onChange={setLightAngle} format={(v) => `${v}°`} />
          <Slider label="Height" value={lightHeight} min={-90} max={90} onChange={setLightHeight} format={(v) => `${v}°`} />
          <Slider label="Ambient" value={ambient} min={0} max={0.6} step={0.01} onChange={setAmbient} format={(v) => v.toFixed(2)} />
          <div className="flex gap-3">
            <label className="flex items-center gap-2 text-xs text-neutral-400">
              <input type="color" value={fgColor} onChange={(e) => onFgChange(e.target.value)} className="w-6 h-6 bg-transparent" />
              Text
            </label>
            <label className="flex items-center gap-2 text-xs text-neutral-400">
              <input type="color" value={bgColor} onChange={(e) => onBgChange(e.target.value)} className="w-6 h-6 bg-transparent" />
              Background
            </label>
          </div>
        </section>

        <section className="space-y-2 border-t border-neutral-800/50 pt-4">
          <h3 className="text-sm font-semibold text-neutral-300 uppercase tracking-wider">Export</h3>
          <div className="grid grid-cols-2 gap-1">
            <button className={btn(false)} onClick={copyFrame}>{copied ? 'Copied!' : 'Copy frame'}</button>
            <button className={btn(false)} onClick={downloadText}>Frame .txt</button>
            <button className={btn(false)} onClick={downloadPng}>Frame .png</button>
            <button className={btn(recording)} onClick={toggleRecording}>
              {recording ? 'Stop & save' : 'Record .webm'}
            </button>
          </div>
        </section>
      </aside>

      <section
        className={`rounded-lg overflow-auto border ${isDragging ? 'border-green-400' : 'border-neutral-800'}`}
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const f = e.dataTransfer.files[0];
          if (f) loadFile(f);
        }}
        style={{ backgroundColor: bgColor }}
      >
        <canvas
          ref={canvasRef}
          className="block mx-auto max-w-full h-auto cursor-grab active:cursor-grabbing touch-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          aria-label="3D ASCII preview. Drag to rotate, scroll to zoom, drop a .obj or .stl file to load it."
        />
      </section>
    </div>
  );
}
