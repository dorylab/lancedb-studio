import { defineBackend } from '@getdory/app-backend';
import { contract } from '../shared/contract';
import { getDatasetPage, listDatasets } from './datasets';
import { getRecordDetails } from './records';
import { findSimilar } from './similar';
import { getVersions } from './versions';

export default defineBackend(contract, { listDatasets, getDatasetPage, getRecordDetails, findSimilar, getVersions });
