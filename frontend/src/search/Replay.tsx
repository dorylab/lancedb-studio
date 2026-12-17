import { Button, Select, Loading } from '@getdory/app-ui';
import { useEffect, useRef, useState } from 'react';
import type { Dataset, Query } from '../types';
import { Dialog } from '../Controls';
import css from '../Studio.module.css';
export function Replay({
    dataset,
    query,
    replay,
    close,
}: {
    dataset: Dataset;
    query: Query;
    replay: (input: Query) => void;
    close: () => void;
}) {
    const { app, t, snapshot, table } = dataset;
    const versions = snapshot.versions.filter((v) => v.version !== query.version);
    const [version, set] = useState(versions[0]?.version);
    const [state, setState] = useState<'loading' | 'error'>();
    const request = useRef<AbortController | undefined>(undefined);
    useEffect(() => () => request.current?.abort(), []);
    async function start() {
        const controller = new AbortController();
        request.current = controller;
        const { signal } = controller;
        setState('loading');
        try {
            const target = await app.backend.invoke('describeSnapshot', { table, version }, { signal });
            const required = [...query.columns, query.vectorColumn, query.textColumn, ...(query.filter ?? []).map((f) => f.column)];
            if (required.some((name) => name && !target.fields.some((f) => f.name === name))) throw Error('MISSING_FIELD');
            const next = { ...query, version };
            if (
                next.textColumn &&
                !target.indexes.some((i) => i.columns.includes(next.textColumn!) && /fts|inverted|full.?text/i.test(i.type))
            )
                throw Error('MISSING_INDEX');
            if (query.rowId && query.vectorColumn) {
                // A row ID is meaningful only in the original snapshot.
                const original = await app.backend.invoke(
                    'readRow',
                    { table, version: query.version, rowId: query.rowId, columns: [query.vectorColumn] },
                    { signal },
                );
                const values = original[query.vectorColumn];
                if (!Array.isArray(values) || !values.every(Number.isFinite)) throw Error('INVALID_VECTOR');
                next.vector = values;
            }
            delete next.rowId;
            if (next.vector && target.fields.find((f) => f.name === next.vectorColumn)?.dimensions !== next.vector.length)
                throw Error('DIMENSION_MISMATCH');
            if (!signal.aborted) replay(next);
        } catch {
            if (!signal.aborted) setState('error');
        }
    }
    return (
        <Dialog t={t} close={close} title={t.replay}>
            <label className={css.label}>
                {t.version}
                <Select disabled={state === 'loading'} value={version} onValueChange={(choice) => set(Number(choice))}>
                    {versions.map((v) => (
                        <option value={v.version} key={v.version}>
                            v{v.version}{' '}
                            {snapshot.tags
                                .filter((tag) => tag.version === v.version)
                                .map((tag) => tag.name)
                                .join(', ')}
                        </option>
                    ))}
                </Select>
            </label>
            {query.rowId && <small>{t.replayHint}</small>}
            {dataset.selected.length > 0 && <small>{t.saveFirst}</small>}
            {state === 'error' && <small role="alert">{t.replayFailed}</small>}
            <div className={css.end}>
                <Button variant="ghost" size="sm" className={css.button} onClick={close}>
                    {t.cancel}
                </Button>
                <Button variant="primary" size="sm" className={css.button} disabled={!version || state === 'loading'} onClick={start}>
                    {state === 'loading' ? <Loading inline>{t.loading}</Loading> : t.rerun}
                </Button>
            </div>
        </Dialog>
    );
}
