// Release der App (Hülle): bauen, signieren, notarisieren und auf den Update-Server laden.
// Die Werkzeuge (toolkit/) brauchen kein Release: Der Server packt sie nach jedem Push selbst.
//
//   npm run release                  bauen + hochladen
//   npm run release -- --upload-only vorhandenen Build aus release/ hochladen
//
// Die App holt sich ihre Updates von
//   https://updates.schmalgsicht.de/erykit/latest-mac.yml
// (build.publish in package.json). Hochgeladen wird erst das Zip, ganz zum
// Schluss die latest-mac.yml — so sieht keine App ein halb hochgeladenes
// Update. Vorhandene Versionen werden nie überschrieben oder gelöscht.
//
// Umgebung:
//   ERYKIT_UPDATE_TARGET  SSH-Ziel            (Standard: root@schmalgsicht.de)
//   ERYKIT_UPDATE_DIR     Ordner auf dem Server
//   ERYKIT_UPDATE_KEY     SSH-Schlüsseldatei  (sonst entscheidet ~/.ssh/config)
//   APPLE_KEYCHAIN_PROFILE Notarisierung       (Standard: schmalogames, dieselben Zugangsdaten)

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';

const TARGET = process.env.ERYKIT_UPDATE_TARGET || 'root@schmalgsicht.de';
const DIR = process.env.ERYKIT_UPDATE_DIR || '/srv/schmaldaw-updates/public/erykit';
const KEY = process.env.ERYKIT_UPDATE_KEY;
const URL_BASE = 'https://updates.schmalgsicht.de/erykit';
const uploadOnly = process.argv.includes('--upload-only');

const sshOpts = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', ...(KEY ? ['-i', KEY, '-o', 'IdentitiesOnly=yes'] : [])];
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
const ssh = (script) => execFileSync('ssh', [...sshOpts, TARGET, script], { encoding: 'utf8' });
const scp = (local, remote) => run('scp', [...sshOpts, local, `${TARGET}:${remote}`]);
const fail = (msg) => {
  console.error(`\nAbbruch: ${msg}`);
  process.exit(1);
};

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const zip = `ERYkit-${version}-arm64-mac.zip`;
const files = [zip, `${zip}.blockmap`];

// 1. Server erreichbar? Version schon veröffentlicht?
let remote;
try {
  remote = ssh(`mkdir -p '${DIR}' && cd '${DIR}' && ls`);
} catch {
  fail(`keine SSH-Verbindung zu ${TARGET}. Schlüssel über ~/.ssh/config oder ERYKIT_UPDATE_KEY angeben.`);
}
if (remote.split('\n').includes(zip)) {
  fail(`Version ${version} liegt schon auf dem Server. Erst die Version hochzählen.`);
}

// 2. Bauen (signiert + notarisiert)
if (!uploadOnly) {
  if (execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim()) {
    fail('Es gibt nicht committete Änderungen. Ein Release soll einem Commit entsprechen.');
  }
  process.env.APPLE_KEYCHAIN_PROFILE ||= 'schmalogames';
  run('npm', ['run', 'dist:zip']);
}

// 3. Prüfen, was hochgeladen wird
for (const f of [...files, 'latest-mac.yml']) {
  if (!existsSync(`release/${f}`)) fail(`release/${f} fehlt.`);
}
const yml = readFileSync('release/latest-mac.yml', 'utf8');
if (!yml.includes(`version: ${version}\n`) || !yml.includes(zip)) {
  fail(`release/latest-mac.yml gehört nicht zu Version ${version}.`);
}
try {
  run('xcrun', ['stapler', 'validate', '-q', 'release/mac-arm64/ERYkit.app'], { stdio: 'ignore' });
} catch {
  fail('Die App in release/mac-arm64 ist nicht notarisiert. Mit APPLE_KEYCHAIN_PROFILE=schmalogames bauen.');
}

// 4. Hochladen: Zip zuerst, latest-mac.yml zuletzt und in einem Schritt getauscht
console.log(`\nLade Version ${version} nach ${TARGET}:${DIR}`);
for (const f of files) scp(`release/${f}`, `${DIR}/${f}`);
const size = ssh(`stat -c %s '${DIR}/${zip}'`).trim();
if (Number(size) !== statSync(`release/${zip}`).size) fail('Das Zip ist auf dem Server unvollständig angekommen.');
scp('release/latest-mac.yml', `${DIR}/latest-mac.yml.next`);
ssh(`cd '${DIR}' && chmod 644 '${zip}' '${zip}.blockmap' latest-mac.yml.next && mv -f latest-mac.yml.next latest-mac.yml`);

console.log(`\nVersion ${version} ist veröffentlicht: ${URL_BASE}/latest-mac.yml`);
