import { Progress } from '@getdory/app-ui';
import { Check, Minus } from 'lucide-react';
import type { Snapshot } from '../types';
import type { Strings } from '../i18n/strings';
import css from '../Studio.module.css';

export function Structure({ t, snapshot, indexes }: { t: Strings; snapshot: Snapshot; indexes: boolean }) {
    return (
        <div className={css.scroller}>
            {indexes ? (
                snapshot.indexes.length ? (
                    <table>
                        <thead>
                            <tr>
                                <th>{t.indexName}</th>
                                <th>{t.type}</th>
                                <th>{t.columns}</th>
                                <th>{t.metric}</th>
                                <th>{t.coverage}</th>
                                <th>{t.indexed}</th>
                                <th>{t.unindexed}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {snapshot.indexes.map((i) => {
                                const total = (i.indexed ?? 0) + (i.unindexed ?? 0);
                                const rate = total && i.indexed !== undefined && i.unindexed !== undefined ? i.indexed / total : null;
                                return (
                                    <tr key={i.name}>
                                        <td>
                                            <b>{i.name}</b>
                                        </td>
                                        <td>
                                            <span className={css.badge}>{i.type}</span>
                                        </td>
                                        <td>{i.columns.join(', ')}</td>
                                        <td>{i.metric ?? '—'}</td>
                                        <td>
                                            {rate === null ? (
                                                '—'
                                            ) : (
                                                <div className={css.line}>
                                                    <Progress value={rate} max={1} />
                                                    {t.number(Math.round(rate * 1000) / 10)}%
                                                </div>
                                            )}
                                        </td>
                                        <td>{i.indexed !== undefined ? t.number(i.indexed) : '—'}</td>
                                        <td>{i.unindexed !== undefined ? t.number(i.unindexed) : '—'}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                ) : (
                    <div className={css.status}>{t.noIndexes}</div>
                )
            ) : (
                <table>
                    <thead>
                        <tr>
                            <th>{t.field}</th>
                            <th>{t.type}</th>
                            <th>{t.kind}</th>
                            <th>{t.nullable}</th>
                            <th>{t.indexes}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {snapshot.fields.map((f) => (
                            <tr key={f.name}>
                                <td>
                                    <b>{f.name}</b>
                                </td>
                                <td>
                                    <code>{f.type}</code>
                                </td>
                                <td>
                                    <span className={css.badge}>
                                        {t[f.kind]}
                                        {f.dimensions ? ' · ' + t.number(f.dimensions) + 'd' : ''}
                                    </span>
                                </td>
                                <td>{f.nullable ? <Check aria-label={t.yes} /> : <Minus aria-label={t.no} />}</td>
                                <td>
                                    {snapshot.indexes
                                        .filter((i) => i.columns.includes(f.name))
                                        .map((i) => i.name)
                                        .join(', ') || '—'}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </div>
    );
}
