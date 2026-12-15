import { existsSync } from 'node:fs';
import { createFixture } from '../fixtures/create.cjs';

if (!existsSync('.tmp/fixtures/A')) await createFixture('.tmp/fixtures', 'A', 0);
