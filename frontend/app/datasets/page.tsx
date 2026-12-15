'use client';

import { useEffect, useState } from 'react';

type Item = { id: number; name: string };

export default function Datasets() {
    const [rows, setRows] = useState<Item[]>([]);

    useEffect(() => {
        function receive(event: MessageEvent) {
            if (event.source !== window.parent || event.data?.type !== 'probe') return;
            const items = event.data.rows;
            if (Array.isArray(items) && items.length <= 50 && items.every(item => Number.isInteger(item?.id) && typeof item.name === 'string')) {
                setRows(items);
            }
        }

        window.addEventListener('message', receive);
        return () => window.removeEventListener('message', receive);
    }, []);

    return (
        <main>
            <h1>Datasets</h1>
            {rows.map(row => <div key={row.id} data-studio-row={row.id}>{row.name}</div>)}
        </main>
    );
}
