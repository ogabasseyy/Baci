import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const swift = spawnSync('swiftc', ['--version'], { encoding: 'utf8' });
test('native intro latch resolves early and late waiters exactly once', { skip: swift.error ? 'Swift compiler unavailable' : false }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'splash-intro-test-'));
  try {
    const main = join(dir, 'main.swift');
    const binary = join(dir, 'test');
    writeFileSync(main, `import Foundation
let latch = IntroLatch()
var results: [String] = []
latch.wait { results.append("first:\\($0)") }
latch.wait { results.append("second:\\($0)") }
precondition(results.isEmpty)
latch.finish(true)
latch.finish(false)
latch.wait { results.append("late:\\($0)") }
precondition(results == ["first:true", "second:true", "late:true"])
let interrupted = IntroLatch()
interrupted.wait { precondition(!$0) }
interrupted.finish(false)
interrupted.finish(true)
interrupted.wait { precondition(!$0) }
`);
    const source = new URL('../../../node_modules/react-native-splash-motion/ios/IntroLatch.swift', import.meta.url).pathname;
    const compile = spawnSync('swiftc', [source, main, '-o', binary], { encoding: 'utf8' });
    assert.equal(compile.status, 0, compile.stderr);
    const run = spawnSync(binary, [], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('native lifecycle preserves intro playback on recreation and marker configuration', () => {
  const root = new URL('../../../node_modules/react-native-splash-motion/', import.meta.url);
  const android = readFileSync(new URL('android/src/main/java/com/margelo/nitro/splashmotion/SplashMotionController.kt', root), 'utf8');
  const install = android.slice(android.indexOf('  fun install('), android.indexOf('  private fun attachOverlay('));
  const attachOverlay = android.slice(android.indexOf('  private fun attachOverlay('), android.indexOf('  /** Moves a still-visible overlay'));
  assert.match(install, /if \(Build\.VERSION\.SDK_INT < Build\.VERSION_CODES\.S\) \{\s*splash\.setOnExitAnimationListener/, 'Android 12+ must skip setOnExitAnimationListener to avoid ActivityThread.syncTransferSplashscreenViewTransaction NPE');
  assert.match(install, /setKeepOnScreenCondition/);
  assert.match(install, /if \(installed\)/);
  assert.ok(install.indexOf('setOnExitAnimationListener') < install.indexOf('if (installed)'), 'pre-API 31 Activities must register the exit listener before recreation returns');
  assert.ok(install.indexOf('setKeepOnScreenCondition') < install.indexOf('if (installed)'), 'each Activity must retain the splash until the overlay is ready');
  assert.match(install, /if \(window !== activity\.window\) \{[\s\S]*?abort\(\)\s*return/, 'Activity recreation must release an overlay attached to the previous window and stop reattaching it');
  assert.match(attachOverlay, /Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.S[\s\S]*?overlay\.post[\s\S]*?player\.play \{ finishIntro\(it\) \}/, 'Android 12+ must start intro playback on overlay.post once overlayReady is true');
  const proguard = readFileSync(new URL('android/proguard-rules.pro', root), 'utf8');
  assert.match(proguard, /-keep class com\.margelo\.nitro\.splashmotion\.HybridSplashMotion \{ \*; \}/, 'R8 must preserve HybridSplashMotion constructor for Nitro JNI');
  assert.match(proguard, /-keep class com\.margelo\.nitro\.splashmotion\.HybridSplashMotionModuleSpec \{ \*; \}/, 'R8 must preserve HybridSplashMotionModuleSpec for Nitro JNI');
  const ios = readFileSync(new URL('ios/LottieSplashPlayer.swift', root), 'utf8');
  const marker = ios.slice(ios.indexOf('if let marker = config.loopMarker'), ios.indexOf('  func remainingLoopTime()', ios.indexOf('if let marker = config.loopMarker')));
  assert.match(marker, /loopMode: \.playOnce/, 'non-looping marker plays once');
  assert.match(marker, /onIntroFinished\(finished\)/, 'marker reports actual completion');
  assert.match(marker, /loopMode: \.loop/, 'looping marker retains its loop behavior');
});


test('the Android system splash releases when missing configuration terminates playback', () => {
  const source = new URL('../../../node_modules/react-native-splash-motion/android/src/main/java/com/margelo/nitro/splashmotion/SplashMotionController.kt', import.meta.url);
  const android = readFileSync(source, 'utf8');
  assert.match(android, /if \(config == null\) \{[^}]*terminated = true[^}]*return/);
  assert.match(android, /setKeepOnScreenCondition \{ !terminated && !overlayReady \}/);
});

test('native splash watchdog releases the recovery screen within fifteen seconds', () => {
  const packageRoot = new URL('../../../node_modules/react-native-splash-motion/', import.meta.url);
  const android = readFileSync(
    new URL('android/src/main/java/com/margelo/nitro/splashmotion/SplashMotionController.kt', packageRoot),
    'utf8'
  );
  const ios = readFileSync(new URL('ios/SplashMotionController.swift', packageRoot), 'utf8');
  assert.match(android, /private const val WATCHDOG_MS = 15_000L/);
  assert.match(android, /main\.postDelayed\(\{ if \(!terminated\) abort\(\) \}, WATCHDOG_MS\)/);
  assert.match(android, /private fun abort\(\) \{[\s\S]*?finishDismiss\(\)/);
  assert.match(android, /private fun finishDismiss\(\) \{[\s\S]*?visible = false/);
  assert.match(
    ios,
    /private static let watchdogSeconds: TimeInterval = 15\s*$/m
  );
  assert.match(ios, /DispatchQueue\.main\.asyncAfter\(deadline: \.now\(\) \+ Self\.watchdogSeconds\) \{ \[weak self\] in[\s\S]*?self\.finishDismiss\(\)/);
  assert.match(ios, /private func finishDismiss\(\)[\s\S]*?setVisible\(false\)/);
});

test('seasonal festive-cap filter retains cap in December, strips it in other months, and preserves unrelated layers and malformed input', { skip: swift.error ? 'Swift compiler unavailable' : false }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'splash-seasonal-test-'));
  try {
    const main = join(dir, 'main.swift');
    const binary = join(dir, 'test');
    writeFileSync(main, `import Foundation
func makeDate(_ year: Int, _ month: Int, _ day: Int) -> Date {
  var comps = DateComponents()
  comps.year = year; comps.month = month; comps.day = day; comps.hour = 12
  return Calendar(identifier: .gregorian).date(from: comps)!
}
func layerNames(_ data: Data) -> [String] {
  let obj = try! JSONSerialization.jsonObject(with: data) as! [String: Any]
  let layers = obj["layers"] as! [[String: Any]]
  return layers.compactMap { $0["nm"] as? String }
}
let sample = #"{"v":"5.7.4","layers":[{"nm":"festive-cap"},{"nm":"logo-mark"},{"nm":"background"}]}"#.data(using: .utf8)!
let decOut = SeasonalSplashFilter.apply(to: sample, date: makeDate(2026, 12, 15))
precondition(layerNames(decOut) == ["festive-cap", "logo-mark", "background"], "December retains festive-cap")
let janOut = SeasonalSplashFilter.apply(to: sample, date: makeDate(2026, 1, 15))
precondition(layerNames(janOut) == ["logo-mark", "background"], "January strips festive-cap and preserves unrelated layers")
let junOut = SeasonalSplashFilter.apply(to: sample, date: makeDate(2026, 6, 15))
precondition(layerNames(junOut) == ["logo-mark", "background"], "June strips festive-cap and preserves unrelated layers")
let malformed = "not-json{".data(using: .utf8)!
precondition(SeasonalSplashFilter.apply(to: malformed, date: makeDate(2026, 1, 15)) == malformed, "Malformed JSON returns original bytes safely")
`);
    const source = new URL('../../../node_modules/react-native-splash-motion/ios/SeasonalSplashFilter.swift', import.meta.url).pathname;
    const compile = spawnSync('swiftc', [source, main, '-o', binary], { encoding: 'utf8' });
    assert.equal(compile.status, 0, compile.stderr);
    const run = spawnSync(binary, [], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('both native players pass seasonally filtered animation data into their Lottie decoders', () => {
  const packageRoot = new URL('../../../node_modules/react-native-splash-motion/', import.meta.url);
  const iosPlayer = readFileSync(new URL('ios/LottieSplashPlayer.swift', packageRoot), 'utf8');
  const androidPlayer = readFileSync(
    new URL('android/src/main/java/com/margelo/nitro/splashmotion/players/LottieSplashPlayer.kt', packageRoot),
    'utf8'
  );
  assert.match(iosPlayer, /let resolvedData = SeasonalSplashFilter\.apply\(to: data\)\s*guard let animation = try\? JSONDecoder\(\)\.decode\(LottieAnimation\.self, from: resolvedData\)/);
  assert.match(androidPlayer, /val resolvedBytes = applySeasonalLayers\(bytes\)\s*val result = LottieCompositionFactory\.fromJsonInputStreamSync\(ByteArrayInputStream\(resolvedBytes\), CACHE_KEY\)/);
  assert.match(androidPlayer, /GregorianCalendar\(\)\.get\(Calendar\.MONTH\)/);
  assert.match(androidPlayer, /month == Calendar\.DECEMBER/);
  assert.match(androidPlayer, /FESTIVE_CAP_LAYER = "festive-cap"/);
  assert.match(androidPlayer, /fun preload\(bytes: ByteArray\) \{\s*val resolvedBytes = applySeasonalLayers\(bytes\)\s*LottieCompositionFactory\.fromJsonInputStream\(ByteArrayInputStream\(resolvedBytes\), CACHE_KEY\)/);
});
