import css from '../Studio.module.css';
import { useQuery } from '@tanstack/react-query';
import { Status } from '../Status';
import type { Props } from '../types';
import { Clock3 } from 'lucide-react';

export function Versions({ app, table, t }: Props) {
    const versions = useQuery({
        queryKey: ['versions', table],
        queryFn: ({ signal }) => app.backend.invoke('getVersions', { table }, { signal }),
    });
    if (versions.isPending) return <Status t={t} message={t.loading} />;
    if (versions.isError) return <Status t={t} onRetry={versions.refetch} />;
    if (versions.data.length === 0) return <Status t={t} message={t.versionsEmpty} />;
    const time = new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium', timeStyle: 'medium' });
    return (
        <div className={css.scroller}>
            <table className={css.versions}>
                <thead>
                    <tr>
                        <th>{t.version}</th>
                        <th>{t.date}</th>
                        <th>{t.count}</th>
                    </tr>
                </thead>
                <tbody>
                    {versions.data.map((v, i) => (
                        <tr key={v.version}>
                            <td>
                                <span className={css.version}>
                                    <Clock3 />v{v.version} {i === 0 && <span className={css.badge}>{t.latest}</span>}
                                </span>
                            </td>
                            <td>{time.format(new Date(v.timestamp))}</td>
                            <td>{v.total !== null && /^\d+$/.test(v.total) ? t.number(BigInt(v.total)) : '—'}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
