# Dartscribe tip detector

| Item | Value |
| --- | --- |
| Publisher | [geforcefan/dartscribe](https://huggingface.co/geforcefan/dartscribe) |
| Artifact | [darts.onnx](https://huggingface.co/geforcefan/dartscribe/resolve/9e1ca72df0c1bfe1ecdc79903ec302b47482a1f2/darts.onnx) |
| Model repository revision | `9e1ca72df0c1bfe1ecdc79903ec302b47482a1f2` |
| SHA-256 | `ddc167227e98365192d8864682704216d52fc1b18614c1e5c5980cd41ee93725` |
| Size | 11,108,915 bytes |
| Publisher's license declaration | AGPL-3.0, see the [pinned model card](https://huggingface.co/geforcefan/dartscribe/blob/9e1ca72df0c1bfe1ecdc79903ec302b47482a1f2/README.md) and [AGPL license text](../LICENSE) |

`npm run models:dartscribe` prepares or verifies the local file. The add-on build runs this step before compiling the application. Browser inference requests the model and ONNX Runtime Web 1.31.1 (MIT) from DartBrain's own origin on demand. The weight and matching WASM assets can be used without access to the publisher or a CDN after installation.

The actual artifact declares `images` as `float32[1,3,1280,1280]` and `output0` as `float32[1,5,33600]`. The input is letterboxed RGB at 114 gray with channels divided by 255, in NCHW order. Output rows are pixel-space box centers, dimensions and tip probability. DartBrain reverses the letterbox and suppresses duplicate anchors before applying the existing lens correction and homography. This detector supplies no board landmarks.

## Reference observations

The existing empty photograph and the three-dart photograph were evaluated in desktop Chromium with the real weight and DartBrain 1280 calibration. At the live default 0.80 tip threshold, Dartscribe detected no tips on either photograph. At 0.10 the empty photograph still had none. The three-dart photograph produced T5 (37.5%), S20 (33.6%) and an outside-ring Miss (11.2%). The established fields are T20, T20 and S20. DartBrain 1280 reproduced all three at 0.80. No pixel-level positions are manually labeled in these reference photographs, so this check establishes field matching only. Keep the existing default model on this evidence.

Run `npm run models:dartscribe` before `npm run test:e2e -- dartscribe-model.spec.ts` to reproduce the actual-file check. Unit tests cover reverse letterbox for portrait and landscape, output shape checks and overlapping boxes for nearby distinct tips. The browser check measures a desktop browser, with no physical iPad or phone attached.
