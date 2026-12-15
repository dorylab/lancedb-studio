import type { ReactNode } from 'react';
import Navigation from './navigation';

export const metadata = { title: 'LanceDB Studio' };

export default function RootLayout({ children }: { children: ReactNode }) {
    return (
        <html lang="en">
            <body>
                <Navigation />
                {children}
            </body>
        </html>
    );
}
