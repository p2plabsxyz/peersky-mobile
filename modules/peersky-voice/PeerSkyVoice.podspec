Pod::Spec.new do |s|
  s.name           = 'PeerSkyVoice'
  s.version        = '1.0.0'
  s.summary        = 'The microphone, voice detection and spoken answers for AI Chat voice mode.'
  s.description    = 'Listens with echo cancellation, hears when someone talks (Silero VAD), speaks answers with sherpa-onnx, and reads the text of PDFs, all on the phone.'
  s.author         = 'P2P Labs'
  s.homepage       = 'https://github.com/p2plabsxyz/peersky-mobile'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.0' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES'
  }

  s.source_files = 'ios/*.swift'
  s.frameworks = 'AVFoundation', 'PDFKit'
  # Voice detection ships with the app: it is 644 KB and needs no download.
  s.resource_bundles = { 'PeerSkyVoice' => ['assets/silero_vad.onnx'] }

  # sherpa-onnx and onnxruntime, built by scripts/build-voice-ios.sh. Without
  # them the module still builds; spoken answers and voice detection then
  # say they are not in this build.
  frameworks = ['ios/Frameworks/SherpaOnnxC.xcframework', 'ios/Frameworks/onnxruntime.xcframework']
  if frameworks.all? { |path| File.exist?(File.join(__dir__, path)) }
    s.vendored_frameworks = frameworks
    s.libraries = 'c++'
  end
end
