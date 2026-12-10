Pod::Spec.new do |s|
  s.name           = 'PeerSkyDeviceState'
  s.version        = '1.0.0'
  s.summary        = 'Charging, Low Power Mode, heat and free memory, for the phone AI.'
  s.description    = 'Tells the app whether the phone is charging, in Low Power Mode or hot, and how much memory it may still use.'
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

  s.source_files = '**/*.swift'
end
