import { defineBackend } from '@getdory/app-backend';
import { contract } from '../../shared/contract';
import { getDatasetPage, listDatasets } from './handlers/datasets';
import { getRecordDetails } from './handlers/records';
import { findSimilar } from './handlers/similar';
import { getVersions } from './handlers/versions';

export default defineBackend(contract, { listDatasets, getDatasetPage, getRecordDetails, findSimilar, getVersions });
