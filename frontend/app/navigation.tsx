'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

export default function Navigation() {
    const [ready, setReady] = useState(false);
    useEffect(() => setReady(true), []);

    return (
        <nav data-studio-ready={ready}>
            <strong>LanceDB Studio</strong> · <Link href="/datasets/">Datasets</Link> · <Link href="/versions/">Versions</Link>
        </nav>
    );
}
