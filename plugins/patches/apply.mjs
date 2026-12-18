#!/usr/bin/env node
// Legacy import/CLI compatibility. The only maintained implementation lives in workbench-patches.
export { PATCHES, processPatches } from '../workbench-patches/maintenance/apply.mjs';
import { main } from '../workbench-patches/maintenance/apply.mjs';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
let isMain = false;
try { isMain = Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch {}
if (isMain) { try { process.exitCode = main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 2; } }
