Pod::Spec.new do |s|
  s.name = 'BaciQuizAppCheck'
  s.version = '1.0.0'
  s.summary = 'Limited-use App Attest tokens for quiz admission'
  s.description = s.summary
  s.author = 'Baci'
  s.homepage = 'https://usebaci.com'
  s.license = 'Proprietary'
  s.source = { :git => 'https://github.com/ogabasseyy/Baci.git' }
  s.platform = :ios, '16.4'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'FirebaseAppCheck', '12.10.0'
  s.source_files = '*.swift'
end
