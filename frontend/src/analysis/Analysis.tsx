import { Button, Input, Select, Progress, Loading } from '@getdory/app-ui';
import type { DoryApp } from '@getdory/app-sdk';
import type { BackendMethods } from '@dory/generated';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChartNoAxesCombined, Play, X } from 'lucide-react';
import type { AnalysisResponse, ColumnStats } from '../../../shared/analysis';
import { Scatter } from './Scatter';
import css from './Analysis.module.css';

const english = {
    vector: 'Vector',
    color: 'Color by',
    sample: 'Sample',
    exact: 'Full scan',
    run: 'Run',
    cancel: 'Cancel',
    loading: 'Analyzing',
    error: 'Analysis failed. Try fewer rows or columns.',
    none: 'No vector column',
    rows: 'rows',
    of: 'of',
    empty: 'No matching records',
    field: 'Field',
    range: 'Range',
    mean: 'Mean',
    distribution: 'Distribution',
    missing: 'Missing',
    invalid: 'Invalid',
    zeros: 'Zero',
    repeated: 'Repeated',
    norm: 'Vector norm',
    bytes: 'Bytes',
    reset: 'Reset',
    select: 'Add to selection',
    pan: 'Pan',
    lasso: 'Lasso',
    box: 'Box',
    rotate: 'Rotate',
    inspect: 'Inspect',
    issues: 'Select up to 100 example records per issue. Distributions and duplicate detection use up to 20,000 samples. Binary checks use file signatures.',
    choose: 'Choose columns',
    hint: 'Scroll to zoom · Click a point to inspect',
    all: 'All',
    unavailable: 'No usable vectors',
    pending: 'Set the sample size and run the analysis',
    record: 'Row',
    points: 'points',
};
export type Labels = typeof english;
const dictionary: Record<string, Labels> = {
    zh: {
        vector: '向量列',
        color: '着色字段',
        sample: '采样',
        exact: '全量扫描',
        run: '运行',
        cancel: '取消',
        loading: '分析中',
        error: '分析失败，请减少行数或列数后重试。',
        none: '没有向量列',
        rows: '行',
        of: '共',
        empty: '没有符合条件的记录',
        field: '字段',
        range: '范围',
        mean: '均值',
        distribution: '分布',
        missing: '缺失',
        invalid: '异常',
        zeros: '零向量',
        repeated: '重复',
        norm: '向量范数',
        bytes: '字节',
        reset: '重置',
        select: '加入选择集',
        pan: '平移',
        lasso: '套索',
        box: '框选',
        rotate: '旋转',
        inspect: '查看',
        issues: '点击每类问题的数字可选中最多 100 条示例。分布与重复检查最多保留 20,000 条样本，二进制检查依据文件签名。',
        choose: '选择列',
        hint: '滚轮缩放 · 点击数据点查看详情',
        all: '全部',
        unavailable: '没有可用的向量',
        pending: '设置样本数后运行分析',
        record: '行',
        points: '个点',
    },
    ja: {
        vector: 'ベクトル列',
        color: '色分け',
        sample: 'サンプル',
        exact: '全件走査',
        run: '実行',
        cancel: '取消',
        loading: '分析中',
        error: '分析に失敗しました。行または列を減らしてください。',
        none: 'ベクトル列なし',
        rows: '行',
        of: '全',
        empty: '該当する行なし',
        field: '列',
        range: '範囲',
        mean: '平均',
        distribution: '分布',
        missing: '欠損',
        invalid: '異常',
        zeros: 'ゼロ',
        repeated: '重複',
        norm: 'ノルム',
        bytes: 'バイト',
        reset: 'リセット',
        select: '選択に追加',
        pan: '移動',
        lasso: '投げ縄',
        box: '矩形',
        rotate: '回転',
        inspect: '表示',
        issues: '問題ごとに最大100行を選択できます。分布と重複検出は最大20,000件を使用します。バイナリはファイル署名で確認します。',
        choose: '列を選択',
        hint: 'スクロールで拡大 · 点をクリックして表示',
        all: 'すべて',
        unavailable: '有効なベクトルなし',
        pending: 'サンプル数を設定し、分析を実行してください',
        record: '行',
        points: '点',
    },
    es: {
        vector: 'Vector',
        color: 'Color por',
        sample: 'Muestra',
        exact: 'Análisis completo',
        run: 'Ejecutar',
        cancel: 'Cancelar',
        loading: 'Analizando',
        error: 'Error de análisis. Prueba menos filas o columnas.',
        none: 'Sin columna vectorial',
        rows: 'filas',
        of: 'de',
        empty: 'Sin resultados',
        field: 'Campo',
        range: 'Rango',
        mean: 'Media',
        distribution: 'Distribución',
        missing: 'Vacíos',
        invalid: 'Inválidos',
        zeros: 'Ceros',
        repeated: 'Repetidos',
        norm: 'Norma',
        bytes: 'Bytes',
        reset: 'Restablecer',
        select: 'Añadir a selección',
        pan: 'Mover',
        lasso: 'Lazo',
        box: 'Marco',
        rotate: 'Rotar',
        inspect: 'Ver',
        issues: 'Selecciona hasta 100 ejemplos por problema. La distribución y los duplicados usan hasta 20.000 muestras. Los binarios se comprueban por firma.',
        choose: 'Elegir columnas',
        hint: 'Rueda para ampliar · Clic para inspeccionar',
        all: 'Todos',
        unavailable: 'Sin vectores válidos',
        pending: 'Configura la muestra y ejecuta el análisis',
        record: 'Fila',
        points: 'puntos',
    },
};
type Input = BackendMethods['analyzeRows']['input'];
type Props = {
    app: DoryApp<BackendMethods>;
    table: string;
    version: number;
    locale: string;
    mode: 'statistics' | 'embeddings';
    fields: { name: string; type: string; kind?: string }[];
    filter?: Input['filter'];
    onInspect: (id: string) => void;
    onSelect: (ids: string[]) => void;
};
export function Analysis(props: Props) {
    return <AnalysisPanel {...props} key={JSON.stringify([props.table, props.version, props.mode, props.filter])} />;
}
function AnalysisPanel({ app, table, version, locale, mode, fields, filter, onInspect, onSelect }: Props) {
    const t = dictionary[locale.split('-')[0]] ?? english;
    const stats = mode === 'statistics';
    const vectors = fields.filter((f) => f.kind === 'vector' || /^FixedSizeList\[\d+\]<Float/.test(f.type));
    const scalars = fields.filter((f) => f.kind === 'scalar');
    const [column, setColumn] = useState(vectors[0]?.name ?? '');
    const [color, setColor] = useState(scalars.find((f) => /^(label|class|category|split)$/i.test(f.name))?.name ?? '');
    const [algorithm, setAlgorithm] = useState<'pca' | 'umap'>('pca');
    const [limit, setLimit] = useState(5000);
    const [exact, setExact] = useState(false);
    const [columns, setColumns] = useState(fields.slice(0, 32).map((f) => f.name));
    const [progress, setProgress] = useState(0);
    const [active, setActive] = useState(true);
    const [run, setRun] = useState(0);
    const request: Input = {
        table,
        version,
        mode: stats ? 'stats' : algorithm,
        vectorColumn: stats ? undefined : column,
        columns: stats ? columns : [color || column],
        limit,
        filter,
        exact: stats && exact,
    };
    const disabled = stats ? columns.length === 0 : !column;
    const { data, error, isFetching } = useQuery({
        queryKey: ['analysis', request, run],
        enabled: active && !disabled,
        networkMode: 'always',
        staleTime: Infinity,
        gcTime: 0,
        retry: false,
        refetchOnWindowFocus: false,
        queryFn: async ({ signal }) => {
            setProgress(0);
            let jobId: string | undefined;
            try {
                while (true) {
                    signal.throwIfAborted();
                    const status = (await app.backend.invoke('analyzeRows', { ...request, jobId }, { signal })) as AnalysisResponse;
                    jobId = status.jobId;
                    if (status.result) {
                        jobId = undefined;
                        return status.result;
                    }
                    setProgress(Math.round(status.progress * 100));
                    await new Promise((r) => setTimeout(r, 240));
                }
            } finally {
                if (jobId) void app.backend.invoke('analyzeRows', { ...request, jobId, cancel: true }).catch(() => {});
            }
        },
    });
    const [cancelled, setCancelled] = useState(false);
    const key = JSON.stringify(request);
    useEffect(() => {
        setCancelled(false);
    }, [key]);
    const options = (items: { name: string }[]) =>
        items.map((f) => (
            <option key={f.name} value={f.name}>
                {f.name}
            </option>
        ));
    const change = () => {
        setActive(false);
        setCancelled(false);
    };
    return (
        <section className={css.panel}>
            <div className={css.tools}>
                {stats ? (
                    <>
                        <details className={css.fields}>
                            <summary>
                                {t.choose} ({columns.length})
                            </summary>
                            <div>
                                {fields.map(({ name }) => (
                                    <label key={name}>
                                        <Input
                                            type="checkbox"
                                            checked={columns.includes(name)}
                                            disabled={columns.length >= 64 && !columns.includes(name)}
                                            onChange={() => {
                                                change();
                                                setColumns(columns.includes(name) ? columns.filter((n) => n !== name) : [...columns, name]);
                                            }}
                                        />
                                        {name}
                                    </label>
                                ))}
                            </div>
                        </details>
                        <label>
                            <Input
                                type="checkbox"
                                checked={exact}
                                onChange={(e) => {
                                    change();
                                    setExact(e.target.checked);
                                }}
                            />
                            {t.exact}
                        </label>
                    </>
                ) : (
                    <>
                        <label>
                            {t.vector}
                            <Select
                                value={column}
                                onValueChange={(choice) => {
                                    change();
                                    setColumn(choice);
                                }}
                            >
                                {options(vectors)}
                            </Select>
                        </label>
                        <Select
                            aria-label="PCA / UMAP"
                            value={algorithm}
                            onValueChange={(choice) => {
                                change();
                                setAlgorithm(choice === 'pca' ? 'pca' : 'umap');
                            }}
                        >
                            <option value="pca">PCA</option>
                            <option value="umap">UMAP</option>
                        </Select>
                        <label>
                            {t.color}
                            <Select
                                value={color}
                                onValueChange={(choice) => {
                                    change();
                                    setColor(choice);
                                }}
                            >
                                <option value="">—</option>
                                {options(scalars)}
                            </Select>
                        </label>
                    </>
                )}
                {!exact && (
                    <label>
                        {t.sample}
                        <Select
                            value={limit}
                            onValueChange={(choice) => {
                                change();
                                setLimit(+choice);
                            }}
                        >
                            {[100, 500, 1000, 5000, 10000, 20000].map((v) => (
                                <option key={v}>{v}</option>
                            ))}
                        </Select>
                    </label>
                )}
                {isFetching ? (
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                            setActive(false);
                            setCancelled(true);
                            setRun((r) => r + 1);
                        }}
                    >
                        <X />
                        {t.cancel}
                    </Button>
                ) : (
                    <Button
                        variant="primary"
                        size="sm"
                        disabled={disabled}
                        onClick={() => {
                            setActive(true);
                            setCancelled(false);
                            setRun((r) => r + 1);
                        }}
                    >
                        <Play />
                        {t.run}
                    </Button>
                )}
            </div>
            {isFetching ? (
                <Loading className={css.message}>
                    {t.loading} {progress}%<Progress value={progress} max={100} />
                </Loading>
            ) : error ? (
                <div role="alert" className={css.message}>
                    {t.error}
                </div>
            ) : !data || !active ? (
                <div className={css.message}>
                    <ChartNoAxesCombined />
                    {disabled && !stats ? t.none : cancelled ? t.cancel : t.pending}
                </div>
            ) : (
                <>
                    <div className={css.summary}>
                        {data.count.toLocaleString(locale)} {t.of} {data.total.toLocaleString(locale)} {t.rows} · {data.elapsed} ms · v
                        {version} {limit < data.total && !exact ? ' · Seed 431' : ''}
                        {!!data.invalid.length && (
                            <Button variant="outline" size="sm" onClick={() => onSelect(data.invalid)}>
                                {t.invalid} {data.invalid.length}
                            </Button>
                        )}
                    </div>
                    {data.count === 0 ? (
                        <div className={css.message}>{t.empty}</div>
                    ) : stats ? (
                        <Statistics columns={data.stats} t={t} select={onSelect} locale={locale} />
                    ) : data.points.length ? (
                        <Scatter points={data.points} t={t} select={onSelect} inspect={onInspect} />
                    ) : (
                        <div className={css.message}>{t.unavailable}</div>
                    )}
                </>
            )}
        </section>
    );
}

function Statistics({
    columns,
    t,
    select,
    locale,
}: {
    columns: ColumnStats[];
    t: Labels;
    select: (ids: string[]) => void;
    locale: string;
}) {
    const fmt = (x?: number) => (x === undefined ? '—' : new Intl.NumberFormat(locale, { maximumSignificantDigits: 5 }).format(x));
    const issues = ['missing', 'invalid', 'zeros', 'repeated'] as const;
    return (
        <div className={css.scroll}>
            <table>
                <thead>
                    <tr>
                        {[t.field, t.range, t.mean, t.distribution, ...issues.map((k) => t[k])].map((h) => (
                            <th key={h}>{h}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {columns.map((s) => (
                        <tr key={s.name}>
                            <td>
                                <strong>{s.name}</strong>
                                {s.unit !== 'value' && <small> · {t[s.unit]}</small>}
                            </td>
                            <td>{s.seen ? fmt(s.min) + ' – ' + fmt(s.max) : '—'}</td>
                            <td>{fmt(s.mean)}</td>
                            <td>
                                {s.bins.length ? (
                                    <div className={css.bins}>
                                        {s.bins.map((n, i) => (
                                            <span
                                                key={i}
                                                title={String(n)}
                                                style={{ height: (n ? Math.max(5, (n * 100) / Math.max(...s.bins)) : 1) + '%' }}
                                            />
                                        ))}
                                    </div>
                                ) : s.top.length ? (
                                    <div className={css.top}>
                                        {s.top.map(([value, count]) => (
                                            <span key={value}>
                                                {value} · {count}
                                            </span>
                                        ))}
                                    </div>
                                ) : (
                                    '—'
                                )}
                            </td>
                            {issues.map((k) => (
                                <td key={k}>
                                    {s[k] ? (
                                        <Button variant="outline" size="sm" onClick={() => select(s.issues[k])} title={t.select}>
                                            {fmt(s[k])}
                                        </Button>
                                    ) : (
                                        '—'
                                    )}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
            <p>{t.issues}</p>
        </div>
    );
}
