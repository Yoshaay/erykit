// Schreibt toolkit/version.json: welcher Stand der Werkzeuge das ist (Commit + Datum).
// Die App vergleicht damit den mitgelieferten Stand mit dem auf dem Update-Server.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const git = (...args) => {
  try { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
};
const { minShell = '0.0.0' } = JSON.parse(readFileSync('toolkit/toolkit.json', 'utf8'));
const version = { commit: git('rev-parse', '--short', 'HEAD') || 'lokal', datum: git('log', '-1', '--format=%cI') || new Date().toISOString(), minShell };
writeFileSync('toolkit/version.json', JSON.stringify(version) + '\n');
console.log('Werkzeug-Stand:', version.commit, version.datum);
