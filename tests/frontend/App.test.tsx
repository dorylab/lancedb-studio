import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { DoryProvider } from '@getdory/app-ui';
import type { ViewState } from '@getdory/app-sdk';
import App, { type Session } from '../../frontend/src/App';

const save = vi.fn<(state: ViewState) => Promise<void>>().mockResolvedValue(undefined);
const restore = vi.fn(async (): Promise<ViewState> => ({ table: 'products' }));
const openView = vi.fn(async () => {});
const hostContext = vi.fn<() => Partial<Session['context']>>(() => ({}));
afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});
vi.mock('@getdory/app-sdk', () => ({
    createDoryApp: async () => ({
        app: {
            ready: async () => {},
            getContext: async () => ({
                locale: 'en',
                theme: 'dark',
                connectionId: 'app_studio',
                viewId: 'datasets',
                workspaceMode: 'composed',
                methods: ['listVersions'],
                backend: { methods: ['describeSnapshot', 'queryRows', 'readRow', 'searchRows'] },
                ...hostContext(),
            }),
            onThemeChange() {},
            dispose() {},
        },
        workspace: { openView },
        storage: { get: restore, set: save },
        backend: {
            invoke: async (method: string) =>
                method === 'listDatasets'
                    ? ['categories', 'products']
                    : {
                          fields: [
                              { name: 'name', type: 'Utf8', kind: 'scalar' },
                              { name: 'thumbnail', type: 'Binary', kind: 'binary' },
                          ],
                          version: 1,
                          latest: 4,
                          total: 1,
                          versions: [
                              { version: 4, timestamp: 4000, total: '2' },
                              { version: 1, timestamp: 1000, total: '1' },
                          ],
                          tags: [],
                          indexes: [],
                          binary: 'thumbnail',
                          rows: [{ rowId: '4', row: { name: 'Product 001', thumbnail: null } }],
                          hasMore: false,
                          nextOffset: 1,
                      },
        },
    }),
}));
function studio(context: Partial<Session['context']> = {}) {
    hostContext.mockReturnValueOnce(context);
    render(
        <DoryProvider>
            <App />
        </DoryProvider>,
    );
    return userEvent.setup();
}

test('Dory controls navigation, gallery selection persists and missing previews have a label', async () => {
    const user = studio();
    const gallery = await screen.findByRole('button', { name: 'Gallery' });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.queryByRole('navigation')).toBeNull();
    await user.click(gallery);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ gallery: true }));
    await user.click(await screen.findByRole('button', { name: /Product 001/ }));
    expect(await screen.findByText('Record details')).toBeDefined();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ activeId: '4', version: 1 }));
    expect(screen.getAllByRole('img').every((img) => img.getAttribute('aria-label'))).toBe(true);
});

test('opens the current table and pinned version in the native SQL console from the toolbar', async () => {
    const user = studio({ locale: 'zh-CN', availableBuiltinViews: ['dory.sql-console', 'dory.explorer'], methods: ['querySnapshotSql'] });
    const action = await screen.findByRole('button', { name: '在 SQL 控制台中打开' });
    expect(action.closest('header')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'SQL' })).toBeNull();
    await user.click(action);
    expect(openView).toHaveBeenCalledWith({ view: 'dory.sql-console', params: { table: 'products', version: 1 } });
    expect(screen.queryByRole('textbox', { name: 'SQL' })).toBeNull();
});

test('an empty host list overrides legacy methods for both SQL and Explorer', async () => {
    restore.mockResolvedValueOnce({ table: 'products', tab: 'sql' });
    studio({ workspaceMode: 'full', availableBuiltinViews: [], methods: ['openSnapshotConsole', 'querySnapshotSql'] });
    await screen.findByRole('button', { name: 'Gallery' });
    expect(screen.queryByRole('button', { name: /SQL|Explorer/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Datasets' })).toBeDefined();
});

test('a historical snapshot and its tab survive a workspace remount, with a separate position for each table', async () => {
    const host = {
        viewId: 'versions',
        methods: ['listVersions'],
        backend: { methods: ['getVersions', 'describeSnapshot', 'queryRows'], services: {} },
    };
    const user = studio(host);
    await user.click((await screen.findAllByRole('button', { name: 'Open' }))[1]);
    await user.click(await screen.findByRole('button', { name: 'Indexes' }));
    const position = save.mock.calls.at(-1)![0];
    expect(position).toMatchObject({ table: 'products', browsingSnapshot: true, version: 1, tab: 'indexes' });
    cleanup();
    restore.mockResolvedValueOnce(position);
    const resumed = studio(host);
    expect((await screen.findByRole('button', { name: 'Indexes' })).getAttribute('aria-pressed')).toBe('true');
    await resumed.click(screen.getByRole('button', { name: 'categories' }));
    expect(await screen.findAllByRole('button', { name: 'Open' })).toHaveLength(2);
    await resumed.click(screen.getByRole('button', { name: 'products' }));
    expect((await screen.findByRole('button', { name: 'Indexes' })).getAttribute('aria-pressed')).toBe('true');
    await resumed.click(screen.getByRole('button', { name: 'Back to history' }));
    expect(save.mock.calls.at(-1)![0]).toMatchObject({ browsingSnapshot: false, version: undefined });
});

test('older hosts can open native SQL and report a failed handoff without switching to embedded SQL', async () => {
    openView.mockRejectedValueOnce(new Error('FORBIDDEN'));
    const user = studio({ methods: ['openSnapshotConsole', 'querySnapshotSql'] });
    await user.click(await screen.findByRole('button', { name: 'Open in SQL Console' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Could not open this view.');
    expect(screen.queryByRole('button', { name: 'SQL' })).toBeNull();
});

test.each([{ connectionId: 'sample', availableBuiltinViews: [] }, {}])(
    'standalone previews and old hosts restore the dataset without an embedded console, %o',
    async (context) => {
        restore.mockResolvedValueOnce({ table: 'products', tab: 'sql' });
        studio({ ...context, methods: ['querySnapshotSql'] });
        await screen.findByRole('button', { name: 'Gallery' });
        expect(screen.queryByRole('button', { name: 'SQL' })).toBeNull();
        expect(screen.queryByRole('textbox', { name: 'SQL' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Open in SQL Console' })).toBeNull();
        expect(openView).not.toHaveBeenCalled();
    },
);
