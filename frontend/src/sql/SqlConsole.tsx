import { Button, Input, Select, Textarea, Loading } from '@getdory/app-ui';
import { useEffect, useRef, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useDoryContext } from '@getdory/app-ui';
import { Download, Play, Square } from 'lucide-react';
import type { DoryApp } from '@getdory/app-sdk';
import type { BackendMethods } from '@dory/generated';
import { downloadFile } from './download';
import css from './SqlConsole.module.css';

type Props = { app: DoryApp<BackendMethods>; table: string; version: number; locale: string; tables: string[] };
type Result = {
    columns: string[];
    rows: unknown[][];
    sources: { table: string; version: number; count: number }[];
    more: boolean;
    ms: number;
};

type SqlEntry = BackendMethods['writeSqlLibrary']['input']['entry'];
const labels = {
    history: ['History', '历史', '履歴', 'Historial'],
    format: ['Format', '格式化', '整形', 'Formatear'],
    save: ['Save SQL', '保存 SQL', 'SQL を保存', 'Guardar SQL'],
    saved: ['Saved SQL', '已保存 SQL', '保存済み SQL', 'SQL guardado'],
    name: ['Query name', '查询名称', 'クエリ名', 'Nombre'],
    complete: ['Insert column', '插入字段', '列を挿入', 'Insertar columna'],
    libraryError: [
        'Unable to save this query. Check quota and permissions.',
        '无法保存查询，请检查权限及配额。',
        'クエリを保存できません。権限と空き容量を確認してください。',
        'No se pudo guardar. Comprueba los permisos y la cuota.',
    ],
    missing: ['Snapshot unavailable', '快照不可用', 'バージョンを利用できません', 'Versión no disponible'],
    latest: ['Latest', '最新', '最新', 'Actual'],
    delete: ['Delete', '删除', '削除', 'Eliminar'],

    scope: [
        'Scalar columns · Read-only SELECT · Up to 200,000 rows or 64 MiB of source data',
        '标量列 · 只读 SELECT · 源数据上限 20 万行或 64 MiB',
        'スカラー列 · SELECT のみ · 入力上限 20 万行または 64 MiB',
        'Columnas escalares · Solo SELECT · Hasta 200.000 filas o 64 MiB de origen',
    ],
    add: ['Join another table', '添加关联表', 'テーブルを追加', 'Añadir tabla'],
    run: ['Run query', '运行查询', '実行', 'Ejecutar consulta'],
    stop: ['Cancel', '取消', 'キャンセル', 'Cancelar'],
    reset: ['Reset', '重置', 'リセット', 'Restablecer'],
    error: [
        'Check your table names and scalar columns. Use one SELECT or WITH statement, without table functions.',
        '请检查表名和标量列。只允许一条 SELECT 或 WITH 查询，不支持表函数。',
        'テーブル名とスカラー列を確認してください。テーブル関数を使わず、SELECT または WITH を 1 つ実行します。',
        'Comprueba las tablas y columnas escalares. Usa una sola consulta SELECT o WITH sin funciones de tabla.',
    ],
    large: [
        'Data exceeds the query limit. Choose fewer tables or smaller results.',
        '数据超过查询上限，请减少关联表或缩小结果。',
        'データ上限を超えました。テーブルまたは結果を減らしてください。',
        'Se superó el límite. Reduce las tablas o los resultados.',
    ],
    timeout: ['Query timed out.', '查询超时。', 'クエリがタイムアウトしました。', 'La consulta agotó el tiempo.'],
    export: [
        'Save displayed rows as JSON',
        '将显示的结果保存为 JSON',
        '表示中の結果を JSON で保存',
        'Guardar las filas mostradas como JSON',
    ],
    failed: ['Unable to save this file.', '文件保存失败。', '保存できませんでした。', 'No se pudo guardar el archivo.'],
    empty: [
        'Run the query to see results.',
        '运行查询后在此查看结果。',
        '実行すると結果が表示されます。',
        'Ejecuta la consulta para ver los resultados.',
    ],
    busy: ['Reading selected snapshots…', '正在读取所选快照…', 'スナップショットを読み込み中…', 'Leyendo versiones…'],
    more: ['First 1,000 rows', '仅显示前 1,000 行', '先頭 1,000 行', 'Primeras 1000 filas'],
    rows: ['rows', '行', '行', 'filas'],
    remove: ['Remove', '移除', '削除', 'Quitar'],
} as const;

const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';

export function SqlConsole(props: Props) {
    return <Editor key={JSON.stringify([props.table, props.version])} {...props} />;
}

function Editor({ app, table, version, locale, tables }: Props) {
    const language = Math.max(0, ['en', 'zh', 'ja', 'es'].indexOf(locale.split('-')[0]));
    const t = (name: keyof typeof labels) => labels[name][language];
    const defaults = 'SELECT *\nFROM ' + quote(table) + '\nLIMIT 100';
    const [sql, setSql] = useState(defaults);
    const [extra, setExtra] = useState<string[]>([]);
    const [versions, pin] = useState<Record<string, number>>({});
    const [history, remember] = useState<SqlEntry[]>([]);
    const [name, rename] = useState('');
    const [draft, showDraft] = useState(false);
    const [completions, suggest] = useState<string[]>([]);
    const editor = useRef<HTMLTextAreaElement>(null);
    const { backend } = useDoryContext();
    const canRead = !!backend?.methods.includes('readSqlLibrary');
    const canWrite = canRead && backend?.methods.includes('writeSqlLibrary');
    const library = useQuery({
        queryKey: ['sqlLibrary', table, version],
        enabled: canRead,
        queryFn: ({ signal }) => app.backend.invoke('readSqlLibrary', { table, version }, { signal }),
    });
    const metadata = useQueries({
        queries: [table, ...extra].map((source) => {
            const fixed = source === table ? version : versions[source] || undefined;
            return {
                queryKey: ['sqlSchema', source, fixed],
                queryFn: ({ signal }: { signal: AbortSignal }) =>
                    app.backend.invoke('describeSnapshot', { table: source, version: fixed }, { signal }),
                staleTime: Infinity,
            };
        }),
    });
    const sources = extra.map((source, i) => ({ table: source, version: versions[source] || metadata[i + 1].data?.version || 0 }));
    const loaded = metadata.every((q) => q.data) && sources.every((s) => s.version > 0);
    const names = metadata.flatMap(
        (q, i) => q.data?.fields.filter((f) => f.kind === 'scalar').map((f) => quote([table, ...extra][i]) + '.' + quote(f.name)) ?? [],
    );
    function insert(value: string, replace = false) {
        const el = editor.current;
        if (!el || !value) return;
        const n = el.selectionStart;
        const from = replace ? n - (sql.slice(0, n).match(/[a-zA-Z_0-9."]*$/)?.[0].length ?? 0) : n;
        setSql(sql.slice(0, from) + value + sql.slice(el.selectionEnd));
        suggest([]);
        setResult(undefined);
        requestAnimationFrame(() => {
            el.focus();
            el.setSelectionRange(from + value.length, from + value.length);
        });
    }
    function restore(entry: SqlEntry) {
        if (!entry) return;
        setSql(entry.sql);
        setExtra(entry.sources.map((s) => s.table));
        pin(Object.fromEntries(entry.sources.map((s) => [s.table, s.version])));
        setResult(undefined);
        setError(undefined);
        rename(entry.name);
        showDraft(false);
    }
    async function write(remove = false) {
        try {
            await app.backend.invoke('writeSqlLibrary', { entry: { table, version, name: name.trim(), sql, sources }, remove });
            await library.refetch();
            showDraft(false);
            setError(undefined);
            if (remove) rename('');
        } catch {
            setError('libraryError');
        }
    }
    async function pretty() {
        try {
            const { format } = await import('sql-formatter');
            const next = format(sql, { language: 'duckdb', keywordCase: 'upper' });
            if (next.length > 32768) throw Error();
            setSql(next);
            setError(undefined);
        } catch {
            setError('error');
        }
    }
    const [result, setResult] = useState<Result>();
    const [error, setError] = useState<keyof typeof labels>();
    const [busy, setBusy] = useState(false);
    const pending = useRef<AbortController | null>(null);
    useEffect(() => () => pending.current?.abort(), []);

    async function run() {
        if (!loaded || pending.current || !sql.trim()) return;
        const controller = new AbortController();
        pending.current = controller;
        setBusy(true);
        setError(undefined);
        setResult(undefined);
        try {
            const data = await app.driver.invoke<Result>(
                'querySnapshotSql',
                { tables: [{ table, version }, ...sources], sql },
                { signal: controller.signal, timeoutMs: 35000 },
            );
            if (!controller.signal.aborted) {
                setResult(data);
                remember((old) => [{ table, version, name: '', sql, sources }, ...old].slice(0, 20));
            }
        } catch (cause) {
            if (!controller.signal.aborted) {
                const code = cause instanceof Error ? cause.message : '';
                setError(
                    code === 'MESSAGE_TOO_LARGE'
                        ? 'large'
                        : code === 'DRIVER_TIMEOUT' || (cause instanceof DOMException && cause.name === 'TimeoutError')
                          ? 'timeout'
                          : 'error',
                );
            }
        } finally {
            if (pending.current === controller) {
                pending.current = null;
                setBusy(false);
            }
        }
    }
    async function save() {
        if (!result) return;
        setError(undefined);
        try {
            await downloadFile(app, 'query-results.json', JSON.stringify(result));
        } catch (cause) {
            if (!(cause instanceof Error) || cause.message !== 'CANCELLED') setError('failed');
        }
    }
    return (
        <section className={css.wrap} aria-label="DuckDB SQL">
            <div className={css.actions}>
                <strong>DuckDB</strong>
                <small>{t('scope')}</small>
                <div className={css.spacer} />
                <Button variant="outline" size="sm" disabled={busy} onClick={pretty}>
                    {t('format')}
                </Button>
                {history.length > 0 && (
                    <Select disabled={busy} aria-label={t('history')} value="" onValueChange={(choice) => restore(history[+choice])}>
                        <option disabled value="">
                            {t('history')}
                        </option>
                        {history.map((h, i) => (
                            <option key={i} value={i}>
                                {i + 1} · {h.sql.slice(0, 60)}
                            </option>
                        ))}
                    </Select>
                )}
                {!!library.data?.length && (
                    <Select disabled={busy} aria-label={t('saved')} value="" onValueChange={(choice) => restore(library.data![+choice])}>
                        <option disabled value="">
                            {t('saved')}
                        </option>
                        {library.data.map((h, i) => (
                            <option key={i} value={i}>
                                {h.name}
                            </option>
                        ))}
                    </Select>
                )}
                {canWrite && (
                    <Button variant="outline" size="sm" disabled={busy || !loaded} onClick={() => showDraft(!draft)}>
                        {t('save')}
                    </Button>
                )}
                <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                        setSql(defaults);
                        setResult(undefined);
                        setError(undefined);
                        setExtra([]);
                        pin({});
                        rename('');
                        showDraft(false);
                    }}
                >
                    {t('reset')}
                </Button>
                {busy ? (
                    <Button variant="outline" size="sm" onClick={() => pending.current?.abort()}>
                        <Square />
                        {t('stop')}
                    </Button>
                ) : (
                    <Button variant="primary" size="sm" onClick={run} disabled={!sql.trim() || !loaded}>
                        <Play />
                        {t('run')}
                    </Button>
                )}
            </div>
            {draft && (
                <div className={css.actions}>
                    <Input
                        autoFocus
                        maxLength={80}
                        placeholder={t('name')}
                        aria-label={t('name')}
                        value={name}
                        onChange={(e) => rename(e.target.value)}
                    />
                    <Button variant="outline" size="sm" disabled={!name.trim() || !sql.trim() || !loaded} onClick={() => write()}>
                        {t('save')}
                    </Button>
                    {library.data?.some((saved) => saved.name === name.trim()) && (
                        <Button variant="outline" size="sm" onClick={() => write(true)}>
                            {t('delete')}
                        </Button>
                    )}
                </div>
            )}
            <div className={css.sources}>
                <code>
                    {quote(table)} · v{version}
                </code>
                {extra.map((name, i) => (
                    <span key={name}>
                        <Select
                            disabled={busy}
                            aria-label={name}
                            value={versions[name] ?? ''}
                            onValueChange={(choice) => {
                                pin({ ...versions, [name]: Number(choice) || 0 });
                                setResult(undefined);
                            }}
                        >
                            <option value="">{t('latest')}</option>
                            {metadata[i + 1].data?.versions.map((v) => (
                                <option key={v.version} value={v.version}>
                                    v{v.version}
                                </option>
                            ))}
                        </Select>
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            key={name}
                            aria-label={t('remove') + ' ' + name}
                            onClick={() => {
                                setExtra(extra.filter((x) => x !== name));
                                setResult(undefined);
                            }}
                        >
                            {quote(name)} ×
                        </Button>
                    </span>
                ))}
                {extra.length < 3 && extra.length < tables.length - 1 && (
                    <Select
                        aria-label={t('add')}
                        disabled={busy}
                        value=""
                        onValueChange={(choice) => {
                            setExtra([...extra, choice]);
                            setResult(undefined);
                        }}
                    >
                        <option disabled value="">
                            {t('add')}
                        </option>
                        {tables
                            .filter((name) => name !== table && !extra.includes(name))
                            .map((name) => (
                                <option key={name} value={name}>
                                    {name}
                                </option>
                            ))}
                    </Select>
                )}
                <Select disabled={busy || !loaded} value="" onValueChange={(choice) => insert(choice)} aria-label={t('complete')}>
                    <option value="" disabled>
                        {t('complete')}
                    </option>
                    {names.map((n) => (
                        <option key={n}>{n}</option>
                    ))}
                </Select>
                {metadata.some((q) => q.isError) && <span role="alert">{t('missing')}</span>}
            </div>
            <Textarea
                ref={editor}
                aria-label="SQL"
                value={sql}
                readOnly={busy}
                onChange={(e) => {
                    setSql(e.target.value);
                    suggest([]);
                    setResult(undefined);
                }}
                maxLength={32768}
                onKeyDown={(e) => {
                    if (e.ctrlKey && e.code === 'Space') {
                        e.preventDefault();
                        const word =
                            sql
                                .slice(0, e.currentTarget.selectionStart)
                                .match(/[a-zA-Z_0-9."]*$/)?.[0]
                                .replaceAll('"', '')
                                .toLowerCase() ?? '';
                        suggest(names.filter((n) => n.toLowerCase().replaceAll('"', '').includes(word)).slice(0, 12));
                    } else if (e.key === 'Escape') {
                        suggest([]);
                    } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault();
                        void run();
                    }
                }}
                spellCheck={false}
            />
            {!!completions.length && (
                <div className={css.sources}>
                    {completions.map((n) => (
                        <Button variant="outline" size="sm" key={n} onClick={() => insert(n, true)}>
                            {n}
                        </Button>
                    ))}
                </div>
            )}
            {error && (
                <div role="alert" className={css.message}>
                    {t(error)}
                </div>
            )}
            {!result ? (
                !error && (
                    <div role="status" className={css.message}>
                        {busy ? <Loading>{t('busy')}</Loading> : t('empty')}
                    </div>
                )
            ) : (
                <>
                    <div className={css.actions}>
                        <strong>
                            {result.more ? t('more') : result.rows.length + ' ' + t('rows')} · {result.ms} ms
                        </strong>
                        {result.sources.map((source) => (
                            <small key={source.table}>
                                {source.table} · v{source.version} · {source.count.toLocaleString(locale)} {t('rows')}
                            </small>
                        ))}
                        <div className={css.spacer} />
                        <Button variant="outline" size="sm" title={t('export')} aria-label={t('export')} onClick={save}>
                            <Download /> JSON
                        </Button>
                    </div>
                    <div className={css.scroll}>
                        <table>
                            <thead>
                                <tr>
                                    {result.columns.map((name, index) => (
                                        <th key={index}>{name}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {result.rows.map((row, index) => (
                                    <tr key={index}>
                                        {row.map((value, i) => {
                                            const text =
                                                value === null ? 'NULL' : typeof value === 'object' ? JSON.stringify(value) : String(value);
                                            return (
                                                <td key={i} title={text.slice(0, 2048)}>
                                                    {value === null ? <small>NULL</small> : text}
                                                </td>
                                            );
                                        })}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </>
            )}
        </section>
    );
}
