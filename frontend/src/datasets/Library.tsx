import { Button, Input, Select, Textarea, Loading } from '@getdory/app-ui';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, ListChecks, ScanSearch, Trash2 } from 'lucide-react';
import { LocalForm, CopyText, Dialog, FieldList } from '../Controls';
import { scalar, type Dataset, type Item, type Props, type Query } from '../types';
import { Status } from '../Status';
import css from '../Studio.module.css';
import { downloadFile } from '../sql/download';

export function Library({
    app,
    table,
    t,
    open,
    close,
    canDelete,
}: { open: (item: Item) => void; close: () => void; canDelete: boolean } & Props) {
    const [confirm, setConfirm] = useState('');
    const list = useQuery({
        queryKey: ['saved', table],
        queryFn: ({ signal }) => app.backend.invoke('listSaved', { table }, { signal }),
        gcTime: 0,
    });
    const remove = useMutation({
        mutationFn: (id: string) => app.backend.invoke('deleteItem', { id }),
        onSuccess: () => {
            setConfirm('');
            void list.refetch();
        },
    });
    return (
        <Dialog t={t} title={t.saved} close={close}>
            {list.isError ? (
                <Status t={t} onRetry={list.refetch} />
            ) : list.isPending ? (
                <Status t={t} loading />
            ) : !list.data.length ? (
                <Status t={t} message={t.savedEmpty} />
            ) : (
                list.data.map((item) => (
                    <div className={css.savedRow} key={item.id}>
                        <Button variant="ghost" size="plain" className={css.savedName} onClick={() => open(item)}>
                            {item.search || item.experiment ? <ScanSearch /> : <ListChecks />}
                            <span className={css.cut}>{item.name}</span>
                            <small>
                                v{item.version} ·{' '}
                                {item.experiment ? t.experiment : item.search ? t.retrieve : t.quantity(item.rowIds?.length ?? 0, 'rows')}
                            </small>
                        </Button>
                        {canDelete &&
                            (confirm !== item.id ? (
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className={css.icon}
                                    aria-label={t.deleteItem + ' ' + item.name}
                                    onClick={() => setConfirm(item.id)}
                                >
                                    <Trash2 />
                                </Button>
                            ) : (
                                <>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className={css.button}
                                        disabled={remove.isPending}
                                        onClick={() => remove.mutate(item.id)}
                                    >
                                        {t.deleteItem}
                                    </Button>
                                    <Button variant="ghost" size="sm" className={css.button} onClick={() => setConfirm('')}>
                                        {t.cancel}
                                    </Button>
                                </>
                            ))}
                    </div>
                ))
            )}
            {remove.isError && <span role="alert">{t.saveFailed}</span>}
        </Dialog>
    );
}

export function SaveDialog({
    dataset,
    query,
    close,
    experiment,
    hash,
}: {
    dataset: Dataset;
    query?: Query;
    close: () => void;
    experiment?: Item['experiment'];
    hash?: () => Promise<string | undefined>;
}) {
    const [includeText, setIncludeText] = useState(false);
    const { app, table, t, snapshot, selected, filters } = dataset;
    const [name, setName] = useState('');
    const client = useQueryClient();
    const save = useMutation({
        mutationFn: async (item: Item) => {
            if (item.experiment) item.experiment.queryHash = await hash?.();
            return app.backend.invoke('saveItem', { item });
        },
        onSuccess: () => {
            void client.invalidateQueries({ queryKey: ['saved', table] });
            close();
        },
    });
    return (
        <Dialog t={t} title={experiment ? t.saveExperiment : query ? t.saveQuery : t.saveSelection} close={close}>
            <LocalForm
                className={css.stack}
                submit={() => {
                    const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, '0')).join('');
                    const item: Item = {
                        table,
                        version: snapshot.version,
                        name: name.trim(),
                        id,
                        ...(experiment
                            ? { kind: 'experiment', experiment: { ...experiment, text: includeText ? experiment.text : undefined } }
                            : query
                              ? { kind: 'search', search: query }
                              : { kind: 'selection', rowIds: selected, filter: filters }),
                    };
                    save.mutate(item);
                }}
            >
                <label className={css.label}>
                    {t.name}
                    <Input className={css.control} required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
                </label>
                <small>
                    {table} · v{snapshot.version} ·{' '}
                    {experiment
                        ? t.experiment + ' × ' + experiment.groups.length
                        : query
                          ? query.mode + ' · Top ' + query.limit
                          : t.quantity(selected.length, 'rows')}
                </small>
                {experiment?.text && (
                    <label className={css.check}>
                        <Input type="checkbox" checked={includeText} onChange={(e) => setIncludeText(e.target.checked)} />
                        {t.saveText}
                    </label>
                )}
                {experiment?.source === 'raw' && <small>{t.rawHint}</small>}
                <small>{t.savedLimit}</small>
                {save.isError && <span role="alert">{t.saveFailed}</span>}
                <div className={css.end}>
                    <Button variant="ghost" size="sm" className={css.button} type="button" onClick={close}>
                        {t.cancel}
                    </Button>
                    <Button variant="primary" size="sm" type="submit" className={css.button} disabled={save.isPending || !name.trim()}>
                        {t.save}
                    </Button>
                </div>
            </LocalForm>
        </Dialog>
    );
}

export function csvField(value: unknown) {
    // Do not let spreadsheet readers interpret string values as formulas.
    const text = String(value ?? '');
    const escaped = typeof value === 'string' && /^[\s\u0000]*[=+@-]/.test(text) ? "'" + text : text;
    return '"' + escaped.replaceAll('"', '""') + '"';
}

export async function exportSelection(
    { app, table, snapshot, filters, selected }: Dataset,
    format: string,
    columns: string[],
    signal: AbortSignal,
) {
    const version = snapshot.version;
    if (format === 'json') return JSON.stringify({ table, version, filter: filters, rowIds: selected }, null, 2);
    const lines = format === 'csv' ? [columns.map(csvField).join(',')] : [];
    const encoder = new TextEncoder();
    let n = 0,
        size = 0;
    while (n < selected.length) {
        signal.throwIfAborted();
        const page = await app.backend.invoke(
            'exportRows',
            { table, version, rowIds: selected, columns, offset: n, limit: 200 },
            { signal },
        );
        if (!page.rows.length) throw Error('EMPTY_EXPORT');
        for (const { rowId, row } of page.rows) {
            if (rowId !== selected[n++]) throw Error('INVALID_SELECTION');
            const line = format === 'csv' ? columns.map((c) => csvField(row[c])).join(',') : JSON.stringify(row);
            size += encoder.encode(JSON.stringify(line)).length + 4;
            if (size > 4 * 1024 * 1024 - 4096) throw Error('EXPORT_TOO_LARGE');
            lines.push(line);
        }
    }
    return lines.join(format === 'csv' ? '\r\n' : '\n') + '\n';
}

export function ExportDialog({
    dataset,
    download,
    canExport,
    close,
}: {
    dataset: Dataset;
    download: boolean;
    canExport: boolean;
    close: () => void;
}) {
    const { app, table, snapshot, t, selected } = dataset;
    const fields = snapshot.fields.filter(
        (f) => scalar(f) && /^(U?Int|Float|Bool|(?:Large)?Utf8|Date|Timestamp<(?:SECOND|MILLISECOND))/i.test(f.type),
    );
    const [format, setFormat] = useState('json');
    const [columns, setColumns] = useState(fields.filter((f) => dataset.columns.includes(f.name)).map((f) => f.name));
    const controller = useRef<AbortController | undefined>(undefined);
    useEffect(() => () => controller.current?.abort(), []);
    const task = useMutation({
        mutationFn: async () => {
            controller.current = new AbortController();
            const content = await exportSelection(dataset, format, columns, controller.current.signal);
            controller.current.signal.throwIfAborted();
            const filename = 'review-' + table.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60) + '-v' + snapshot.version + '.' + format;
            if (download) await downloadFile(app, filename, content);
            return content;
        },
        onSuccess: () => {
            if (download) close();
        },
    });
    return (
        <Dialog t={t} title={t.export + ' · ' + t.quantity(selected.length, 'rows')} close={close}>
            <label className={css.label}>
                {t.format}
                <Select
                    value={format}
                    disabled={task.isPending}
                    onValueChange={(choice) => {
                        task.reset();
                        setFormat(choice);
                    }}
                >
                    <option value="json">JSON · {t.exportManifest}</option>
                    <option value="csv" disabled={!canExport || !fields.length}>
                        CSV · {t.exportFields}
                    </option>
                    <option value="jsonl" disabled={!canExport || !fields.length}>
                        JSONL · {t.exportFields}
                    </option>
                </Select>
            </label>
            {format !== 'json' && (
                <FieldList
                    t={t}
                    fields={fields}
                    columns={columns}
                    set={(next) => {
                        if (!task.isPending) {
                            task.reset();
                            setColumns(next);
                        }
                    }}
                />
            )}
            {task.isError && <small role="alert">{t.exportFailed}</small>}
            {task.data && !download && (
                <>
                    <div className={css.line}>
                        <small>{t.copyHint}</small>
                        <CopyText t={t} text={task.data} />
                    </div>
                    <Textarea rows={8} aria-label={t.export} readOnly value={task.data} onFocus={(e) => e.target.select()} />
                </>
            )}
            <div className={css.end}>
                <Button variant="ghost" size="sm" className={css.button} onClick={close}>
                    {t.cancel}
                </Button>
                <Button
                    variant="primary"
                    size="sm"
                    className={css.button}
                    disabled={task.isPending || (format !== 'json' && !columns.length)}
                    onClick={() => task.mutate()}
                >
                    <Download />
                    {task.isPending ? <Loading inline>{t.loading}</Loading> : download ? t.download : t.preview}
                </Button>
            </div>
        </Dialog>
    );
}
