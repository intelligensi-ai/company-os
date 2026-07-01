#!/usr/bin/env python3
import hashlib
import json
import os
import subprocess
import sys
import tarfile
import tempfile


def run(command):
    subprocess.run(command, check=True)


def output(command):
    return subprocess.check_output(command, text=True).strip()


def image_volumes(image):
    return output(["docker", "image", "inspect", image, "--format", "{{json .Config.Volumes}}"])


def repack_directory(source_dir, output_tar):
    with tarfile.open(output_tar, "w") as tar:
        for name in sorted(os.listdir(source_dir)):
            tar.add(os.path.join(source_dir, name), arcname=name)


def main():
    if len(sys.argv) != 3:
        print("Usage: sanitize-plane-aio-image.py SOURCE_IMAGE TARGET_IMAGE", file=sys.stderr)
        return 2

    source_image = sys.argv[1]
    target_image = sys.argv[2]

    with tempfile.TemporaryDirectory(prefix="plane-aio-image-") as tmp_dir:
        source_tar = os.path.join(tmp_dir, "source.tar")
        sanitized_tar = os.path.join(tmp_dir, "sanitized.tar")
        extracted_dir = os.path.join(tmp_dir, "image")

        os.mkdir(extracted_dir)

        run(["docker", "image", "save", "-o", source_tar, source_image])

        with tarfile.open(source_tar, "r") as tar:
            tar.extractall(extracted_dir)

        manifest_path = os.path.join(extracted_dir, "manifest.json")
        with open(manifest_path, "r", encoding="utf-8") as manifest_file:
            manifest = json.load(manifest_file)

        if len(manifest) != 1:
            raise RuntimeError(f"Expected one image manifest entry, found {len(manifest)}")

        image_manifest = manifest[0]
        old_config_name = image_manifest["Config"]
        old_config_path = os.path.join(extracted_dir, old_config_name)

        with open(old_config_path, "r", encoding="utf-8") as config_file:
            config = json.load(config_file)

        config.pop("Volumes", None)
        for section in ("config", "container_config", "Config", "ContainerConfig"):
            if isinstance(config.get(section), dict):
                config[section].pop("Volumes", None)

        config_bytes = json.dumps(config, separators=(",", ":"), sort_keys=True).encode("utf-8")
        new_config_digest = hashlib.sha256(config_bytes).hexdigest()
        new_config_name = new_config_digest + ".json"
        new_config_path = os.path.join(extracted_dir, new_config_name)

        with open(new_config_path, "wb") as config_file:
            config_file.write(config_bytes)

        if old_config_name != new_config_name:
            os.remove(old_config_path)

        image_manifest["Config"] = new_config_name
        image_manifest["RepoTags"] = [target_image]

        with open(manifest_path, "w", encoding="utf-8") as manifest_file:
            json.dump(manifest, manifest_file, separators=(",", ":"))

        repositories_path = os.path.join(extracted_dir, "repositories")
        if os.path.exists(repositories_path):
            os.remove(repositories_path)

        repack_directory(extracted_dir, sanitized_tar)
        load_output = output(["docker", "image", "load", "-i", sanitized_tar])
        print(load_output)

        loaded_ref = None
        for line in load_output.splitlines():
            if line.startswith("Loaded image ID: "):
                loaded_ref = line.removeprefix("Loaded image ID: ").strip()
            elif line.startswith("Loaded image: "):
                loaded_ref = line.removeprefix("Loaded image: ").strip()

        tag_source = None
        if loaded_ref:
            try:
                if image_volumes(loaded_ref) == "null":
                    tag_source = loaded_ref
            except subprocess.CalledProcessError:
                pass

        if not tag_source:
            try:
                if image_volumes(source_image) == "null":
                    tag_source = source_image
            except subprocess.CalledProcessError:
                pass

        if not tag_source:
            raise RuntimeError(
                "Docker loaded the sanitized archive, but no image with null Config.Volumes "
                f"could be identified. docker load output: {load_output}"
            )

        run(["docker", "image", "tag", tag_source, target_image])

    inspect = image_volumes(target_image)
    if inspect != "null":
        raise RuntimeError(f"Expected sanitized image volumes to be null, got {inspect}")
    print(f"Sanitized {target_image}; Config.Volumes={inspect}")


if __name__ == "__main__":
    sys.exit(main())
