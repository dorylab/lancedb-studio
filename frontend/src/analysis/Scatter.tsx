import { Button } from '@getdory/app-ui';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Lasso, Move, Rotate3d, Scan, SquareDashedMousePointer } from 'lucide-react';
import type { Point } from '../../../shared/analysis';
import type { Labels } from './Analysis';
import css from './Analysis.module.css';

type XY = [number, number];
const palette = ['#4786ef', '#e56c48', '#0ba68b', '#9067dc', '#d6508c', '#cd961f', '#18a1c5', '#8eae40', '#75859f'];
const origin = { zoom: 1, dx: 0, dy: 0, a: 0, b: 0 };
function inside(x: number, y: number, path: XY[]) {
    let hit = false;
    for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
        const [ax, ay] = path[i],
            [bx, by] = path[j];
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
    }
    return hit;
}
type Mode = 'box' | 'pan' | 'lasso' | 'rotate';
const limit = (z: number) => Math.min(40, Math.max(0.25, z));
export function Scatter({
    points,
    t,
    select,
    inspect,
}: {
    points: Point[];
    t: Labels;
    select: (ids: string[]) => void;
    inspect: (id: string) => void;
}) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [size, resize] = useState<XY>([0, 0]);
    const [three, setThree] = useState(false);
    const [mode, setMode] = useState<Mode>('box');
    const [view, setView] = useState(origin);
    const [hover, show] = useState(-1);
    const [path, trace] = useState<XY[]>([]);
    const drag = useRef<{ from: XY; initial: typeof origin; path: XY[] } | null>(null);
    const [selected, choose] = useState(new Set<string>());
    const { range, colors, legend } = useMemo(() => {
        const range = points.reduce((m, p) => Math.max(m, Math.abs(p[1]), Math.abs(p[2]), Math.abs(p[3])), 0) || 1;
        const counts = new Map<string, number>();
        let min = Infinity,
            max = -Infinity;
        for (const p of points) {
            const v = p[4];
            counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
            if (typeof v === 'number') {
                min = Math.min(min, v);
                max = Math.max(max, v);
            }
        }
        const numeric = counts.size > 9 && max > min;
        const legend = new Map<string, string>();
        if (numeric) {
            for (let n = 0; n < 6; n++) legend.set((min + ((max - min) * n) / 5).toPrecision(3), 'hsl(' + (230 - 40 * n) + ' 76% 53%)');
        } else
            [...counts]
                .sort((a, b) => b[1] - a[1])
                .slice(0, 8)
                .forEach(([key], n) => legend.set(key, palette[n]));
        const colors = points.map((p) =>
            numeric && typeof p[4] === 'number'
                ? 'hsl(' + (230 - Math.round((200 * (p[4] - min)) / (max - min))) + ' 76% 53%)'
                : (legend.get(String(p[4])) ?? palette[8]),
        );
        return { range, colors, legend };
    }, [points]);
    const [w, h] = size;
    useEffect(() => {
        const node = canvas.current!;
        const observer = new ResizeObserver(([entry]) => resize([entry.contentRect.width, entry.contentRect.height]));
        observer.observe(node);
        function wheel(e: WheelEvent) {
            e.preventDefault();
            const bounds = node.getBoundingClientRect();
            const x = e.clientX - bounds.left - bounds.width / 2,
                y = e.clientY - bounds.top - bounds.height / 2;
            setView((v) => {
                const zoom = limit(v.zoom * Math.exp(-e.deltaY * 0.0015));
                return { ...v, zoom, dx: x - ((x - v.dx) * zoom) / v.zoom, dy: y - ((y - v.dy) * zoom) / v.zoom };
            });
        }
        node.addEventListener('wheel', wheel, { passive: false });
        return () => {
            observer.disconnect();
            node.removeEventListener('wheel', wheel);
        };
    }, []);
    const screen = useMemo(() => {
        const { zoom, a, b, dx, dy } = view,
            s = (0.43 * Math.min(w, h) * zoom) / range;
        const ca = Math.cos(a),
            sa = Math.sin(a),
            cb = Math.cos(b),
            sb = Math.sin(b);
        return points.map(([, x, y, z]) => {
            const depth = three ? z * ca - x * sa : 0;
            const k = three ? s / (1 + (0.25 * (depth * cb - y * sb)) / range) : s;
            return [w / 2 + dx + k * (three ? x * ca + z * sa : x), h / 2 + dy - k * (three ? y * cb + depth * sb : y)] as XY;
        });
    }, [w, h, view, three, points, range]);
    useEffect(() => {
        const node = canvas.current!,
            ctx = node.getContext('2d');
        if (!ctx) return;
        const px = window.devicePixelRatio || 1;
        node.width = w * px;
        node.height = h * px;
        ctx.scale(px, px);
        const radius = points.length > 8000 ? 2 : points.length > 900 ? 2.7 : 4;
        for (let i = 0; i < screen.length; i++) {
            const [x, y] = screen[i],
                picked = selected.has(points[i][0]);
            if (x < 0 || x > w || y < 0 || y > h) continue;
            ctx.fillStyle = colors[i];
            ctx.globalAlpha = picked ? 1 : selected.size ? 0.13 : 0.75;
            ctx.beginPath();
            ctx.arc(x, y, picked ? radius + 1 : radius, 0, Math.PI * 2);
            ctx.fill();
        }
        if (path.length > 1) {
            ctx.globalAlpha = 1;
            ctx.beginPath();
            ctx.strokeStyle = '#4e8ff7';
            ctx.fillStyle = '#4e8ff722';
            const [x, y] = path[0],
                end = path.at(-1)!;
            if (mode === 'box') ctx.rect(x, y, end[0] - x, end[1] - y);
            else {
                for (const p of path) ctx.lineTo(...p);
                ctx.closePath();
            }
            ctx.stroke();
            ctx.fill();
        }
    }, [w, h, screen, points, selected, path, mode, colors]);
    function coords(e: PointerEvent): XY {
        const r = e.currentTarget.getBoundingClientRect();
        return [e.clientX - r.x, e.clientY - r.y];
    }
    function closest([x, y]: XY) {
        let best = -1,
            d = 100;
        screen.forEach(([u, v], i) => {
            const dist = (u - x) ** 2 + (v - y) ** 2;
            if (dist < d) {
                d = dist;
                best = i;
            }
        });
        return best;
    }
    function move(e: PointerEvent) {
        const xy = coords(e),
            d = drag.current;
        if (!d) {
            show(closest(xy));
            return;
        }
        const [x, y] = xy,
            dx = x - d.from[0],
            dy = y - d.from[1],
            v = d.initial;
        if (mode === 'rotate') setView({ ...v, a: v.a + dx * 0.012, b: v.b + dy * 0.012 });
        else if (mode === 'pan') setView({ ...v, dx: v.dx + dx, dy: v.dy + dy });
        else {
            d.path.push(xy);
            trace([...d.path]);
        }
    }
    function end(e: PointerEvent) {
        const d = drag.current;
        if (!d) return;
        trace([]);
        drag.current = null;
        const xy = coords(e),
            [x, y] = xy,
            [ax, ay] = d.from;
        if (Math.hypot(x - ax, y - ay) < 4) {
            const n = closest(xy);
            if (n >= 0) inspect(points[n][0]);
            return;
        }
        if (mode === 'pan' || mode === 'rotate') return;
        const ids = new Set<string>();
        screen.forEach(([u, v], i) => {
            if (mode === 'box' ? (u - x) * (u - ax) <= 0 && (v - y) * (v - ay) <= 0 : inside(u, v, d.path)) ids.add(points[i][0]);
        });
        choose(ids);
    }
    const active = points[hover];
    return (
        <div className={css.plot}>
            <div className={css.tools}>
                {[false, true].map((v) => (
                    <Button
                        variant="outline"
                        size="sm"
                        key={String(v)}
                        aria-pressed={v === three}
                        onClick={() => {
                            setThree(v);
                            setMode(v ? 'rotate' : 'box');
                            setView({ ...origin, a: v ? 0.45 : 0, b: v ? 0.3 : 0 });
                        }}
                    >
                        {v ? '3D' : '2D'}
                    </Button>
                ))}
                {(['box', 'lasso', 'pan', 'rotate'] as const).map(
                    (k) =>
                        (k !== 'rotate' || three) && (
                            <Button
                                variant="outline"
                                size="sm"
                                key={k}
                                onClick={() => setMode(k)}
                                aria-pressed={k === mode}
                                title={t[k]}
                                aria-label={t[k]}
                            >
                                {k === 'box' ? (
                                    <SquareDashedMousePointer />
                                ) : k === 'pan' ? (
                                    <Move />
                                ) : k === 'rotate' ? (
                                    <Rotate3d />
                                ) : (
                                    <Lasso />
                                )}
                            </Button>
                        ),
                )}
                <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                        setView(origin);
                        choose(new Set());
                        show(-1);
                    }}
                >
                    <Scan />
                    {t.reset}
                </Button>
                <Button variant="primary" size="sm" disabled={!selected.size} onClick={() => select([...selected])}>
                    {t.select} ({selected.size})
                </Button>
                <small>{t.hint}</small>
            </div>
            <div className={css.stage}>
                <canvas
                    ref={canvas}
                    tabIndex={0}
                    aria-label={points.length + ' ' + t.points + ' · ' + t.hint}
                    onPointerDown={(e) => {
                        const from = coords(e);
                        drag.current = { from, initial: view, path: [from] };
                        show(-1);
                        e.currentTarget.setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={move}
                    onPointerLeave={() => show(-1)}
                    onPointerUp={end}
                    onPointerCancel={() => {
                        drag.current = null;
                        trace([]);
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                            e.preventDefault();
                            show((hover + (e.key === 'ArrowLeft' ? -1 : 1) + points.length) % points.length);
                        }
                        if (e.key === 'Enter' && active) inspect(active[0]);
                        if (e.key === ' ' && active) {
                            e.preventDefault();
                            const next = new Set(selected);
                            if (next.has(active[0])) next.delete(active[0]);
                            else next.add(active[0]);
                            choose(next);
                        }
                    }}
                />
                {active && (
                    <div
                        role="status"
                        className={css.hover}
                        style={{ left: Math.max(0, Math.min(w - 170, screen[hover][0] + 10)), top: Math.max(0, screen[hover][1] - 32) }}
                    >
                        {t.record} {active[0]} · {active[4] ?? '—'}
                    </div>
                )}
            </div>
            <div className={css.legend}>
                <b>
                    {points.length} {t.points}
                </b>
                {Array.from(legend).map(([k, c]) => (
                    <span key={k}>
                        <i style={{ background: c }} />
                        {k === 'null' ? '—' : k}
                    </span>
                ))}
            </div>
        </div>
    );
}
