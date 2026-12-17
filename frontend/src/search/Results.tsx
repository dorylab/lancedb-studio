import { Button, Input, Loading } from '@getdory/app-ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Minus, Play, ThumbsDown, ThumbsUp } from 'lucide-react';
import { CopyText } from '../Controls';
import { label, Thumbnail } from '../gallery/Thumbnail';
import type { Dataset, Query, Result } from '../types';
import { Gallery, LayoutSwitch } from '../datasets/Data';
import { Status } from '../Status';
import { compareResults, type Experiment, type Outcome, type Scores } from './experiment';
import css from '../Studio.module.css';
import styles from './Search.module.css';

type Panel = 'hitList' | 'explain' | 'sdk';
type Ratings = { labels: Experiment['labels']; mark: (rowId: string, grade: number) => void };
function Ranking({
    dataset,
    result,
    other,
    query,
    scores,
    panel,
    gallery,
    exact,
    rating,
    missing,
    switcher,
    relative,
}: {
    dataset: Dataset;
    result: Result;
    other?: Result;
    query: Query;
    scores?: Scores;
    panel: Panel;
    gallery: boolean;
    exact?: boolean;
    rating?: Ratings;
    missing: string;
    switcher?: ReactNode;
    relative?: boolean;
}) {
    const { t, mapping, selected, active } = dataset;
    const toggle = (ids: string[], add: boolean) => dataset.toggle(ids, add, query.filter ?? []);
    const inspect: Dataset['inspect'] = (entry) => dataset.inspect(entry, query.filter ?? []);
    const ranks = new Map(other?.rows.map((row, i) => [row.rowId, i + 1]));
    const code = panel === 'sdk' ? result.sdkCode : result.plan;
    return (
        <section className={css.ranking}>
            <div className={[css.summaryLine, styles.description].join(' ')}>
                <span className={css.badge}>{exact ? t.exact : t[result.path]}</span>
                <small>{t.quantity(result.rows.length, 'rows')}</small>
                {switcher}
                {panel !== 'hitList' ? (
                    <CopyText t={t} text={code} />
                ) : (
                    <small>
                        {query.mode === 'hybrid'
                            ? 'RRF'
                            : query.mode === 'fts'
                              ? t.score
                              : query.metric === 'l2'
                                ? t.distance
                                : query.metric}
                        {scores && ' / ' + t.rerankTime}
                    </small>
                )}
            </div>
            <div className={css.scroller}>
                {panel !== 'hitList' ? (
                    <pre className={css.code}>{code}</pre>
                ) : !result.rows.length ? (
                    <Status t={t} message={t.noResults} />
                ) : gallery ? (
                    <Gallery dataset={{ ...dataset, inspect, toggle }} rows={result.rows} />
                ) : (
                    <ol className={css.matches}>
                        {result.rows.map(({ row, rowId, score, distance }, i) => {
                            const name = label(row, t.record + ' ' + rowId, mapping.title);
                            const secondary = Object.values(row).find((v) => typeof v === 'string' && v !== name && !v.startsWith('data:'));
                            const partner = ranks.get(rowId);
                            const movement = scores?.[rowId];
                            const delta =
                                movement && !relative ? movement.original - movement.rank : partner === undefined ? null : partner - i - 1;
                            const grade = rating?.labels[rowId];
                            return (
                                <li key={rowId}>
                                    <Input
                                        type="checkbox"
                                        aria-label={t.selectRow + ' ' + name}
                                        checked={selected.includes(rowId)}
                                        onChange={(e) => toggle([rowId], e.target.checked)}
                                    />
                                    <Button
                                        variant="ghost"
                                        size="plain"
                                        aria-pressed={active === rowId}
                                        onClick={() => inspect({ rowId, row })}
                                    >
                                        <small className={css.rankNumber}>{t.number(i + 1)}</small>
                                        {mapping.image && (
                                            <div className={css.hitImage}>
                                                <Thumbnail t={t} value={row[mapping.image]} />
                                            </div>
                                        )}
                                        <span className={css.hitName}>
                                            <span title={name}>{name}</span>
                                            <small>
                                                {movement
                                                    ? '#' + movement.original + ' → #' + movement.rank
                                                    : typeof secondary === 'string'
                                                      ? secondary
                                                      : '_rowid ' + rowId}
                                            </small>
                                        </span>
                                        {(movement || other) &&
                                            (delta === null ? (
                                                <span className={relative ? css.badge : css.missed}>{missing}</span>
                                            ) : (
                                                <small
                                                    className={delta > 0 ? styles.up : undefined}
                                                    title={
                                                        relative
                                                            ? t.baseline + ' · ' + t.rank + ' ' + partner
                                                            : t.rank + ' ' + (movement?.original ?? partner)
                                                    }
                                                >
                                                    {delta === 0 ? '—' : delta > 0 ? '↑' + delta : '↓' + -delta}
                                                </small>
                                            ))}
                                        <code className={styles.score}>
                                            {t.formatDistance(score ?? distance ?? 0)}
                                            {movement && <strong>{t.formatDistance(movement.score)}</strong>}
                                        </code>
                                    </Button>
                                    {rating && (
                                        <div role="group" aria-label={t.relevance + ' ' + name} className={styles.ratings}>
                                            {([ThumbsDown, Minus, ThumbsUp] as const).map((Icon, value) => {
                                                const title = [t.irrelevant, t.partial, t.relevant][value];
                                                return (
                                                    <Button
                                                        key={value}
                                                        size="plain"
                                                        variant="ghost"
                                                        aria-label={title}
                                                        title={grade === value ? t.unjudged : title}
                                                        aria-pressed={grade === value}
                                                        onClick={() => rating.mark(rowId, value)}
                                                    >
                                                        <Icon />
                                                    </Button>
                                                );
                                            })}
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ol>
                )}
            </div>
        </section>
    );
}

type Props = Ratings & {
    dataset: Dataset;
    outcome: Outcome;
    reference?: Result;
    previous?: Outcome;
    summary: Record<string, number>;
    multi: boolean;
};
export function Results({ dataset, outcome, reference, previous, summary, labels, mark, multi }: Props) {
    const { t, app } = dataset;
    const { input, exact, final, original, scores, times } = outcome;
    const [panel, setPanel] = useState<Panel>('hitList');
    const [gallery, setGallery] = useState(false);
    const [before, setBefore] = useState(false);
    const [comparePrevious, setPrevious] = useState(false);
    const [analysis, setAnalysis] = useState<Result | 'error' | 'loading'>();
    const request = useRef<AbortController | undefined>(undefined);
    useEffect(() => () => request.current?.abort(), []);
    async function analyze() {
        const controller = new AbortController();
        request.current = controller;
        setAnalysis('loading');
        try {
            const result = await app.backend.invoke('searchRows', { ...input, analyze: true }, { signal: controller.signal });
            if (!controller.signal.aborted) setAnalysis(result);
        } catch {
            if (!controller.signal.aborted) setAnalysis('error');
        }
    }
    const prior = comparePrevious ? previous : undefined;
    const other = prior?.final ?? exact;
    const display = before ? original : final;
    const diff = other && compareResults(prior ? display : original, other);
    const percentage = (n: number) => t.number(Math.round(n * 1000) / 10) + '%';
    const ms = (n: number) => t.number(Math.round(n)) + ' ms';
    const k = summary.limit;
    return (
        <div className={css.panel}>
            <div className={styles.metrics}>
                <b>
                    {t.totalTime} {ms(times.totalMs)}
                </b>
                {times.embeddingMs !== undefined && (
                    <small>
                        {t.embeddingTime} {ms(times.embeddingMs)}
                    </small>
                )}
                <small>
                    {t.retrieve} {ms(times.searchMs)}
                </small>
                {times.rerankMs !== undefined && (
                    <small>
                        {t.rerankTime} {ms(times.rerankMs)}
                    </small>
                )}
                {summary.precision !== undefined && (
                    <>
                        <span>
                            Precision@{k} {percentage(summary.precision)}
                        </span>
                        <span>
                            nDCG@{k} {t.number(summary.ndcg)}
                        </span>
                    </>
                )}
                {summary.overlap !== undefined && (
                    <span>
                        Overlap@{summary.k} {percentage(summary.overlap)}
                    </span>
                )}
                {summary.recall !== undefined && (
                    <span>
                        ANN Recall@{summary.limit} {percentage(summary.recall)}
                    </span>
                )}
            </div>
            <div className={css.toolbar}>
                <div className={css.switch}>
                    {(['hitList', 'explain', 'sdk'] as const).map((name) => (
                        <Button variant="ghost" size="plain" key={name} aria-pressed={panel === name} onClick={() => setPanel(name)}>
                            {t[name]}
                        </Button>
                    ))}
                </div>
                {dataset.mapping.image && panel === 'hitList' && <LayoutSwitch t={t} gallery={gallery} change={setGallery} />}
            </div>
            {panel === 'explain' && (
                <div className={css.summaryLine}>
                    <Button variant="outline" size="sm" disabled={analysis === 'loading'} onClick={analyze}>
                        {analysis === 'loading' ? <Loading inline>{t.loading}</Loading> : <Play />}
                        {t.analyzePlan}
                    </Button>
                    <small>{analysis === 'error' ? t.searchFailed : t.analyzeHint}</small>
                </div>
            )}
            {(previous || diff) && (
                <div className={css.summaryLine}>
                    {previous && (
                        <label className={css.check}>
                            <Input type="checkbox" checked={comparePrevious} onChange={(e) => setPrevious(e.target.checked)} />
                            {t.previousCompare}
                        </label>
                    )}
                    {diff && (
                        <>
                            <span>
                                {t.overlap} {diff.common}
                            </span>
                            <span>
                                {prior ? t.onlyB : t.missing} {diff.missed}
                            </span>
                            <span>
                                {prior ? t.onlyA : t.extra} {diff.extra}
                            </span>
                        </>
                    )}
                </div>
            )}
            <div className={css.resultsGrid}>
                <Ranking
                    dataset={dataset}
                    query={input}
                    result={panel === 'explain' && analysis && typeof analysis !== 'string' ? analysis : display}
                    scores={scores}
                    panel={panel}
                    gallery={gallery}
                    exact={input.exact}
                    other={other ?? reference}
                    relative={!!reference && !other}
                    missing={prior ? t.onlyA : multi && !other ? t.newHit : t.extra}
                    switcher={
                        scores &&
                        panel === 'hitList' && (
                            <div className={css.switch}>
                                <Button variant="ghost" size="plain" aria-pressed={before} onClick={() => setBefore(true)}>
                                    {t.beforeRerank}
                                </Button>
                                <Button variant="ghost" size="plain" aria-pressed={!before} onClick={() => setBefore(false)}>
                                    {t.afterRerank}
                                </Button>
                            </div>
                        )
                    }
                    rating={{ labels, mark }}
                />
                {other && (
                    <Ranking
                        dataset={dataset}
                        query={prior?.input ?? input}
                        result={other}
                        panel={panel}
                        gallery={gallery}
                        exact={prior ? prior.input.exact : true}
                        other={prior ? display : original}
                        missing={prior ? t.onlyB : t.missing}
                    />
                )}
            </div>
        </div>
    );
}
