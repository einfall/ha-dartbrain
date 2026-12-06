#!/usr/bin/env python3
"""Export the pinned Dart Sense checkpoint locally and verify PyTorch/ONNX parity."""

import argparse
import copy
import hashlib
import json
from pathlib import Path
import tempfile


CHECKPOINT_SHA256 = 'd96cef1b19096f14137188f5b02924b25abd66707e1163a7b1285f6c703d2181'
CLASSES = ['20', '3', '11', '6', 'dart', '9', '15']
SIZE = 800


def sha256(path):
    with path.open('rb') as handle:
        return hashlib.file_digest(handle, 'sha256').hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('checkpoint', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('images', type=Path, nargs='+')
    args = parser.parse_args()

    if sha256(args.checkpoint) != CHECKPOINT_SHA256:
        parser.error('Checkpoint does not match the documented Dart Sense SHA-256.')
    if args.output.exists() or args.output.suffix.lower() != '.onnx':
        parser.error('Choose the path of a new .onnx file.')

    # Verify the exact original bytes before PyTorch deserializes this pickle-based format.
    import cv2
    import numpy as np
    import onnx
    import onnxruntime as ort
    import torch
    from ultralytics import YOLO

    torch.set_num_threads(2)
    source = YOLO(str(args.checkpoint), task='detect').model.cpu().float().eval()
    names = [str(source.names[i]) for i in range(len(source.names))]
    if names != CLASSES:
        raise ValueError(f'Unexpected checkpoint class map: {names}')
    exportable = copy.deepcopy(source)
    exportable.model[-1].export = True
    exportable.model[-1].format = 'onnx'
    dummy = torch.zeros((1, 3, SIZE, SIZE), dtype=torch.float32)
    with tempfile.TemporaryDirectory(dir=args.output.parent) as temp:
        stage = Path(temp, 'dart-sense.onnx')
        torch.onnx.export(exportable, dummy, str(stage), input_names=['images'], output_names=['predictions'], opset_version=13)
        graph = onnx.load(stage)
        onnx.helper.set_model_props(graph, {
            'dartbrain.checkpoint_sha256': CHECKPOINT_SHA256,
            'dartbrain.classes': json.dumps(names, separators=(',', ':')),
        })
        onnx.checker.check_model(graph)
        onnx.save(graph, stage)
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        session = ort.InferenceSession(str(stage), options, providers=['CPUExecutionProvider'])
        results = []
        for path in args.images:
            image = cv2.imread(str(path))
            if image is None:
                raise ValueError(f'Invalid image: {path.name}')
            height, width = image.shape[:2]
            scale = SIZE / max(width, height)
            # Match browser integer rounding and placement. Both runners receive this exact tensor.
            width = max(1, int(width * scale + .5))
            height = max(1, int(height * scale + .5))
            x, y = (SIZE - width) // 2, (SIZE - height) // 2
            canvas = np.full((SIZE, SIZE, 3), 114, dtype=np.uint8)
            canvas[y:y + height, x:x + width] = cv2.cvtColor(cv2.resize(image, (width, height)), cv2.COLOR_BGR2RGB)
            value = np.ascontiguousarray(canvas.transpose(2, 0, 1)[None], dtype=np.float32) / 255
            with torch.inference_mode():
                original = source(torch.from_numpy(value))[0].numpy()
            exported = session.run(None, {'images': value})[0]
            if original.shape != (1, 11, 13_125) or exported.shape != original.shape:
                raise ValueError(f'Unexpected output tensors: {original.shape} / {exported.shape}')
            box_error = float(np.max(np.abs(original[:, :4] - exported[:, :4])))
            confidence_error = float(np.max(np.abs(original[:, 4:] - exported[:, 4:])))
            if box_error > .01 or confidence_error > .0001:
                raise ValueError(f'Output parity failed on {path.name}: {box_error} px / {confidence_error}')
            old = original[0]
            new = exported[0]
            dart_index = names.index('dart')
            old_dart = (old[4:].argmax(axis=0) == dart_index) & (old[4 + dart_index] >= .25)
            new_dart = (new[4:].argmax(axis=0) == dart_index) & (new[4 + dart_index] >= .25)
            if not np.array_equal(old_dart, new_dart):
                raise ValueError(f'Dart proposal parity failed on {path.name}.')
            results.append({'image': path.name, 'dart_proposals': int(old_dart.sum()),
                            'max_box_error_px': box_error, 'max_confidence_error': confidence_error})

        # Open exclusively so a concurrent export cannot overwrite an existing artifact.
        with args.output.open('xb') as output:
            output.write(stage.read_bytes())
    print(json.dumps({'checkpoint_sha256': CHECKPOINT_SHA256, 'onnx_sha256': sha256(args.output), 'classes': names,
                      'input': list(session.get_inputs()[0].shape), 'output': list(exported.shape),
                      'images': results}, indent=2))


if __name__ == '__main__':
    main()
