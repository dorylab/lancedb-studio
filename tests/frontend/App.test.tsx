import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { DoryProvider } from '@getdory/app-ui';
import App from '../../frontend/src/App';

const save = vi.fn(async () => {});
vi.mock('@getdory/app-sdk', () => ({
    createDoryApp: async () => ({
        app: {
            ready: async () => {},
            getContext: async () => ({
                locale: 'en',
                theme: 'dark',
                viewId: 'datasets',
                workspaceMode: 'composed',
                methods: ['listVersions'],
                backend: { methods: ['findSimilar'] },
            }),
            onThemeChange() {},
            dispose() {},
        },
        storage: { get: async () => ({ table: 'products' }), set: save },
        backend: {
            invoke: async (method: string) =>
                method === 'listDatasets'
                    ? ['categories', 'products']
                    : {
                          fields: [{ name: 'name', type: 'Utf8' }],
                          binary: 'thumbnail',
                          rows: [{ name: 'Product 001', thumbnail: null }],
                          hasMore: false,
                          nextOffset: 1,
                      },
        },
    }),
}));
test('Dory controls navigation, gallery selection persists and missing previews have a label', async () => {
    const user = userEvent.setup();
    render(
        <DoryProvider>
            <App />
        </DoryProvider>,
    );
    const gallery = await screen.findByRole('button', { name: 'Gallery' });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.queryByRole('navigation')).toBeNull();
    await user.click(gallery);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ gallery: true }));
    await user.click(await screen.findByRole('button', { name: /Product 001/ }));
    expect(await screen.findByText('Record details')).toBeDefined();
    expect(screen.getAllByRole('img').every((img) => img.getAttribute('aria-label'))).toBe(true);
});
