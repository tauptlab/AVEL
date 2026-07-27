#!/usr/bin/env python3
"""Run the pinned OpenCV HOG people detector over FFmpeg-extracted frames."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import cv2


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--frames-dir", required=True)
    parser.add_argument("--output", required=True)
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    manifest: dict[str, Any] = json.loads(
        Path(args.manifest).read_text(encoding="utf-8")
    )
    expected_version = manifest["detector"]["opencv_version"]
    if cv2.__version__ != expected_version:
        raise RuntimeError(
            f"OpenCV {expected_version} is required; found {cv2.__version__}."
        )

    frame_numbers: list[int] = manifest["sampling"]["frames"]
    frame_paths = sorted(Path(args.frames_dir).glob("sample-*.png"))
    if len(frame_paths) != len(frame_numbers):
        raise RuntimeError(
            f"Expected {len(frame_numbers)} PNG frames, found {len(frame_paths)}."
        )

    detector = cv2.HOGDescriptor()
    detector.setSVMDetector(cv2.HOGDescriptor_getDefaultPeopleDetector())
    frames: list[dict[str, Any]] = []

    for frame_number, frame_path in zip(frame_numbers, frame_paths, strict=True):
        image = cv2.imread(str(frame_path), cv2.IMREAD_COLOR)
        if image is None:
            raise RuntimeError(f"Unable to read {frame_path}.")
        rectangles, weights = detector.detectMultiScale(
            image,
            winStride=tuple(manifest["detector"]["win_stride"]),
            padding=tuple(manifest["detector"]["padding"]),
            scale=manifest["detector"]["scale"],
        )
        detections = [
            {
                "xywh": [int(value) for value in rectangle],
                "raw_score": round(float(score), 6),
            }
            for rectangle, score in zip(rectangles, weights, strict=True)
        ]
        frames.append(
            {
                "frame": frame_number,
                "file": frame_path.name,
                "width": int(image.shape[1]),
                "height": int(image.shape[0]),
                "detections": detections,
            }
        )

    output = {
        "opencv_version": cv2.__version__,
        "frames": frames,
    }
    Path(args.output).write_text(
        json.dumps(output, indent=2) + "\n",
        encoding="utf-8",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
