import css from './Studio.module.css';
import type { Strings } from './i18n/strings';

export function Status({ t, message, onRetry }: { t: Strings; message?: string; onRetry?: () => void }) {
    return (
        <div role="status" className={css.status}>
            {message ?? t.failed}
            {onRetry && (
                <button className={[css.button, css.ghost].join(' ')} onClick={() => onRetry()}>
                    {t.retry}
                </button>
            )}
        </div>
    );
}
