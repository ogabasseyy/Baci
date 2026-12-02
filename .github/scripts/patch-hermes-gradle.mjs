import fs from 'node:fs';

const file = process.argv[2];
if (!file) {
  throw new Error('Usage: node patch-hermes-gradle.mjs <hermes-build.gradle.kts>');
}

const original = 'if (this.path.startsWith("facebook-hermes-")) {';
const updated =
  'if (this.path.startsWith("facebook-hermes-") || this.path.startsWith("meta-hermes-")) {';
const hostCcacheAnchor =
  'cmakeCommandLine = cmakeCommandLine + "-DHERMESVM_HEAP_HV_MODE=HEAP_HV_PREFER32"';
const hostCcacheInjection = `${hostCcacheAnchor}\n  if (System.getenv("BACI_HERMES_CCACHE") == "1") {\n    cmakeCommandLine = cmakeCommandLine + "-DCMAKE_C_COMPILER_LAUNCHER=ccache" + "-DCMAKE_CXX_COMPILER_LAUNCHER=ccache"\n  }`;
const androidCcacheAnchor =
  'arguments("-DHERMESVM_HEAP_HV_MODE=HEAP_HV_PREFER32")';
const androidCcacheInjection = `${androidCcacheAnchor}\n        if (System.getenv("BACI_HERMES_CCACHE") == "1") {\n          arguments("-DCMAKE_C_COMPILER_LAUNCHER=ccache", "-DCMAKE_CXX_COMPILER_LAUNCHER=ccache")\n        }`;

const content = fs.readFileSync(file, 'utf8');
const count = (text) => content.split(text).length - 1;
const archivePatched = count(updated) === 1 && count(original) === 0;
if (!archivePatched && (count(original) !== 1 || count(updated) !== 0)) {
  throw new Error('Unexpected Hermes archive extraction rule');
}

let nextContent = archivePatched ? content : content.replace(original, updated);
if (!nextContent.includes('cmakeCommandLine + "-DCMAKE_C_COMPILER_LAUNCHER=ccache"')) {
  if (nextContent.includes(hostCcacheAnchor)) {
    nextContent = nextContent.replace(hostCcacheAnchor, hostCcacheInjection);
  } else {
    console.warn(
      '::warning::Hermes host ccache anchor not found in hermes-engine/build.gradle.kts; host hermesc will compile without ccache'
    );
  }
}
if (!nextContent.includes('arguments("-DCMAKE_C_COMPILER_LAUNCHER=ccache"')) {
  if (nextContent.includes(androidCcacheAnchor)) {
    nextContent = nextContent.replace(
      androidCcacheAnchor,
      androidCcacheInjection
    );
  } else {
    console.warn(
      '::warning::Hermes Android ccache anchor not found in hermes-engine/build.gradle.kts; Android Hermes will compile without ccache'
    );
  }
}

if (nextContent === content) {
  process.exit(0);
}

// Replace the file atomically: pnpm may hard-link dependency files to its
// shared store, which must not be modified by this release-only workaround.
const temporary = `${file}.${process.pid}.tmp`;
let wroteTemporary = false;
try {
  fs.writeFileSync(temporary, nextContent, {
    mode: fs.statSync(file).mode & 0o777,
    flag: 'wx',
  });
  wroteTemporary = true;
  fs.renameSync(temporary, file);
  wroteTemporary = false;
} finally {
  if (wroteTemporary) {
    fs.rmSync(temporary, { force: true });
  }
}
