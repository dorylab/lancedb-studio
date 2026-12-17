import type { DoryApp, ViewState } from '@getdory/app-sdk';
import type { BackendMethods } from '@dory/generated';
import type { Strings } from './i18n/strings';

export type Props = { app: DoryApp<BackendMethods>; table: string; t: Strings };
export type Row = Record<string, unknown>;
export type Save = (patch: ViewState) => void;
export type Snapshot = BackendMethods['describeSnapshot']['output'];
export type Field = Snapshot['fields'][number];
export type RowQuery = BackendMethods['queryRows']['input'];
export type Entry = BackendMethods['queryRows']['output']['rows'][number];
export type Filters = NonNullable<RowQuery['filter']>;
export type Query = BackendMethods['searchRows']['input'];
export type Result = BackendMethods['searchRows']['output'];
export type Item = BackendMethods['saveItem']['input']['item'];
export type Mapping = { image?: string; title?: string; vector?: string };
export type Dataset = Props & {
    snapshot: Snapshot;
    mapping: Mapping;
    columns: string[];
    filters: Filters;
    inspect: (entry: Entry, filter?: Filters) => void;
    active?: string;
    selected: string[];
    toggle: (ids: string[], add: boolean, filter?: Filters) => void;
};
export const isImageField = (field: Field) => field.kind === 'binary' || field.kind === 'blob';
export const scalar = (field: Field) => field.kind === 'scalar';
export function defaultColumns(fields: Field[]) {
    return fields
        .filter((field) => field.kind !== 'blob' && (!isImageField(field) || field === fields.find(isImageField)))
        .slice(0, 24)
        .map((f) => f.name);
}
export function defaultMetric(snapshot: Snapshot, column?: string): NonNullable<Query['metric']> {
    const metric = snapshot.indexes.find((i) => column && i.columns.includes(column) && i.metric)?.metric?.toLowerCase();
    return metric === 'cosine' || metric === 'dot' ? metric : 'l2';
}
