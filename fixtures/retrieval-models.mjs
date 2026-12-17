// All inputs are synthetic. The portable vectors came from the accompanying Swift script.
import { crc32 } from 'node:zlib';
import corpus from './retrieval-embeddings.json' with { type: 'json' };

export { corpus };
export const wordModel = 'crc32-words-64';
export const rankModel = 'term-overlap';

function words(text) {
    return text.toLowerCase().split(/\s+/);
}

// Match the offline Dory App Kit model and the 5,000-row demo caption vectors.
export function embedWords(text) {
    const vector = Array(64).fill(0);
    for (const word of words(text)) vector[crc32(Buffer.from(word)) % vector.length]++;
    const length = Math.hypot(...vector);
    return vector.map((value) => value / length);
}

const sentenceVectors = new Map(
    [...Object.entries(corpus.queries), ...corpus.documents.map(({ body, vector }) => [body, vector])].map(([text, vector]) => [
        text.trim().toLowerCase(),
        vector,
    ]),
);

export function embed(model, text) {
    if (model === wordModel) return embedWords(text);
    if (model === corpus.model) return sentenceVectors.get(text.trim().toLowerCase());
}

export function rerank(query, documents) {
    const prompt = new Set(words(query.trim()));
    return documents
        .map((doc, index) => ({
            index,
            relevance_score: prompt.intersection(new Set(words(doc))).size / prompt.size,
        }))
        .sort((a, b) => b.relevance_score - a.relevance_score || a.index - b.index);
}
