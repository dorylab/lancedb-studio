import type { ReactNode } from 'react';
import './studio.css';

export const metadata = { title: 'LanceDB Studio' };

export default function RootLayout({ children }: { children: ReactNode }) {
    return (
        <html lang="en">
            <body>{children}</body>
        </html>
    );
}
