import { Button, Input, Select, ModelSelect, Textarea, Loading } from '@getdory/app-ui';
import { ChevronDown, RefreshCcw, Settings } from 'lucide-react';
import { useState } from 'react';
import { FieldSelect, FilterEditor } from '../Controls';
import { defaultMetric, type Dataset } from '../types';
import { candidateCount, documentField, indexedText, modelFor, type Group, type Model, type Source } from './experiment';
import css from '../Studio.module.css';
import styles from './Search.module.css';

export function QueryBar({
    dataset,
    source,
    change,
    groups,
    disabled,
}: {
    dataset: Dataset;
    source: Source;
    change: (patch: Partial<Source>) => void;
    groups: Group[];
    disabled: boolean;
}) {
    const { t } = dataset;
    const vector = groups.some((g) => g.mode !== 'fts');
    const query = source.source === 'text' || groups.some((g) => g.mode !== 'vector' || g.reranker);
    return (
        <div className={styles.source}>
            {vector && (
                <Select
                    aria-label={t.source}
                    value={source.source}
                    onValueChange={(choice) => change({ source: choice as Source['source'] })}
                    disabled={disabled}
                >
                    <option value="text">{t.queryText}</option>
                    <option value="raw">{t.rawVector}</option>
                    <option value="row">{t.fromRecord}</option>
                </Select>
            )}
            {vector && source.source === 'row' && (
                <Input
                    aria-label="_rowid"
                    placeholder="_rowid"
                    inputMode="numeric"
                    maxLength={20}
                    value={source.rowId}
                    disabled={disabled}
                    onChange={(e) => change({ rowId: e.target.value })}
                />
            )}
            {vector && source.source === 'raw' && (
                <Textarea
                    rows={1}
                    disabled={disabled}
                    placeholder="[0.23, 0.67, …]"
                    aria-label={t.pasted}
                    value={source.raw}
                    onChange={(e) => change({ raw: e.target.value })}
                />
            )}
            {query && (
                <Input
                    type="search"
                    disabled={disabled}
                    placeholder={t.queryText}
                    aria-label={t.queryText}
                    maxLength={8192}
                    value={source.text}
                    onChange={(e) => change({ text: e.target.value })}
                />
            )}
        </div>
    );
}

export type Catalog = { models: Model[]; fetching: boolean; refresh: () => void; enabled: boolean };
function ModelSetup({ dataset, catalog }: { dataset: Dataset; catalog: Catalog }) {
    const { app, t } = dataset;
    const [error, setError] = useState(false);
    if (!catalog.enabled) return <small>{t.unavailableAction}</small>;
    return (
        <div className={css.line}>
            <Button
                size="xs"
                variant="ghost"
                onClick={async () => {
                    setError(false);
                    try {
                        await app.ai.openSettings();
                    } catch {
                        setError(true);
                    }
                }}
            >
                <Settings />
                {t.aiSettings}
            </Button>
            <Button
                size="icon"
                variant="ghost"
                title={t.refreshModels}
                aria-label={t.refreshModels}
                onClick={catalog.refresh}
                disabled={catalog.fetching}
            >
                {catalog.fetching ? <Loading inline>{t.loading}</Loading> : <RefreshCcw />}
            </Button>
            {error && <small role="alert">{t.unavailableAction}</small>}
        </div>
    );
}

export function Config({
    dataset,
    group: g,
    source,
    change,
    catalog,
    disabled,
    problem,
}: {
    dataset: Dataset;
    group: Group;
    source: Source;
    change: (patch: Partial<Group>) => void;
    catalog: Catalog;
    disabled: boolean;
    problem?: string;
}) {
    const { snapshot, t } = dataset;
    const { models } = catalog;
    const vectors = snapshot.fields.filter((f) => f.kind === 'vector');
    const texts = indexedText(snapshot);
    const fields = snapshot.fields.filter(documentField);
    const vector = g.mode !== 'fts';
    const column = vectors.find((f) => f.name === g.vectorColumn);
    const embedding = vector && source.source === 'text';
    const model = modelFor(g, models, column);
    const rankers = models.filter((m) => m.purpose === 'rerank');
    const defaultRanker = rankers.find((m) => m.isDefault) ?? rankers[0];
    function selectRanker(r?: Model) {
        change({
            reranker: r?.id,
            rerankerRevision: r?.revision,
            fields: g.fields ?? [fields.find((f) => f.name === g.textColumn) ?? fields[0]].filter(Boolean).map((f) => f.name),
        });
    }
    return (
        <fieldset className={css.stack} disabled={disabled}>
            <label className={css.label}>
                {t.mode}
                <Select
                    aria-label={t.mode}
                    value={g.mode}
                    onValueChange={(choice) => change({ mode: choice as Group['mode'], compare: choice === 'vector' && g.compare })}
                >
                    <option value="vector" disabled={!vectors.length}>
                        {t.vector}
                    </option>
                    <option value="fts" disabled={!texts.length}>
                        {t.fts}
                    </option>
                    <option value="hybrid" disabled={!vectors.length || !texts.length}>
                        {t.hybrid} · RRF
                    </option>
                </Select>
            </label>
            {!texts.length && <small>{t.needsFts}</small>}
            {g.mode !== 'vector' && (
                <label className={css.label}>
                    {t.textColumn}
                    <FieldSelect
                        title={t.textColumn}
                        value={g.textColumn}
                        fields={texts}
                        onChange={(textColumn) => change({ textColumn })}
                    />
                </label>
            )}
            {vector && (
                <label className={css.label}>
                    {t.vectorColumn}
                    <FieldSelect
                        title={t.vectorColumn}
                        fields={vectors}
                        value={g.vectorColumn}
                        onChange={(vectorColumn) =>
                            change({
                                vectorColumn,
                                metric: defaultMetric(snapshot, vectorColumn),
                                confirmed: false,
                                embedding: undefined,
                                embeddingRevision: undefined,
                            })
                        }
                    />
                </label>
            )}
            {embedding && (
                <>
                    <label className={css.label}>
                        {t.embeddingModel}
                        <ModelSelect
                            aria-label={t.embeddingModel}
                            models={models}
                            purpose="embedding"
                            dimensions={column?.dimensions}
                            value={model?.id ?? ''}
                            placeholder={model ? undefined : t.modelMissing}
                            onValueChange={(embedding) =>
                                change({ embedding, embeddingRevision: models.find((m) => m.id === embedding)?.revision, confirmed: false })
                            }
                        />
                        {column?.embeddingModel && <small>{column.embeddingModel}</small>}
                    </label>
                    {model && !column?.embeddingModel && (
                        <label className={css.check}>
                            <Input
                                type="checkbox"
                                checked={!!g.confirmed}
                                onChange={(e) =>
                                    change({ embedding: model.id, embeddingRevision: model.revision, confirmed: e.target.checked })
                                }
                            />
                            {t.confirmModel}
                        </label>
                    )}
                    <ModelSetup dataset={dataset} catalog={catalog} />
                </>
            )}
            <div className={css.line}>
                {vector && (
                    <label className={css.label}>
                        {t.metric}
                        <Select
                            aria-label={t.metric}
                            value={g.metric}
                            onValueChange={(metric) => change({ metric: metric as Group['metric'] })}
                        >
                            <option value="l2">L2²</option>
                            <option value="cosine">Cosine</option>
                            <option value="dot">Dot</option>
                        </Select>
                    </label>
                )}
                <label className={css.label}>
                    Top K
                    <Input
                        type="number"
                        min={1}
                        max={200}
                        value={g.limit || ''}
                        onChange={(e) => change({ limit: Number(e.target.value) })}
                    />
                </label>
            </div>
            <section className={css.filterBlock}>
                <b>{t.filters}</b>
                <FilterEditor fields={snapshot.fields} filters={g.filter ?? []} t={t} change={(filter) => change({ filter })} />
            </section>
            <section className={css.filterBlock}>
                <label className={css.check}>
                    <Input
                        type="checkbox"
                        checked={!!g.reranker}
                        disabled={!g.reranker && (!defaultRanker || !fields.length)}
                        onChange={(e) => selectRanker(e.target.checked ? defaultRanker : undefined)}
                    />
                    <b>{t.reranker}</b>
                    {!g.reranker && <small>{t.disabled}</small>}
                </label>
                {g.reranker && (
                    <>
                        <ModelSelect
                            aria-label={t.reranker}
                            models={rankers}
                            value={rankers.some((m) => m.id === g.reranker && m.revision === g.rerankerRevision) ? g.reranker : ''}
                            placeholder={t.modelMissing}
                            onValueChange={(id) => selectRanker(rankers.find((m) => m.id === id))}
                        />
                        <label className={css.label}>
                            Candidate K
                            <Input
                                type="number"
                                min={g.limit}
                                max={200}
                                value={candidateCount(g) || ''}
                                onChange={(e) => change({ candidateK: Number(e.target.value) })}
                            />
                        </label>
                        <b>{t.documentFields}</b>
                        <div className={css.fieldList}>
                            {fields.map((field) => {
                                const names = g.fields ?? [];
                                const checked = names.includes(field.name);
                                return (
                                    <label key={field.name}>
                                        <Input
                                            type="checkbox"
                                            disabled={names.length >= 8 && !checked}
                                            checked={checked}
                                            onChange={(e) =>
                                                change({
                                                    fields: e.target.checked
                                                        ? [...names, field.name]
                                                        : names.filter((f) => f !== field.name),
                                                })
                                            }
                                        />
                                        <span className={css.cut}>{field.name}</span>
                                    </label>
                                );
                            })}
                        </div>
                    </>
                )}
                {!embedding && <ModelSetup dataset={dataset} catalog={catalog} />}
            </section>
            {vector && (
                <>
                    <details className={css.advanced}>
                        <summary>
                            {t.advanced}
                            <ChevronDown />
                        </summary>
                        <Select
                            aria-label={t.filters}
                            value={g.postfilter ? 'post' : 'pre'}
                            onValueChange={(value) => change({ postfilter: value === 'post' })}
                        >
                            <option value="pre">{t.prefilter}</option>
                            <option value="post">{t.postfilter}</option>
                        </Select>
                        <div className={css.line}>
                            {(['nprobes', 'refineFactor'] as const).map((key) => (
                                <label key={key} className={css.label}>
                                    {key}
                                    <Input
                                        type="number"
                                        min={1}
                                        max={key === 'nprobes' ? 65536 : 100}
                                        placeholder={t.auto}
                                        disabled={g.exact}
                                        value={g[key] ?? ''}
                                        onChange={(e) => change({ [key]: e.target.value ? Number(e.target.value) : undefined })}
                                    />
                                </label>
                            ))}
                        </div>
                    </details>
                    <label className={css.check}>
                        <Input type="checkbox" checked={!!g.exact} onChange={(e) => change({ exact: e.target.checked, compare: false })} />
                        {t.exact}
                    </label>
                    {g.mode === 'vector' && (
                        <label className={css.check}>
                            <Input
                                type="checkbox"
                                checked={!!g.compare}
                                onChange={(e) => change({ compare: e.target.checked, exact: false })}
                            />
                            {t.compareExact}
                        </label>
                    )}
                    {(g.compare || g.exact) && <small>{t.compareCost}</small>}
                </>
            )}
            {problem && <small role="status">{problem}</small>}
        </fieldset>
    );
}
