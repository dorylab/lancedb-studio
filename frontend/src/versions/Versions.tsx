import { Button, Input } from '@getdory/app-ui';
import css from '../Studio.module.css';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Clock3, GitCompareArrows, ArrowUpRight } from 'lucide-react';
import { Status } from '../Status';
import { scalar, type Props, type Snapshot } from '../types';
import { FieldSelect, LocalForm } from '../Controls';
import { useDoryContext } from '@getdory/app-ui';

function Changes({ from, to, t }: { from: Snapshot; to: Snapshot; t: Props['t'] }) {
    function diff(listA: { name: string }[], listB: { name: string }[]) {
        const a = new Map(listA.map((f) => [f.name, JSON.stringify(f)]));
        const b = new Map(listB.map((f) => [f.name, JSON.stringify(f)]));
        const rows = [...new Set([...a.keys(), ...b.keys()])].filter((name) => a.get(name) !== b.get(name));
        return rows.length ? (
            rows.map((name) => (
                <span key={name} className={css.badge}>
                    {!a.has(name) ? t.added : !b.has(name) ? t.removed : t.changed} · {name}
                </span>
            ))
        ) : (
            <small>{t.unchanged}</small>
        );
    }
    return (
        <div className={css.changes}>
            <b>
                v{from.version} → v{to.version}
            </b>
            <div className={css.line}>
                {t.count}{' '}
                <code>
                    {t.number(from.total)} → {t.number(to.total)} ({to.total > from.total ? '+' : ''}
                    {t.number(to.total - from.total)})
                </code>
            </div>
            <div className={css.line}>
                {t.structure} {diff(from.fields, to.fields)}
            </div>
            <div className={css.line}>
                {t.indexes} {diff(from.indexes, to.indexes)}
            </div>
        </div>
    );
}

export function Versions({ app, table, t, snapshot, open }: Props & { snapshot?: Snapshot; open?: (version: number) => void }) {
    const [compare, set] = useState<number>();
    const methods = useDoryContext().backend?.methods ?? [];
    const legacy = useQuery({
        queryKey: ['versions', table],
        queryFn: ({ signal }) => app.backend.invoke('getVersions', { table }, { signal }),
        enabled: !snapshot,
    });
    const other = useQuery({
        queryKey: ['snapshot', table, compare],
        queryFn: ({ signal }) => app.backend.invoke('describeSnapshot', { table, version: compare }, { signal }),
        enabled: compare !== undefined,
    });
    const versions = snapshot?.versions ?? legacy.data;
    if (!versions) return legacy.isError ? <Status t={t} onRetry={legacy.refetch} /> : <Status t={t} loading />;
    if (!versions.length) return <Status t={t} message={t.versionsEmpty} />;
    const time = new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium', timeStyle: 'medium' });
    return (
        <div className={css.scroller}>
            <table className={css.versions}>
                <thead>
                    <tr>
                        <th>{t.version}</th>
                        <th>{t.date}</th>
                        <th>{t.count}</th>
                        {snapshot && (
                            <>
                                <th>{t.tags}</th>
                                <th>{t.actions}</th>
                            </>
                        )}
                    </tr>
                </thead>
                <tbody>
                    {versions.map((v, i) => (
                        <tr key={v.version}>
                            <td>
                                <span className={css.version}>
                                    <Clock3 />v{v.version}
                                    {i === 0 && <span className={css.badge}>{t.latest}</span>}
                                </span>
                            </td>
                            <td>{time.format(new Date(v.timestamp))}</td>
                            <td>{v.total !== null && /^\d+$/.test(v.total) ? t.number(BigInt(v.total)) : '—'}</td>
                            {snapshot && (
                                <>
                                    <td>
                                        {snapshot.tags
                                            .filter((tag) => tag.version === v.version)
                                            .map((tag) => (
                                                <span key={tag.name} className={css.badge}>
                                                    {tag.name}
                                                </span>
                                            ))}
                                    </td>
                                    <td>
                                        <div className={css.versionActions}>
                                            {v.version !== snapshot.latest && (
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    className={css.button}
                                                    aria-pressed={compare === v.version}
                                                    onClick={() => set(compare === v.version ? undefined : v.version)}
                                                >
                                                    <GitCompareArrows />
                                                    {t.compare}
                                                </Button>
                                            )}
                                            <Button variant="ghost" size="sm" className={css.button} onClick={() => open?.(v.version)}>
                                                {t.open}
                                                <ArrowUpRight />
                                            </Button>
                                        </div>
                                    </td>
                                </>
                            )}
                        </tr>
                    ))}
                </tbody>
            </table>
            {snapshot &&
                compare !== undefined &&
                (other.isError ? (
                    <Status t={t} onRetry={other.refetch} />
                ) : other.data ? (
                    <>
                        <Changes from={other.data} to={snapshot} t={t} />
                        {methods.includes('queryRows') && methods.includes('exportRows') && (
                            <RecordCompare key={compare} app={app} table={table} t={t} from={other.data} to={snapshot} />
                        )}
                    </>
                ) : (
                    <Status t={t} loading />
                ))}
        </div>
    );
}

// Match by an explicit scalar key. The same row ID can mean different things
// across snapshots. Check ambiguity before loading values for comparison.
function RecordCompare({ app, table, t, from, to }: Props & { from: Snapshot; to: Snapshot }) {
    const fields = from.fields.filter(
        (f) =>
            scalar(f) &&
            /^(U?Int|Float|Bool|(?:Large)?Utf8)/i.test(f.type) &&
            to.fields.some((b) => b.name === f.name && b.type === f.type),
    );
    const [column, setColumn] = useState(fields.find((f) => f.name === 'id')?.name ?? fields[0]?.name);
    const [key, setKey] = useState('');
    const [match, submit] = useState<{ column: string; key: string }>();
    const result = useQuery({
        queryKey: ['match', table, from.version, to.version, match],
        enabled: !!match,
        retry: false,
        gcTime: 0,
        queryFn: async ({ signal }) => {
            const lookup = async (version: number) => {
                if (!match) throw Error('MISSING_KEY');
                const page = await app.backend.invoke(
                    'queryRows',
                    {
                        table,
                        version,
                        columns: [match.column],
                        limit: 2,
                        offset: 0,
                        filter: [{ column: match.column, op: 'eq', value: match.key }],
                    },
                    { signal },
                );
                if (page.hasMore || page.rows.length !== 1) throw Error('AMBIGUOUS_KEY');
                const full = await app.backend.invoke(
                    'exportRows',
                    { table, version, columns: fields.map((f) => f.name), rowIds: [page.rows[0].rowId], offset: 0, limit: 1 },
                    { signal },
                );
                return full.rows[0].row;
            };
            return Promise.all([lookup(from.version), lookup(to.version)]);
        },
    });
    if (!fields.length) return <div className={css.changes}>{t.noCommonFields}</div>;
    return (
        <div className={css.changes}>
            <b>{t.compareRecord}</b>
            <small>{t.comparisonHint}</small>
            <LocalForm className={css.filterLine} submit={() => submit({ column, key })}>
                <FieldSelect
                    fields={fields}
                    title={t.field}
                    value={column}
                    onChange={(value) => {
                        setColumn(value);
                        submit(undefined);
                    }}
                />
                <Input
                    className={css.control}
                    required
                    value={key}
                    maxLength={4096}
                    aria-label={t.filterValue}
                    placeholder={t.filterValue}
                    onChange={(e) => {
                        setKey(e.target.value);
                        submit(undefined);
                    }}
                />
                <Button variant="primary" size="sm" type="submit" className={css.button} disabled={result.isFetching}>
                    {t.compareRecord}
                </Button>
            </LocalForm>
            {result.isError && <span role="alert">{result.error.message === 'AMBIGUOUS_KEY' ? t.keyMismatch : t.failed}</span>}
            {result.data && (
                <table className={css.differences}>
                    <thead>
                        <tr>
                            <th>{t.field}</th>
                            <th>v{from.version}</th>
                            <th>v{to.version}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {fields.map((f) => {
                            const [a, b] = result.data.map((row) => row[f.name]);
                            return (
                                <tr key={f.name}>
                                    <td>
                                        {f.name} {a !== b && <span className={css.badge}>{t.changed}</span>}
                                    </td>
                                    <td>{JSON.stringify(a)}</td>
                                    <td>{JSON.stringify(b)}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}
        </div>
    );
}
