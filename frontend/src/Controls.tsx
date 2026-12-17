import { Dialog as DoryDialog, Button, Input, Select, Textarea } from '@getdory/app-ui';
import { useEffect, useState, type ReactNode } from 'react';
import { Check, Copy, Plus, X } from 'lucide-react';
import css from './Studio.module.css';
import { isImageField, scalar, type Field, type Filters, type Mapping } from './types';
import type { Strings } from './i18n/strings';

export function Dialog({ title, close, t, children }: { title: string; close: () => void; t: Strings; children: ReactNode }) {
    return (
        <DoryDialog title={title} onClose={close} closeLabel={t.close} className={css.dialog}>
            {children}
        </DoryDialog>
    );
}

export function CopyText({ text, t }: { text: string; t: Strings }) {
    const [status, set] = useState<'copied' | 'manual'>();
    async function copy() {
        try {
            await navigator.clipboard.writeText(text);
            set('copied');
        } catch {
            set('manual');
        }
    }
    useEffect(() => {
        if (status === 'copied') {
            const timer = setTimeout(() => set(undefined), 1600);
            return () => clearTimeout(timer);
        }
    }, [status]);
    return (
        <>
            <Button
                variant="ghost"
                size="icon"
                type="button"
                className={css.icon}
                aria-label={status === 'copied' ? t.copied : t.copy}
                title={status === 'copied' ? t.copied : t.copy}
                onClick={copy}
            >
                {status === 'copied' ? <Check /> : <Copy />}
            </Button>
            {status === 'manual' && (
                <Dialog title={t.copy} t={t} close={() => set(undefined)}>
                    <small>{t.copyHint}</small>
                    <Textarea
                        rows={8}
                        ref={(node) => {
                            if (node) node.select();
                        }}
                        onFocus={(e) => e.target.select()}
                        aria-label={t.copy}
                        readOnly
                        value={text}
                    />
                </Dialog>
            )}
        </>
    );
}

export function FieldSelect({
    fields,
    title,
    value,
    onChange,
    optional = false,
}: {
    fields: Field[];
    title: string;
    value?: string;
    onChange: (next: string) => void;
    optional?: boolean;
}) {
    return (
        <Select aria-label={title} value={value ?? ''} onValueChange={(choice) => onChange(choice)}>
            {optional && <option value="">—</option>}
            {fields.map((f) => (
                <option key={f.name} value={f.name}>
                    {f.name}
                    {f.kind === 'vector' && f.dimensions ? ' · ' + f.dimensions + 'd' : ''}
                </option>
            ))}
        </Select>
    );
}

export function FieldList({ fields, t, columns, set }: { fields: Field[]; t: Strings; columns: string[]; set: (next: string[]) => void }) {
    return (
        <>
            <div className={css.line}>
                <b>
                    {t.columns} · {t.number(columns.length)} / {t.number(fields.length)}
                </b>
                <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    className={css.button}
                    onClick={() => set(fields.slice(0, 512).map((f) => f.name))}
                >
                    {t.all}
                </Button>
                <Button variant="ghost" size="sm" type="button" className={css.button} onClick={() => set([])}>
                    {t.clear}
                </Button>
            </div>
            <div className={css.fieldList}>
                {fields.map((f) => (
                    <label key={f.name}>
                        <Input
                            type="checkbox"
                            checked={columns.includes(f.name)}
                            disabled={columns.length >= 512 && !columns.includes(f.name)}
                            onChange={(e) =>
                                set(
                                    fields
                                        .map((f) => f.name)
                                        .filter((name) => (name === f.name ? e.target.checked : columns.includes(name))),
                                )
                            }
                        />
                        <span className={css.cut} title={f.name}>
                            {f.name}
                        </span>
                        <small>{f.type}</small>
                    </label>
                ))}
            </div>
        </>
    );
}

export function ColumnDialog({
    fields,
    t,
    mapping,
    columns,
    apply,
    close,
}: {
    fields: Field[];
    t: Strings;
    mapping: Mapping;
    columns: string[];
    apply: (columns: string[], mapping: Mapping) => void;
    close: () => void;
}) {
    const [cols, set] = useState(columns);
    const [map, setMap] = useState(mapping);
    function mapped(key: keyof Mapping, title: string, choices: Field[]) {
        return (
            choices.length > 0 && (
                <label className={css.label}>
                    {title}
                    <FieldSelect fields={choices} title={title} value={map[key]} onChange={(value) => setMap({ ...map, [key]: value })} />
                </label>
            )
        );
    }
    return (
        <Dialog title={t.columns} t={t} close={close}>
            <div className={css.line}>
                {mapped('image', t.imageColumn, fields.filter(isImageField))}
                {mapped('title', t.titleColumn, fields.filter(scalar))}
                {mapped(
                    'vector',
                    t.vectorColumn,
                    fields.filter((f) => f.kind === 'vector'),
                )}
            </div>
            <FieldList fields={fields} t={t} columns={cols} set={set} />
            <div className={css.end}>
                <Button variant="ghost" size="sm" className={css.button} onClick={close}>
                    {t.cancel}
                </Button>
                <Button variant="primary" size="sm" className={css.button} disabled={!cols.length} onClick={() => apply(cols, map)}>
                    {t.apply}
                </Button>
            </div>
        </Dialog>
    );
}

const ops = { eq: '=', ne: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤', contains: '', isNull: 'IS NULL', notNull: 'IS NOT NULL' };
export function conditionLabel(filter: Filters[number], t: Strings) {
    return [filter.column, ops[filter.op] || t.contains, filter.value].join(' ').trim();
}
export function FilterEditor({
    fields,
    filters,
    change,
    t,
}: {
    fields: Field[];
    filters: Filters;
    change: (values: Filters) => void;
    t: Strings;
}) {
    const choices = fields.filter(scalar);
    function update(i: number, patch: Partial<Filters[number]>) {
        change(filters.map((f, index) => (index === i ? { ...f, ...patch } : f)));
    }
    return (
        <>
            {filters.map((f, i) => (
                <div className={css.filterLine} key={i}>
                    {i > 0 && (
                        <Select
                            value={f.join ?? 'and'}
                            aria-label={t.and}
                            onValueChange={(choice) => update(i, { join: choice === 'or' ? 'or' : 'and' })}
                        >
                            <option value="and">AND</option>
                            <option value="or">OR</option>
                        </Select>
                    )}
                    <FieldSelect title={t.field} fields={choices} value={f.column} onChange={(column) => update(i, { column })} />
                    <Select
                        aria-label={t.condition}
                        value={f.op}
                        onValueChange={(choice) => update(i, { op: choice as Filters[number]['op'], value: undefined })}
                    >
                        {Object.entries(ops).map(([value, txt]) => (
                            <option key={value} value={value}>
                                {txt || t.contains}
                            </option>
                        ))}
                    </Select>
                    {f.op !== 'isNull' && f.op !== 'notNull' && (
                        <Input
                            className={css.control}
                            maxLength={4096}
                            aria-label={t.filterValue}
                            placeholder={t.filterValue}
                            required
                            value={f.value ?? ''}
                            onChange={(e) => update(i, { value: e.target.value })}
                        />
                    )}
                    <Button
                        variant="ghost"
                        size="icon"
                        type="button"
                        className={css.icon}
                        aria-label={t.removeFilter}
                        onClick={() => change(filters.filter((_, j) => i !== j))}
                    >
                        <X />
                    </Button>
                </div>
            ))}
            <Button
                variant="ghost"
                size="sm"
                type="button"
                className={css.button}
                disabled={filters.length >= 16 || !choices.length}
                onClick={() => change([...filters, { column: choices[0].name, op: 'eq' }])}
            >
                <Plus />
                {t.addFilter}
            </Button>
        </>
    );
}
export function FilterDialog({
    fields,
    t,
    filters,
    apply,
    close,
}: {
    fields: Field[];
    t: Strings;
    filters: Filters;
    apply: (filters: Filters) => void;
    close: () => void;
}) {
    const [draft, set] = useState<Filters>(
        filters.length ? filters : fields.some(scalar) ? [{ column: fields.find(scalar)!.name, op: 'eq' }] : [],
    );
    return (
        <Dialog title={t.filters} close={close} t={t}>
            <LocalForm
                className={css.stack}
                submit={() => {
                    apply(draft);
                }}
            >
                <FilterEditor fields={fields} t={t} filters={draft} change={set} />
                <div className={css.end}>
                    <Button variant="ghost" size="sm" type="button" className={css.button} onClick={() => apply([])}>
                        {t.clear}
                    </Button>
                    <Button variant="primary" size="sm" type="submit" className={css.button}>
                        {t.apply}
                    </Button>
                </div>
            </LocalForm>
        </Dialog>
    );
}

// Dory intentionally omits allow-forms. Handle the activation of the submit
// button locally, including the click generated by Enter in a text field.
export function LocalForm({ className, submit, children }: { className: string; submit: () => void; children: ReactNode }) {
    return (
        <form
            className={className}
            onSubmit={(event) => event.preventDefault()}
            onClick={(event) => {
                const button = (event.target as Element).closest('button');
                if (button?.type !== 'submit' || button.disabled) return;
                event.preventDefault();
                if (event.currentTarget.reportValidity()) submit();
            }}
        >
            {children}
        </form>
    );
}
