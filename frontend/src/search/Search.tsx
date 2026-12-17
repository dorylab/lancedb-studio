import { Button, Select, useDoryContext } from '@getdory/app-ui';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, BookmarkPlus, ChevronDown, Copy, History, Play, Plus, Square, Star, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Dataset, Item, Query } from '../types';
import { Dialog } from '../Controls';
import { SaveDialog } from '../datasets/Library';
import { Status } from '../Status';
import { Config, QueryBar } from './Config';
import { batch, type Execution } from './execute';
import {
    annRecall,
    initialGroup,
    overlap,
    quality,
    queryHash,
    validate,
    withModel,
    type Experiment,
    type Group,
    type Outcome,
    type Source,
} from './experiment';
import { Replay } from './Replay';
import { Results } from './Results';
import css from '../Studio.module.css';
import styles from './Search.module.css';
export { compareResults, parseVector, searchProjection } from './experiment';

export type SearchRun = { query: Query; compare: boolean };
type Props = {
    dataset: Dataset;
    run?: SearchRun;
    saved?: Experiment;
    replay: (query: Query) => void;
    open: (item: Item) => void;
    back?: () => void;
    save?: (input: Query) => void;
};
type Slot = Execution & { group: Group; busy?: boolean; collapsed?: boolean; serial?: number; previous?: Outcome };
function querySource(run?: SearchRun, saved?: Experiment): Source {
    const query = run?.query;
    return {
        source: saved?.source ?? (query?.rowId ? 'row' : query?.vector ? 'raw' : 'text'),
        text: saved?.text ?? query?.text ?? '',
        rowId: saved?.rowId ?? query?.rowId ?? '',
        raw: query?.vector ? JSON.stringify(query.vector) : '',
    };
}
const letter = (index: number) => String.fromCharCode(65 + index);

export function Search({ dataset, run, saved, save, back, replay, open }: Props) {
    const { t, table, snapshot, app } = dataset;
    const { backend, connectionId } = useDoryContext();
    const enabled = !!backend?.methods.includes('listModels') && !!backend.ai?.includes('ai.models.read');
    const list = useQuery({
        queryKey: ['retrievalModels', connectionId],
        queryFn: ({ signal }) => app.backend.invoke('listModels', {}, { signal }),
        enabled,
        retry: false,
        gcTime: 0,
    });
    const models = (list.data ?? []).filter((m) =>
        m.purpose === 'embedding'
            ? backend?.ai?.includes('ai.embed') && backend.methods.includes('embedQuery')
            : backend?.ai?.includes('ai.rerank') && backend.methods.includes('rerankRows'),
    );
    const catalog = { models, fetching: list.isFetching, refresh: () => void list.refetch(), enabled };
    const [source, setSource] = useState(() => querySource(run, saved));
    const [slots, setSlots] = useState<Slot[]>(() =>
        (saved?.groups ?? [initialGroup(dataset, run?.query, run?.compare)]).map((group) => ({ group })),
    );
    const [baseline, setBaseline] = useState(saved?.baseline ?? 0);
    const [labels, setLabels] = useState<Experiment['labels']>({});
    const [dialog, setDialog] = useState<'save' | 'replay'>();
    const [target, setTarget] = useState(snapshot.versions.find((v) => v.version !== snapshot.version)?.version);
    const requests = useRef(new Map<number, AbortController>());
    const revision = useRef(0);
    const restoring = useRef(saved);
    const multi = slots.length > 1;
    const busy = slots.some((s) => s.busy);
    const issues = slots.map(({ group }) => validate(group, source, snapshot, models));
    const current = slots.map((s) => s.outcome).filter((s): s is Outcome => !!s);
    const assessment = quality(
        current.map((o) => o.final),
        labels,
    );
    const reference = slots[baseline].outcome;
    const summaries = slots.map(({ group, outcome: o }, i) => {
        if (!o) return group.summary;
        const summary: Record<string, number> = { ...o.times, limit: group.limit, ...assessment.forResult(o.final, group.limit) };
        const recall = annRecall(o);
        if (recall !== undefined) summary.recall = recall;
        if (reference && i !== baseline) {
            summary.k = Math.min(group.limit, slots[baseline].group.limit);
            summary.overlap = overlap(o.final, reference.final, summary.k);
        }
        return summary;
    });
    function update(i: number, patch: Partial<Slot>) {
        setSlots((prev) => prev.map((s, index) => (i === index ? { ...s, ...patch } : s)));
    }
    function mark(rowId: string, grade: number) {
        setLabels((prev) => {
            const next = { ...prev };
            if (next[rowId] === grade) delete next[rowId];
            else next[rowId] = grade;
            return next;
        });
    }
    function cancel(i: number) {
        requests.current.get(i)?.abort();
        requests.current.delete(i);
        update(i, { busy: false, collapsed: false });
    }
    function launch(indices: number[]) {
        const todo = indices
            .filter((i) => !issues[i] && !requests.current.has(i))
            .map((i) => {
                const controller = new AbortController();
                requests.current.set(i, controller);
                const group = withModel(slots[i].group, models, snapshot, source);
                const serial = ++revision.current;
                update(i, {
                    group: { ...group, summary: undefined },
                    busy: true,
                    failure: undefined,
                    previous: slots[i].outcome ?? slots[i].previous,
                    outcome: undefined,
                    collapsed: true,
                    serial,
                });
                return { i, group, signal: controller.signal, serial };
            });
        if (!todo.length) return;
        const stored = restoring.current;
        if (stored) {
            const generation = revision.current;
            void queryHash(source)
                .then((hash) => {
                    if (generation !== revision.current || todo.every((request) => request.signal.aborted)) return;
                    if (
                        stored.queryHash
                            ? stored.queryHash === hash
                            : stored.source === source.source &&
                              stored.source !== 'raw' &&
                              (stored.text ?? '') === source.text &&
                              (stored.rowId ?? '') === source.rowId
                    ) {
                        setLabels((prev) => ({ ...stored.labels, ...prev }));
                    }
                    restoring.current = undefined;
                })
                .catch(() => {
                    restoring.current = undefined;
                });
        }
        const execute = batch(dataset, source, todo);
        for (const request of todo) {
            void execute(request).then((result) => {
                if (request.signal.aborted) return;
                requests.current.delete(request.i);
                update(request.i, { ...result, busy: false, collapsed: !!result.outcome });
            });
        }
    }
    useEffect(() => {
        // Only legacy local queries and explicit “Find similar” requests auto-run.
        // Experiment drafts, including raw-vector and FTS drafts, always wait.
        const active = requests.current;
        if (run && !saved && !run.query.generated && !run.query.analyze) launch([0]);
        return () => {
            active.forEach((controller) => controller.abort());
            active.clear();
        };
    }, []);
    function changeSource(patch: Partial<Source>) {
        setSource({ ...source, ...patch });
        revision.current++;
        setLabels({});
        setSlots(
            slots.map(({ group, outcome, previous, collapsed }) => ({
                group: { ...group, summary: undefined },
                previous: outcome ?? previous,
                collapsed,
            })),
        );
    }
    function clone(i: number) {
        setSlots([...slots, { group: { ...slots[i].group, summary: undefined } }]);
    }
    function remove(i: number) {
        setSlots(slots.filter((_, index) => index !== i));
        setBaseline(i === baseline ? 0 : i < baseline ? baseline - 1 : baseline);
    }
    const one = !multi && slots[0];
    const local = one && one.outcome && !one.outcome.input.generated && !one.group.reranker ? one.outcome.input : undefined;
    const experiment: Experiment = {
        schema: 1,
        source: source.source,
        text: source.text.trim(),
        rowId: source.source === 'row' ? source.rowId || undefined : undefined,
        groups: slots.map(({ group }, i) => ({ ...withModel(group, models, snapshot, source), summary: summaries[i] })),
        labels,
        baseline,
    };
    function replayExperiment() {
        if (!target) return;
        const draft: Experiment = {
            ...experiment,
            rowId: undefined,
            labels: {},
            groups: experiment.groups.map((group) => ({ ...group, summary: undefined, confirmed: false })),
        };
        open({ kind: 'experiment', id: '', name: '', table, version: target, experiment: draft });
    }
    const close = () => setDialog(undefined);
    const runButton = (i?: number) => {
        const running = i === undefined ? busy : slots[i].busy;
        const title = running ? t.cancel : i === undefined && multi ? t.runAll : t.run;
        return (
            <Button
                size={i === undefined ? 'sm' : 'icon'}
                variant={running || i !== undefined ? 'outline' : 'primary'}
                disabled={!running && (i === undefined ? issues.some(Boolean) : !!issues[i])}
                title={title}
                aria-label={i === undefined ? title : title + ' ' + letter(i)}
                onClick={() => {
                    const indices = i === undefined ? slots.map((_, index) => index) : [i];
                    if (running) indices.forEach(cancel);
                    else launch(indices);
                }}
            >
                {running ? <Square /> : <Play />}
                {i === undefined && title}
            </Button>
        );
    };
    return (
        <div className={css.panel}>
            <div className={css.toolbar}>
                {back && (
                    <Button variant="ghost" size="icon" aria-label={t.previousSearch} onClick={back}>
                        <ArrowLeft />
                    </Button>
                )}
                <QueryBar dataset={dataset} disabled={busy} source={source} change={changeSource} groups={slots.map((s) => s.group)} />
                <div className={css.line}>
                    {snapshot.versions.length > 1 && (local || multi || saved || current.length > 0) && (
                        <Button
                            variant="ghost"
                            size="icon"
                            title={t.replay}
                            aria-label={t.replay}
                            disabled={busy}
                            onClick={() => setDialog('replay')}
                        >
                            <History />
                        </Button>
                    )}
                    {save && local && !local.text && (
                        <Button variant="ghost" size="icon" title={t.saveQuery} aria-label={t.saveQuery} onClick={() => save(local)}>
                            <BookmarkPlus />
                        </Button>
                    )}
                    {save && (
                        <Button
                            variant="outline"
                            size="sm"
                            title={t.saveExperiment}
                            aria-label={t.saveExperiment}
                            disabled={busy}
                            onClick={() => setDialog('save')}
                        >
                            <BookmarkPlus />
                            {t.experiment}
                        </Button>
                    )}
                    {!multi && (
                        <Button variant="outline" size="sm" onClick={() => clone(0)} disabled={busy}>
                            <Plus />
                            {t.addGroup}
                        </Button>
                    )}
                    {runButton()}
                </div>
            </div>
            {saved && !current.length && !busy && (
                <div className={css.summaryLine}>
                    <small>
                        {t.restoreHint} {source.source === 'raw' && t.rawHint}
                    </small>
                    {slots.map(
                        ({ group }, i) =>
                            group.summary && (
                                <span key={i}>
                                    {letter(i)} · {t.totalTime} {t.number(Math.round(group.summary.totalMs))} ms
                                </span>
                            ),
                    )}
                </div>
            )}
            {assessment.count > 0 && (
                <div className={css.summaryLine}>
                    <b>
                        {t.coverageJudged} {assessment.annotated}/{assessment.count}
                    </b>
                    {assessment.annotated !== assessment.count && <small>{t.qualityHint}</small>}
                </div>
            )}
            <div className={multi ? styles.groups : css.searchSplit}>
                {slots.map(({ group, busy: loading, outcome, failure, collapsed, serial, previous }, i) => {
                    const problem = issues[i];
                    const problemText =
                        problem &&
                        (problem === 'dimensionsError'
                            ? t.dimensionsError + ' ' + snapshot.fields.find((f) => f.name === group.vectorColumn)?.dimensions
                            : t[problem]);
                    const top = letter(i);
                    const main = i === baseline;
                    const config = (
                        <div className={css.criteria}>
                            <Config
                                dataset={dataset}
                                group={group}
                                source={source}
                                catalog={catalog}
                                disabled={!!loading}
                                problem={problemText}
                                change={(patch) =>
                                    update(i, {
                                        group: { ...group, summary: undefined, ...patch },
                                        outcome: undefined,
                                        failure: undefined,
                                        previous: outcome ?? previous,
                                    })
                                }
                            />
                        </div>
                    );
                    const body = (
                        <>
                            {failure && (
                                <div className={css.summaryLine} role="alert">
                                    <span>{t[failure]}</span>
                                    <Button variant="outline" size="sm" disabled={!!problem} onClick={() => launch([i])}>
                                        {t.retry}
                                    </Button>
                                </div>
                            )}
                            {loading ? (
                                <Status t={t} loading />
                            ) : outcome ? (
                                <Results
                                    key={serial}
                                    outcome={outcome}
                                    dataset={dataset}
                                    labels={labels}
                                    mark={mark}
                                    summary={summaries[i]!}
                                    previous={!multi ? previous : undefined}
                                    reference={main ? undefined : reference?.final}
                                    multi={multi}
                                />
                            ) : (
                                !failure && (!multi || collapsed) && <Status t={t} message={problemText ?? t.startSearch} />
                            )}
                        </>
                    );
                    if (!multi)
                        return (
                            <div key="single" className={styles.single}>
                                {config}
                                <div className={css.panel}>{body}</div>
                            </div>
                        );
                    return (
                        <section key={i} aria-label={top} className={styles.group}>
                            <div className={styles.groupHeader}>
                                <b>{top}</b>
                                <Button
                                    size="xs"
                                    variant={main ? 'secondary' : 'ghost'}
                                    aria-pressed={main}
                                    aria-label={main ? t.baseline : t.makeBaseline + ' ' + top}
                                    title={main ? t.baseline : t.makeBaseline}
                                    onClick={() => setBaseline(i)}
                                >
                                    <Star />
                                    {main && t.baseline}
                                </Button>
                                <div className={css.actions}>
                                    {slots.length < 4 && (
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            disabled={busy}
                                            aria-label={t.cloneGroup + ' ' + top}
                                            title={t.cloneGroup}
                                            onClick={() => clone(i)}
                                        >
                                            <Copy />
                                        </Button>
                                    )}
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        disabled={busy}
                                        title={t.removeGroup}
                                        aria-label={t.removeGroup + ' ' + top}
                                        onClick={() => remove(i)}
                                    >
                                        <X />
                                    </Button>
                                    {runButton(i)}
                                </div>
                            </div>
                            <Button
                                variant="ghost"
                                size="plain"
                                className={styles.configToggle}
                                aria-expanded={!collapsed}
                                onClick={() => update(i, { collapsed: !collapsed })}
                            >
                                <span className={css.cut}>
                                    {t[group.mode]} · {group.mode === 'fts' ? group.textColumn : group.vectorColumn}
                                    {group.mode !== 'fts' && group.metric && ' · ' + group.metric}
                                    {group.mode !== 'fts' &&
                                        source.source === 'text' &&
                                        group.embedding &&
                                        ' · ' + (models.find((m) => m.id === group.embedding)?.name ?? t.modelMissing)}
                                    {' · Top ' + group.limit}
                                    {group.reranker && ' · ' + (models.find((m) => m.id === group.reranker)?.name ?? t.rerankTime)}
                                </span>
                                <ChevronDown />
                            </Button>
                            {!collapsed && config}
                            {body}
                        </section>
                    );
                })}
            </div>
            {dialog === 'save' && <SaveDialog dataset={dataset} experiment={experiment} hash={() => queryHash(source)} close={close} />}
            {dialog === 'replay' &&
                (local ? (
                    <Replay dataset={dataset} query={local} replay={replay} close={close} />
                ) : (
                    <Dialog title={t.replay} close={close} t={t}>
                        <small>{t.replayExperiment}</small>
                        <Select value={target} aria-label={t.version} onValueChange={(choice) => setTarget(Number(choice))}>
                            {snapshot.versions
                                .filter((v) => v.version !== snapshot.version)
                                .map((v) => (
                                    <option key={v.version} value={v.version}>
                                        v{v.version}
                                    </option>
                                ))}
                        </Select>
                        <div className={css.end}>
                            <Button size="sm" onClick={replayExperiment}>
                                {t.open}
                            </Button>
                        </div>
                    </Dialog>
                ))}
        </div>
    );
}
