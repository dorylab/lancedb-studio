import { createRoot } from 'react-dom/client';
import { createDoryApp, type DoryApp } from '@getdory/app-sdk';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { contract } from '../shared/contract';
import Workspace, { type Session, type View } from './App';
import { Status } from './Status';
import { strings } from './i18n/strings';
import './studio.css';

function Studio({ view }: { view: View }) {
    const [session, setSession] = useState<Session>();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [client] = useState(
        () =>
            new QueryClient({
                defaultOptions: { queries: { networkMode: 'always', retry: false, staleTime: Infinity, refetchOnWindowFocus: false } },
            }),
    );
    const [locale, setLocale] = useState('en');

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        let dory: DoryApp<typeof contract> | undefined;
        const setTheme = (theme: string) => {
            document.documentElement.dataset.theme = theme;
        };
        document.documentElement.lang = navigator.language;
        setLocale(navigator.language);
        setFailed(false);
        async function connect() {
            dory = await createDoryApp<typeof contract>({ signal });
            if (signal.aborted) return dory.app.dispose();
            await dory.app.ready({ signal });
            const [context, restored] = await Promise.all([dory.app.getContext({ signal }), dory.storage.get({ signal })]);
            if (signal.aborted) return;
            document.documentElement.lang = context.locale;
            setTheme(context.theme);
            dory.app.onThemeChange(setTheme);
            setSession({ app: dory, context, restored });
        }
        connect().catch(() => {
            if (!signal.aborted) setFailed(true);
            dory?.app.dispose();
        });
        return () => {
            controller.abort();
            dory?.app.dispose();
            client.clear();
        };
    }, [attempt, client]);

    if (!session) {
        const t = strings(locale);
        return <Status t={t} message={failed ? t.unavailable : t.timer} onRetry={failed ? () => setAttempt((n) => n + 1) : undefined} />;
    }
    return (
        <QueryClientProvider client={client}>
            <Workspace {...session} view={view} />
        </QueryClientProvider>
    );
}

const root = document.getElementById('root')!;
createRoot(root).render(<Studio view={root.dataset.view === 'versions' ? 'versions' : 'datasets'} />);
