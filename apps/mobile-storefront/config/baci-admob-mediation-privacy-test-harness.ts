import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface PrivacyVector {
  name: string;
  entries: Record<string, string | number | boolean>;
  expected: 'true' | 'false' | 'null';
}

export function hasCommand(cmd: string): boolean {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function findGradleKotlinJars(): {
  classpath: string;
  stdlib: string;
} | null {
  const cacheRoot = path.join(
    os.homedir(),
    '.gradle/caches/modules-2/files-2.1'
  );
  const root = path.join(cacheRoot, 'org.jetbrains.kotlin');
  if (!existsSync(root)) return null;

  const pickJar = (
    groupDir: string,
    artifact: string,
    exactVer?: string
  ): string | null => {
    const dir = path.join(groupDir, artifact);
    if (!existsSync(dir)) return null;
    const versions = exactVer ? [exactVer] : readdirSync(dir).sort().reverse();
    for (const ver of versions) {
      const verDir = path.join(dir, ver);
      if (!existsSync(verDir)) continue;
      for (const hash of readdirSync(verDir)) {
        const hashDir = path.join(verDir, hash);
        const jar = readdirSync(hashDir).find(
          (f) =>
            f.endsWith('.jar') &&
            !f.endsWith('-sources.jar') &&
            !f.endsWith('-javadoc.jar')
        );
        if (jar) return path.join(hashDir, jar);
      }
    }
    return null;
  };

  for (const ver of ['2.2.21', '2.2.10', '2.2.0', '2.1.20']) {
    const compiler = pickJar(root, 'kotlin-compiler-embeddable', ver);
    const stdlib =
      pickJar(root, 'kotlin-stdlib', ver) ?? pickJar(root, 'kotlin-stdlib');
    const reflect =
      pickJar(root, 'kotlin-reflect', ver) ?? pickJar(root, 'kotlin-reflect');
    const scriptRt =
      pickJar(root, 'kotlin-script-runtime', ver) ??
      pickJar(root, 'kotlin-script-runtime');
    const daemon =
      pickJar(root, 'kotlin-daemon-embeddable', ver) ??
      pickJar(root, 'kotlin-daemon-embeddable');
    if (compiler && stdlib && reflect) {
      const coroutines = pickJar(
        path.join(cacheRoot, 'org.jetbrains.kotlinx'),
        'kotlinx-coroutines-core-jvm'
      );
      const annotations = pickJar(
        path.join(cacheRoot, 'org.jetbrains'),
        'annotations'
      );
      const trove = pickJar(
        path.join(cacheRoot, 'org.jetbrains.intellij.deps'),
        'trove4j'
      );
      const jars = [
        compiler,
        stdlib,
        reflect,
        scriptRt,
        daemon,
        coroutines,
        annotations,
        trove,
      ].filter((j): j is string => Boolean(j));
      const runtimeLibs = [stdlib, annotations]
        .filter((j): j is string => Boolean(j))
        .join(':');
      return { classpath: jars.join(':'), stdlib: runtimeLibs };
    }
  }
  return null;
}

export function executeSwiftDecoderVectors(
  vectors: PrivacyVector[]
): Record<string, string> {
  const swiftDecoder = readFileSync(
    path.resolve(__dirname, 'baci-admob-mediation.swift'),
    'utf8'
  ).replace(
    /private func configureBaciAdMobMediationTracking\(\)[\s\S]*?private func resolveBaciUsPrivacyOptOut/,
    'private enum BaciGppDecodeState { case optedOut, consented, notApplicable, corrupt }\nprivate func resolveBaciUsPrivacyOptOut'
  );

  const harness = `import Foundation
${swiftDecoder}
struct CaseItem: Decodable { let name: String; let entries: [String: Val] }
struct Val: Decodable {
  let raw: Any
  init(from decoder: Decoder) throws {
    let c = try decoder.singleValueContainer()
    if let b = try? c.decode(Bool.self) { raw = b; return }
    if let i = try? c.decode(Int.self) { raw = i; return }
    if let s = try? c.decode(String.self) { raw = s; return }
    throw DecodingError.dataCorruptedError(in: c, debugDescription: "bad")
  }
}
let items = try JSONDecoder().decode([CaseItem].self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
var out: [String: String] = [:]
for item in items {
  let suite = "com.ogabassey.gpp.\\(UUID().uuidString)"
  let defs = UserDefaults(suiteName: suite)!
  defs.removePersistentDomain(forName: suite)
  for (k, v) in item.entries { defs.set(v.raw, forKey: k) }
  out[item.name] = resolveBaciUsPrivacyOptOut(defaults: defs).map { $0 ? "true" : "false" } ?? "null"
  defs.removePersistentDomain(forName: suite)
}
print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
`;

  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'baci-gpp-swift-'));
  try {
    const src = path.join(tempDir, 'main.swift');
    const bin = path.join(tempDir, 'main');
    const data = path.join(tempDir, 'cases.json');
    writeFileSync(src, harness);
    writeFileSync(data, JSON.stringify(vectors));
    execFileSync('swiftc', [src, '-o', bin], { stdio: 'pipe' });
    return JSON.parse(
      execFileSync(bin, [data], { encoding: 'utf8' }).trim()
    ) as Record<string, string>;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

export function executeKotlinDecoderVectors(
  vectors: PrivacyVector[],
  hasKotlinc: boolean,
  gradleJars: { classpath: string; stdlib: string } | null
): Record<string, string> {
  const ktDecoder = readFileSync(
    path.resolve(__dirname, 'baci-admob-mediation.kt'),
    'utf8'
  ).replace(
    /private var baciMediationPrefsListener[\s\S]*?private fun resolveBaciUsPrivacyOptOut/,
    'private fun resolveBaciUsPrivacyOptOut'
  );

  const caseLines = vectors
    .map((c, idx) => {
      const pairs = Object.entries(c.entries)
        .map(([k, v]) =>
          typeof v === 'string'
            ? `${JSON.stringify(k)} to ${JSON.stringify(v)}`
            : `${JSON.stringify(k)} to ${String(v)}`
        )
        .join(', ');
      return `  println("${idx}=" + (resolveBaciUsPrivacyOptOut(mapOf(${pairs}))?.toString() ?: "null"))`;
    })
    .join('\n');

  const harness = `${ktDecoder}\nfun main() {\n${caseLines}\n}\n`;
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'baci-gpp-kt-'));
  try {
    const src = path.join(tempDir, 'Main.kt');
    const jar = path.join(tempDir, 'main.jar');
    writeFileSync(src, harness);
    let stdout = '';
    if (hasKotlinc) {
      execFileSync('kotlinc', [src, '-include-runtime', '-d', jar], {
        stdio: 'pipe',
      });
      stdout = execFileSync('java', ['-jar', jar], { encoding: 'utf8' });
    } else if (gradleJars) {
      execFileSync(
        'java',
        [
          '-cp',
          gradleJars.classpath,
          'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
          src,
          '-no-stdlib',
          '-cp',
          gradleJars.stdlib,
          '-d',
          jar,
        ],
        { stdio: 'pipe' }
      );
      stdout = execFileSync(
        'java',
        ['-cp', `${jar}:${gradleJars.stdlib}`, 'MainKt'],
        { encoding: 'utf8' }
      );
    }
    const indexed = Object.fromEntries(
      stdout
        .trim()
        .split('\n')
        .map((line) => line.split('='))
    ) as Record<string, string>;
    return Object.fromEntries(
      vectors.map((c, idx) => [c.name, indexed[String(idx)] ?? ''])
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}
