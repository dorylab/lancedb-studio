import type { DoryApp } from '@getdory/app-sdk';

// The host validates the file type and asks the user to confirm in the parent window.
// Keep the guest iframe sandboxed. Older hosts expose only selectable text.
export async function downloadFile(app: Pick<DoryApp, 'driver'>, filename: string, content: string) {
    await app.driver.invoke<void>('downloadFile', { filename, content });
}
