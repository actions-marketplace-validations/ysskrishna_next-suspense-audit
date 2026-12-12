#!/usr/bin/env node
import { main } from '../src/cli.mjs';
main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error('next-suspense-audit: ' + ((e && e.stack) || e)); process.exitCode = 2; });
