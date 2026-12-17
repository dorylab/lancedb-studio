import { connect } from '@lancedb/lancedb';
export type StorageConfig = {
    bucket: string;
    prefix: string;
    region: string;
    endpoint?: string;
    pathStyle: boolean;
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
};
export async function connectObjectStore(storage: StorageConfig, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const { bucket, prefix, region, endpoint, pathStyle, accessKeyId, secretAccessKey, sessionToken } = storage;
    if (
        !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
        bucket.includes('..') ||
        !region ||
        !accessKeyId ||
        !secretAccessKey ||
        (prefix && !prefix.split('/').every((p) => /^[\w.-]+$/.test(p) && p !== '.' && p !== '..'))
    )
        throw Error('Invalid storage');
    if (endpoint && (!/^https?:\/\//.test(endpoint) || new URL(endpoint).origin !== endpoint)) throw Error('Invalid endpoint');
    const db = await connect('s3://' + bucket + '/' + prefix, {
        storageOptions: {
            aws_access_key_id: accessKeyId,
            aws_secret_access_key: secretAccessKey,
            aws_region: region,
            aws_virtual_hosted_style_request: String(!pathStyle),
            ...(endpoint ? { aws_endpoint: endpoint, allow_http: String(endpoint.startsWith('http:')) } : {}),
            ...(sessionToken ? { aws_session_token: sessionToken } : {}),
            timeout: '15s',
        },
    });
    try {
        const names = await db.tableNames();
        signal?.throwIfAborted();
        if (!names.length || names.some((n) => !n || /[\\/]/.test(n) || n === '.' || n === '..')) throw Error('Invalid catalog');
        return { db, names };
    } catch {
        db.close();
        throw Error('Object storage unavailable');
    }
}
