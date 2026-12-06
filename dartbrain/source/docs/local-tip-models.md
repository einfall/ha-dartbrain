# Local Dart Sense and DeepDarts models

Open **Einstellungen → Modell → Spitzendetektoren** to see which models your DartBrain instance provides. Those models are ready to select from the same instance on the iPad and on paired phones.

To supply your own file, use the same section on the iPad, or open **Settings → Camera and AI → Lokale Modelle hinzufügen** on the phone running the camera. The browser runs a test inference before storing the file in IndexedDB for the current DartBrain address. The file persists across reloads and takes precedence in that browser.

In **Kameras**, select the camera and choose an available model under **Spitzendetektor dieser Kamera**. The camera must complete inference with the model and see two fresh images of a clear board before showing it as active. DartBrain still decides the field and the number of tips. An experimental model contributes coordinates when its prediction is close to a matching DartBrain tip in the same field.

For independent measurements, open **Kameras → Bildsammlung & Modelltraining → Erkennungsmodelle vergleichen**. The comparison offers models supplied by the instance and files imported in this browser. The importer there uses the same browser storage as the Model tab.

## Private instance setup

The instance owner can place any of the documented model files in `private-models` inside the DartBrain data directory. For the Home Assistant add-on that directory is `/data/private-models` inside the add-on container. Use the filenames `dart-sense.onnx`, `deepdarts_d2.tflite` and `deepdarts_d1.tflite`. Keep the files out of the web root and add-on source tree.

Refresh DartBrain so it checks which files are available to the installation's controller or paired cameras. An available file becomes active on a given camera after inference succeeds there. The devices load the selected file from their DartBrain instance and run the inference locally.

An authenticated Home Assistant panel can use the same files through a configured DartBrain
Ingress proxy. Give the panel a dedicated random 32-byte token, stored as 64 lowercase hexadecimal
characters in the instance's `private-model-proxy` file with mode `0600`. Set the proxy's upstream
`X-DartBrain-Model-Proxy` header from a Home Assistant secret. The proxy must be a trusted settings
client and use `/api/ingress/dartbrain_app`. Direct camera access continues to use the usual device
and board permissions.

## Dart Sense

- Source: [`bnww/dart-sense`, commit `6cbcb9192c30157415a8ef8658ece17cda044a85`](https://github.com/bnww/dart-sense/tree/6cbcb9192c30157415a8ef8658ece17cda044a85). Use the pinned [`weights.pt`](https://github.com/bnww/dart-sense/blob/6cbcb9192c30157415a8ef8658ece17cda044a85/weights.pt).
- Checkpoint SHA-256 `d96cef1b19096f14137188f5b02924b25abd66707e1163a7b1285f6c703d2181`.
- The [README](https://github.com/bnww/dart-sense/blob/6cbcb9192c30157415a8ef8658ece17cda044a85/README.md) restricts distribution. The [license file](https://github.com/bnww/dart-sense/blob/6cbcb9192c30157415a8ef8658ece17cda044a85/LICENSE.md) says CC BY-NC 4.0 and grants noncommercial redistribution. The DartBrain repository and add-on ship neither the checkpoint nor its export.

On an x86-64 Linux machine with Python 3.11, prepare an isolated environment. The versions below are the ones used for the CPU export verification.

```sh
python3.11 -m venv .venv
. .venv/bin/activate
python -m pip install --index-url https://download.pytorch.org/whl/cpu 'torch==2.2.2+cpu' 'torchvision==0.17.2+cpu'
python -m pip install 'numpy==1.26.4' 'opencv-python-headless==4.9.0.80' 'onnx==1.16.2' 'onnxruntime==1.18.1' 'Pillow==10.4.0' 'matplotlib==3.8.4' 'PyYAML==6.0.2' 'requests==2.32.4' 'scipy==1.12.0' 'tqdm==4.66.5' 'pandas==2.2.3' 'seaborn==0.13.2' 'psutil==5.9.8' 'py-cpuinfo==9.0.0'
python -m pip install --no-deps 'ultralytics==8.0.182'
python scripts/export-dart-sense.py weights.pt dart-sense.onnx tests/media/board-empty.jpg tests/media/board-three-darts.jpg
```

The exporter checks the original hash before PyTorch deserializes the checkpoint. It reads class names from the original, exports a static CPU graph with opset 13, checks the raw outputs and dart proposals at 25% on identical input tensors, and prints a receipt containing SHA-256 and measured deviations. Supply additional images after the output path to extend the parity check. Treat the printed receipt as the identity of your particular export. Import `dart-sense.onnx` in DartBrain. The verified export used SHA-256 `764bfe002688e5cf9c7b91fdd3af2b0f529128e4b4ab6836b05343fcafe616c4`.

The test confirmed Float32 input `[1,3,800,800]`, output `[1,11,13125]`, normalized RGB, and the checkpoint class order `20, 3, 11, 6, dart, 9, 15`. Output centers and widths are in padded pixels. The two reference photos had 0 and 13 dart proposals in both PyTorch and ONNX before duplicate filtering. The largest raw coordinate difference was 0.00171 model pixels and the largest confidence difference was 0.00000206.

## DeepDarts D2 and D1

- Original work: [`wmcnally/deep-darts`, commit `d064a823f04476b13b036511bbf21be2d541ec68`](https://github.com/wmcnally/deep-darts/tree/d064a823f04476b13b036511bbf21be2d541ec68).
- Converted files: [`iambhabha/Dart-Vision`, commit `ec4f4daf264083a8fd4dda404d2bf17a7cfd4fb6`](https://github.com/iambhabha/Dart-Vision/tree/ec4f4daf264083a8fd4dda404d2bf17a7cfd4fb6/deepdarts_models). A redistributable license for the converted weights could not be established. Supply your own files for private use. DartBrain does not bundle them.

| File | SHA-256 | Intended comparison |
| --- | --- | --- |
| `deepdarts_d2.tflite` | `395cde242447371b5fa8fb37af1117de8425513461db6c3f119bcb5efb279975` | Angled camera views |
| `deepdarts_d1.tflite` | `8bcaa21b54b053649a4b93929a5e97426e8d4f2eeeee3d749ef77a856df91a3b` | Near-frontal, fixed camera views |

Both files ran in TFLite 2.14 and in Chromium's LiteRT WASM backend. The actual input is Float32 `[1,800,800,3]`, RGB values between zero and one, with a white letterbox as in the original DeepDarts pipeline. The actual two heads are `[1,50,50,30]` and `[1,25,25,30]`. Despite the converted project's description, these output tensors already contain normalized box centers, dimensions and probabilities. Applying grid offsets or sigmoid again gave false candidates even on an empty image. The common decoder follows the output handling in the original project's pinned [`yolov4==2.0.3`](https://pypi.org/project/yolov4/2.0.3/) package. Confidence is objectness times the strongest class probability, with same-class distance-IoU suppression. Class 0 is the dart and classes 1–4 are the calibration points. The comparison projects only the dart centers with the common DartBrain calibration.

## Same-calibration smoke comparison

These are desktop Chromium CPU/WASM results using the two bundled photos, with the three labelled fields S20, T20 and T20 and the DartBrain 1280 calibration for each image. The shared minimum confidence was 25%. Median and p95 use two measured frames after two warmup runs. The reference photos do not supply marked coordinates for a position-error measurement.

| Model | Correct fields | Missing tips | Extra tips | Median / p95 |
| --- | ---: | ---: | ---: | ---: |
| Dart Sense | 2 / 3 | 0 | 0 | 577 / 580 ms |
| DeepDarts D2 | 0 / 3 | 2 | 3 | 387 / 387 ms |
| DeepDarts D1 | 0 / 3 | 2 | 2 | 382 / 383 ms |

Dart Sense classified one T20 as T5. Both DeepDarts variants reported false tips in the empty reference photo. These two photos support a smoke test of the integrations. A representative iPad USB comparison needs separate labelled pictures and complete sequences from that hardware.
