Pod::Spec.new do |s|
  s.name           = 'PeerSkyShareInbox'
  s.version        = '1.0.0'
  s.summary        = 'Takes the files other apps share to PeerSky.'
  s.description    = 'Moves what the share extension left in the App Group into the app, for PeerChat to send.'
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
