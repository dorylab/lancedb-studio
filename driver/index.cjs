const { stat } = require('node:fs/promises');
const lancedb = require('@lancedb/lancedb');

async function probe(directory) {
    if (!(await stat(directory)).isDirectory()) throw new Error('Expected existing database directory');
    const db = await lancedb.connect(directory);
    try {
        const tables = await db.tableNames();
        const table = await db.openTable('products');
        try {
            const rows = await table.query().select(['id', 'name']).limit(50).toArray();
            const versions = await table.listVersions();
            return {
                tables,
                rows: rows.map(({ id, name }) => ({ id, name })),
                versions: versions.map(item => Number(item.version)),
            };
        } finally {
            table.close();
        }
    } finally {
        db.close();
    }
}

module.exports = { probe };
