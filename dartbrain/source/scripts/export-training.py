#!/usr/bin/env python3
"""Export one consistent SQLite snapshot to full-resolution PNGs and a JSONL label manifest."""
import argparse
import json
import re
import shutil
import sqlite3
import tempfile
from pathlib import Path


def export(database: Path, destination: Path) -> int:
    if not database.is_file():
        raise ValueError(f"Trainingsdatenbank nicht gefunden: {database}")
    if destination.exists():
        raise ValueError(f"Bitte einen neuen Zielordner angeben: {destination}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    working = Path(tempfile.mkdtemp(prefix=".dartbrain-export-", dir=destination.parent))
    try:
        images = working / "images"
        images.mkdir()
        count = 0
        connection = sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)
        try:
            connection.execute("BEGIN")
            cursor = connection.execute("SELECT dartId, sample, metadata, image FROM samples ORDER BY capturedAt,dartId")
            with (working / "manifest.jsonl").open("w", encoding="utf-8") as manifest:
                for dart_id, sample_json, frame_json, image in cursor:
                    if not re.fullmatch(r"[a-zA-Z0-9_-]+", dart_id):
                        raise ValueError("Ungültige Wurf-ID im Archiv")
                    sample = json.loads(sample_json)
                    sample["metadata"] = json.loads(frame_json)
                    sample["image"] = f"images/{dart_id}.png"
                    (working / sample["image"]).write_bytes(image)
                    manifest.write(json.dumps(sample, ensure_ascii=False, allow_nan=False) + "\n")
                    count += 1
        finally:
            connection.close()
        working.rename(destination)
        return count
    finally:
        if working.exists():
            shutil.rmtree(working)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path, help="DartBrain-Datenverzeichnis/training.sqlite")
    parser.add_argument("destination", type=Path, help="Neuer Zielordner für Bilder und manifest.jsonl")
    args = parser.parse_args()
    try:
        print(f"{export(args.database, args.destination)} Trainingsbilder exportiert.")
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.exit(1, f"Export fehlgeschlagen: {error}\n")
