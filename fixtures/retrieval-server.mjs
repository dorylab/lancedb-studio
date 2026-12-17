// Explicit, loopback-only fixture for Desktop / self-hosted provider tests.
// No secrets, external inference, request logs or text storage.
import { createServer } from 'node:http';
import { corpus, embed, rankModel, rerank, wordModel } from './retrieval-models.mjs';

const maxBody = 1024 * 1024;
const text = (value) => typeof value === 'string' && value.length <= 8192 && value.trim().length > 0;

function infer(path, body) {
    if (path === '/v1/embeddings') {
        const input = Array.isArray(body.input) && body.input.length === 1 ? body.input[0] : body.input;
        if (!text(input)) return;
        const embedding = embed(body.model, input);
        if (!embedding || (body.dimensions !== undefined && body.dimensions !== embedding.length)) return;
        return { object: 'list', model: body.model, data: [{ object: 'embedding', index: 0, embedding }] };
    }
    if (path === '/v1/rerank' || path === '/v2/rerank') {
        const { model, query, documents, top_n: top = documents?.length } = body;
        if (model !== rankModel || !text(query) || !Array.isArray(documents) || !documents.length || documents.length > 200) return;
        if (!Number.isInteger(top) || top < 1 || top > documents.length) return;
        if (!documents.every((document) => text(document) && Buffer.byteLength(document) <= 4096)) return;
        if (documents.reduce((sum, doc) => sum + Buffer.byteLength(doc), 0) > 512 * 1024) return;
        return { results: rerank(query, documents).slice(0, top) };
    }
}

export function fixtureServer() {
    return createServer({ requestTimeout: 10000 }, async (req, res) => {
        function send(status, data) {
            res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(data));
        }
        const port = req.socket.localPort;
        if (req.headers.host !== '127.0.0.1:' + port || req.method !== 'POST' || req.headers.origin)
            return send(403, { error: 'local_server_only' });
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(415, { error: 'json_required' });
        try {
            let raw = '';
            let bytes = 0;
            for await (const chunk of req.setEncoding('utf8')) {
                bytes += Buffer.byteLength(chunk);
                if (bytes > maxBody) return send(413, { error: 'request_too_large' });
                raw += chunk;
            }
            const result = infer(req.url, JSON.parse(raw));
            if (result) return send(200, result);
        } catch {
            // Do not echo malformed model inputs or private document fields.
        }
        send(400, { error: 'unsupported_fixture_input' });
    });
}

if (import.meta.main) {
    const port = Number(process.argv[2] ?? 8787);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Expected a TCP port between 1 and 65535.');
    fixtureServer().listen(port, '127.0.0.1', () => {
        console.log('Dory local fixture at http://127.0.0.1:' + port + '/v1 (Cohere also supports /v2).');
        console.log('Embedding models:', wordModel, '(64D),', corpus.model, '(512D). Reranker:', rankModel);
        console.log('Precomputed English queries:', Object.keys(corpus.queries).join(' | '));
    });
}
