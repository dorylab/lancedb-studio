import { Button, Loading } from '@getdory/app-ui';
import css from './Studio.module.css';
import type { Strings } from './i18n/strings';

export function Status({ t, message, onRetry, loading }: { t: Strings; message?: string; loading?: boolean; onRetry?: () => void }) {
    if (loading) return <Loading className={css.status}>{t.loading}</Loading>;
    return (
        <div role="status" className={css.status}>
            {message ?? t.failed}
            {onRetry && (
                <Button variant="outline" size="sm" className={css.button} onClick={() => onRetry()}>
                    {t.retry}
                </Button>
            )}
        </div>
    );
}
