import type { DoryApp, ViewState } from '@getdory/app-sdk';
import type { BackendMethods } from '@dory/generated';
import type { Strings } from './i18n/strings';

export type Props = { app: DoryApp<BackendMethods>; table: string; t: Strings };
export type Row = Record<string, unknown>;
export type Save = (patch: ViewState) => void;
