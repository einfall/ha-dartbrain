#!/usr/bin/env python3
"""Export original PNGs and a versioned label manifest, including legacy single annotations."""
import argparse
import hashlib
import json
import re
import shutil
import sqlite3
import tempfile
from pathlib import Path


def export(database: Path, destination: Path) -> int:
    modern = database.parent / "training-collections.sqlite"
    chosen = modern if modern.is_file() else database
    if not chosen.is_file():
        raise ValueError(f"Trainingsdatenbank nicht gefunden: {database}")
    if destination.exists():
        raise ValueError(f"Bitte einen neuen Zielordner angeben: {destination}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    working = Path(tempfile.mkdtemp(prefix=".dartbrain-export-", dir=destination.parent))
    legacy = None
    try:
        (working / "images").mkdir()
        (working / "before").mkdir()
        connection = sqlite3.connect(chosen.resolve().as_uri() + "?mode=ro", uri=True)
        try:
            connection.execute("BEGIN")
            v2 = connection.execute("SELECT 1 FROM sqlite_master WHERE name='capture_images'").fetchone()
            count = 0
            with (working / "manifest.jsonl").open("w", encoding="utf-8") as manifest:
                if v2:
                    for image_id, metadata, digest, legacy_id in connection.execute("SELECT id,json,hash,legacyId FROM capture_images WHERE role='after' ORDER BY rowid"):
                        if not re.fullmatch(r"[a-zA-Z0-9_-]+", image_id):
                            raise ValueError("Ungültige Bild-ID im Archiv")
                        item = json.loads(metadata)
                        item.update(format="dartbrain-training", version=2, image=f"images/{image_id}.png")
                        if digest:
                            copy_original(chosen.parent, digest, working / item["image"])
                            item["sha256"] = digest
                        else:
                            if legacy is None:
                                legacy = sqlite3.connect((chosen.parent / "training.sqlite").resolve().as_uri() + "?mode=ro", uri=True)
                            image = legacy.execute("SELECT image FROM samples WHERE dartId=?", (legacy_id,)).fetchone()
                            if not image:
                                raise ValueError("Bisheriges Originalbild fehlt")
                            (working / item["image"]).write_bytes(image[0])
                        before = connection.execute("SELECT i.json,i.hash,i.legacyId FROM capture_images i JOIN capture_before_links l ON l.beforeId=i.id WHERE l.afterId=?", (image_id,)).fetchone()
                        if before and before[1]:
                            name = f"before/{image_id}.png"
                            copy_original(chosen.parent, before[1], working / name)
                            prior = json.loads(before[0])
                            item["before"] = {"image": name, "sha256": before[1], "metadata": prior["geometry"], "capturedAt": prior["capturedAt"]}
                        manifest.write(json.dumps(item, ensure_ascii=False, allow_nan=False) + "\n")
                        count += 1
                else:
                    for dart_id, sample_json, frame_json, image in connection.execute("SELECT dartId,sample,metadata,image FROM samples ORDER BY capturedAt,dartId"):
                        if not re.fullmatch(r"[a-zA-Z0-9_-]+", dart_id):
                            raise ValueError("Ungültige Wurf-ID im Archiv")
                        sample = json.loads(sample_json)
                        sample.update(format="dartbrain-training", version=1, metadata=json.loads(frame_json), image=f"images/{dart_id}.png")
                        (working / sample["image"]).write_bytes(image)
                        manifest.write(json.dumps(sample, ensure_ascii=False, allow_nan=False) + "\n")
                        count += 1
        finally:
            connection.close()
            if legacy:
                legacy.close()
        working.rename(destination)
        return count
    finally:
        if working.exists():
            shutil.rmtree(working)


def copy_original(directory: Path, digest: str, target: Path) -> None:
    if not re.fullmatch(r"[a-f0-9]{64}", digest):
        raise ValueError("Ungültige Originalbild-Referenz")
    source = directory / "training-archive" / (digest + ".png")
    shutil.copyfile(source, target)
    with target.open("rb") as copied:
        if hashlib.file_digest(copied, "sha256").hexdigest() != digest:
            raise ValueError("Originalbild im Archiv ist beschädigt")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path, help="training.sqlite (bisherig) oder training-collections.sqlite")
    parser.add_argument("destination", type=Path, help="Neuer Zielordner für PNGs und manifest.jsonl")
    args = parser.parse_args()
    try:
        print(f"{export(args.database, args.destination)} Trainingsbilder exportiert.")
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.exit(1, f"Export fehlgeschlagen: {error}\n")
