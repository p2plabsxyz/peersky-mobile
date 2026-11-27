# sherpa-onnx's native code makes its classes and reads their fields by name
# (SpeechSegment, GeneratedAudio, the configs), and its AAR ships no keep
# rules: with R8 on, the release app closed the moment voice detection heard
# talk ("no non-static method SpeechSegment.<init>(J[F)V").
-keep class com.k2fsa.sherpa.onnx.** { *; }

# The callback it calls while it speaks, by name and signature
# (SpeechBackends.kt SpeechProgress): "no non-static method
# ...ExternalSyntheticLambda0.invoke([F)Ljava/lang/Integer;" closed the app
# the moment an answer was to be spoken.
-keep class xyz.p2plabs.peersky.voice.SpeechProgress { *; }
