import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const INIT_SCRIPT = fileURLToPath(
  new URL('./android-ccache.init.gradle', import.meta.url),
);
const GRADLEW_FALLBACK = fileURLToPath(
  new URL('../../apps/mobile-storefront/android/gradlew', import.meta.url),
);

export function resolveGradleCommand() {
  const probe = spawnSync('gradle', ['--version'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (probe.status === 0) return 'gradle';
  return GRADLEW_FALLBACK;
}

function writeFakeAndroidBuildSrc(buildSrcDir) {
  const groovyDir = join(buildSrcDir, 'src', 'main', 'groovy', 'fakeandroid');
  const pluginsDir = join(
    buildSrcDir,
    'src',
    'main',
    'resources',
    'META-INF',
    'gradle-plugins',
  );
  mkdirSync(groovyDir, { recursive: true });
  mkdirSync(pluginsDir, { recursive: true });

  writeFileSync(join(buildSrcDir, 'build.gradle'), `plugins { id 'groovy' }\n`);
  writeFileSync(
    join(pluginsDir, 'com.android.application.properties'),
    'implementation-class=fakeandroid.FakeAndroidAppPlugin\n',
  );
  writeFileSync(
    join(pluginsDir, 'com.android.library.properties'),
    'implementation-class=fakeandroid.FakeAndroidLibPlugin\n',
  );

  writeFileSync(
    join(groovyDir, 'FakeAndroidPlugins.groovy'),
    `package fakeandroid

import org.gradle.api.Plugin
import org.gradle.api.Project

class FakeCmakePathConfig {
  Object path = null
}

class FakeExternalNativeBuild {
  FakeCmakePathConfig cmake = new FakeCmakePathConfig()
}

class FakeDefaultCmakeConfig {
  List<Object> arguments = new ArrayList<>()
}

class FakeDefaultExternalNativeBuild {
  FakeDefaultCmakeConfig cmake = new FakeDefaultCmakeConfig()
}

class FakeDefaultConfig {
  FakeDefaultExternalNativeBuild externalNativeBuild = new FakeDefaultExternalNativeBuild()
}

class FakeAndroidExtension {
  FakeExternalNativeBuild externalNativeBuild = new FakeExternalNativeBuild()
  FakeDefaultConfig defaultConfig = new FakeDefaultConfig()
}

class FakeAndroidComponentsExtension {
  final FakeAndroidExtension androidExtension
  final List<Closure> callbacks = []

  FakeAndroidComponentsExtension(FakeAndroidExtension androidExtension) {
    this.androidExtension = androidExtension
  }

  void finalizeDsl(Closure callback) {
    callbacks.add(callback)
  }

  void runCallbacks() {
    callbacks.each { it.call(androidExtension) }
  }
}

abstract class BaseFakeAndroidPlugin implements Plugin<Project> {
  @Override
  void apply(Project project) {
    def androidExt = new FakeAndroidExtension()
    project.extensions.add('android', androidExt)
    if (!project.hasProperty('disableAndroidComponents')) {
      def componentsExt = new FakeAndroidComponentsExtension(androidExt)
      project.extensions.add('androidComponents', componentsExt)
      project.afterEvaluate {
        componentsExt.runCallbacks()
      }
    }
  }
}

class FakeAndroidAppPlugin extends BaseFakeAndroidPlugin {}
class FakeAndroidLibPlugin extends BaseFakeAndroidPlugin {}
`,
  );
}

export function createCcacheFixtureProject(rootDir) {
  writeFakeAndroidBuildSrc(join(rootDir, 'buildSrc'));

  writeFileSync(
    join(rootDir, 'settings.gradle'),
    `rootProject.name = 'ccache-init-fixture'
include(
  ':app-with-components',
  ':app-after-evaluate',
  ':lib-with-cmake',
  ':lib-no-cmake',
  ':lib-after-evaluate',
  ':lib-preset-launchers',
  ':lib-partial-preset',
  ':lib-null-cmake-args'
)
includeBuild('included-native')
`,
  );

  writeFileSync(
    join(rootDir, 'build.gradle'),
    `subprojects {
  afterEvaluate {
    tasks.register('reportLaunchers') {
      doLast {
        def cmakeArgs = project.extensions.findByName('android')?.defaultConfig?.externalNativeBuild?.cmake?.arguments
        def serialized = cmakeArgs == null
          ? 'NULL'
          : cmakeArgs.collect { "\${it.getClass().getName()}=\${it}" }.join('|')
        println "LAUNCHER_REPORT::\${project.path}::\${serialized}"
      }
    }
  }
}
tasks.register('verifyAll') {
  dependsOn subprojects.collect { "\${it.path}:reportLaunchers" }
  dependsOn gradle.includedBuild('included-native').task(':reportLaunchers')
}
`,
  );

  const subprojects = {
    'app-with-components': `apply plugin: 'com.android.application'\n`,
    'app-after-evaluate': `ext.disableAndroidComponents = true\napply plugin: 'com.android.application'\n`,
    'lib-with-cmake': `apply plugin: 'com.android.library'\nandroid.externalNativeBuild.cmake.path = file('CMakeLists.txt')\n`,
    'lib-no-cmake': `apply plugin: 'com.android.library'\n`,
    'lib-after-evaluate': `ext.disableAndroidComponents = true\napply plugin: 'com.android.library'\nandroid.externalNativeBuild.cmake.path = file('CMakeLists.txt')\n`,
    'lib-preset-launchers': `apply plugin: 'com.android.library'
android.externalNativeBuild.cmake.path = file('CMakeLists.txt')
android.defaultConfig.externalNativeBuild.cmake.arguments.add('-DCMAKE_C_COMPILER_LAUNCHER=/custom/c')
android.defaultConfig.externalNativeBuild.cmake.arguments.add('-DCMAKE_CXX_COMPILER_LAUNCHER=/custom/cxx')
`,
    'lib-partial-preset': `apply plugin: 'com.android.library'
android.externalNativeBuild.cmake.path = file('CMakeLists.txt')
android.defaultConfig.externalNativeBuild.cmake.arguments.add('-DCMAKE_C_COMPILER_LAUNCHER=/custom/c')
`,
    'lib-null-cmake-args': `apply plugin: 'com.android.library'
android.externalNativeBuild.cmake.path = file('CMakeLists.txt')
android.defaultConfig.externalNativeBuild.cmake.arguments = null
`,
  };

  for (const [name, content] of Object.entries(subprojects)) {
    const dir = join(rootDir, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'build.gradle'), content);
  }

  const includedDir = join(rootDir, 'included-native');
  writeFakeAndroidBuildSrc(join(includedDir, 'buildSrc'));
  writeFileSync(
    join(includedDir, 'settings.gradle'),
    `rootProject.name = 'included-native'\n`,
  );
  writeFileSync(
    join(includedDir, 'build.gradle'),
    `apply plugin: 'com.android.library'
android.externalNativeBuild.cmake.path = file('CMakeLists.txt')
tasks.register('reportLaunchers') {
  doLast {
    def cmakeArgs = project.extensions.findByName('android')?.defaultConfig?.externalNativeBuild?.cmake?.arguments
    def serialized = cmakeArgs == null
      ? 'NULL'
      : cmakeArgs.collect { "\${it.getClass().getName()}=\${it}" }.join('|')
    println "LAUNCHER_REPORT::included-native::\${serialized}"
  }
}
`,
  );
}

export function runCcacheFixture(rootDir, gradleCmd, extraEnv) {
  const env = { ...process.env };
  delete env.BACI_ANDROID_CCACHE;
  delete env.BACI_CCACHE_BIN;
  Object.assign(env, extraEnv);

  const result = spawnSync(
    gradleCmd,
    ['--no-daemon', '--quiet', '--init-script', INIT_SCRIPT, 'verifyAll'],
    {
      cwd: rootDir,
      encoding: 'utf8',
      env,
      timeout: 120_000,
    },
  );
  assert.equal(
    result.status,
    0,
    `Gradle failed (status=${result.status}):\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`,
  );

  const report = new Map();
  for (const line of result.stdout.split(/\r?\n/)) {
    if (!line.startsWith('LAUNCHER_REPORT::')) continue;
    const [, projectKey, rawEntries] = line.split('::');
    if (rawEntries === 'NULL') {
      report.set(projectKey, null);
    } else if (rawEntries === '') {
      report.set(projectKey, []);
    } else {
      report.set(
        projectKey,
        rawEntries.split('|').map((entry) => {
          const eqIndex = entry.indexOf('=');
          return {
            type: entry.slice(0, eqIndex),
            value: entry.slice(eqIndex + 1),
          };
        }),
      );
    }
  }
  return report;
}
