import type { DoryApp, ViewState } from '@getdory/app-sdk';
import type { contract } from '../shared/contract';
import type { Strings } from './i18n/strings';

export type Props = { app: DoryApp<typeof contract>; table: string; t: Strings };
export type Row = Record<string, unknown>;
export type Save = (patch: ViewState) => void;
