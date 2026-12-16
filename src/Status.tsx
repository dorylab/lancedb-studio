import type { Strings } from './i18n/strings';

export function Status({ t, message, onRetry }: { t: Strings; message?: string; onRetry?: () => void }) {
    return (
        <div role="status" className="status">
            {message ?? t.failed}
            {onRetry && (
                <button className="button ghost" onClick={() => onRetry()}>
                    {t.retry}
                </button>
            )}
        </div>
    );
}
