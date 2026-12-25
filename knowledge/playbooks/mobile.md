# Mobile App Pentest Playbook (Android / iOS)

## Android (APK)
1. Acquire the APK (Play Store / APKMirror / ApkPure) and verify the package hash.
2. Decompile: `jadx -d out app.apk`, `apktool d app.apk` for resources and manifest.
3. Manifest review: exported activities/services/receivers/providers, `android:debuggable`, `usesCleartextTraffic`, deep links / intent filters.
4. Secrets: grep decompiled code and resources for AWS keys, Google API keys, Firebase URLs, JWTs, hardcoded passwords, backend hostnames.
5. Network security config: trust anchors, cleartext exceptions, certificate pinning (pin-set in network_security_config / OkHttp CertificatePinner).
6. Runtime: Frida scripts (SSL pinning bypass, root detection bypass, method hooking); capture traffic via mitmproxy.
7. Storage: SharedPreferences, SQLite, files directory, external storage, Keychain (iOS) for tokens.

## iOS (IPA)
1. Decrypt the IPA (App Store binaries are FairPlay-encrypted), extract with `unzip`.
2. Info.plist: ATS exceptions (`NSAllowsArbitraryLoads`), URL schemes, associated domains, entitlements.
3. Static analysis: class-dump / Hopper / Ghidra; grep strings for secrets, endpoints, keys.
4. Runtime: Frida (iOS), objection; SSL pinning bypass via SSL Kill Switch 2 / Frida hooks.
5. Deep links / universal links: hijackable schemes, OAuth redirect handling.

## High-value findings
Hardcoded secrets, insecure storage, cleartext traffic, weak TLS/pinning, exported components reachable by other apps, deep-link auth bypass, debuggable builds, improper WebView settings (JS bridge, file access).
