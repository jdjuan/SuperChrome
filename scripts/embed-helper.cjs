// Copies helper/host.py into extension/helper-setup.js, where the setup prompt and the release package take it from.
// Run it after every change to the helper: npm run helper. tests/helper-setup.cjs fails when the two differ.
const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'helper/host.py'),'utf8').replace(/^#!.*\n/,'#!/usr/bin/env python3\n');
fs.writeFileSync(path.join(root,'extension/helper-setup.js'),`globalThis.superChromeHelperSource = ${JSON.stringify(source)};\n`);
console.log('Embedded helper/host.py');
