"""Unreal MCP helpers for post-processing staged fetch packages before copying.

Supports:
- Clearing mesh material slots (--mesh-only) so copied meshes hold zero dangling /Game material references.
- Exporting oversized Texture2D assets for external downscaling and reimporting them in place (--max-tex)
  while preserving compression settings, sRGB, normal-map flags, and LOD/sampler settings.
"""

from pathlib import Path

PACKAGE_SUFFIXES = (".uasset", ".umap", ".ubulk", ".uexp", ".uptnl")
DEFAULT_MATERIAL = "/Engine/EngineMaterials/WorldGridMaterial"
PRESERVED_TEXTURE_PROPERTIES = (
    "compression_settings",
    "srgb",
    "lod_group",
    "flip_green_channel",
    "mip_gen_settings",
    "address_x",
    "address_y",
    "filter",
    "max_texture_size",
)


def package_bytes(content_dir, package):
    rel = package[len("/Game/"):]
    return sum(
        path.stat().st_size
        for path in Path(content_dir).glob(rel + ".*")
        if path.is_file() and path.suffix in PACKAGE_SUFFIXES
    )


def clear_mesh_materials(registry, packages):
    """Replaces every material slot on staged StaticMesh and SkeletalMesh assets with an engine default."""
    default_mat = unreal.EditorAssetLibrary.load_asset(DEFAULT_MATERIAL)
    cleared = 0
    for package in packages:
        for data in registry.get_assets_by_package_name(package) or []:
            asset = data.get_asset()
            if isinstance(asset, unreal.StaticMesh):
                field = "static_materials"
            elif isinstance(asset, unreal.SkeletalMesh):
                field = "materials"
            else:
                continue
            slots = list(asset.get_editor_property(field))
            changed = False
            for slot in slots:
                if slot.get_editor_property("material_interface") != default_mat:
                    slot.set_editor_property("material_interface", default_mat)
                    changed = True
            if changed:
                asset.set_editor_property(field, slots)
                if not unreal.EditorAssetLibrary.save_loaded_asset(asset, only_if_is_dirty=False):
                    raise RuntimeError(f"Could not save mesh after clearing materials: {package}")
                cleared += 1
    return {"clearedMeshes": cleared}


def _export_texture(asset, dest_base):
    for ext in (".png", ".bmp"):
        filename = str(dest_base) + ext
        task = unreal.AssetExportTask()
        task.object = asset
        task.filename = filename
        task.automated = True
        task.prompt = False
        task.replace_identical = True
        task.exporter = None
        if unreal.Exporter.run_asset_export_task(task) and Path(filename).exists():
            return filename
    return None


def export_oversized_textures(registry, packages, max_tex, export_dir):
    """Exports Texture2D assets exceeding max_tex so the caller can resize them cleanly."""
    content = Path(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_content_dir()))
    out_dir = Path(export_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    exported = []
    skipped = []
    for index, package in enumerate(packages):
        for data in registry.get_assets_by_package_name(package) or []:
            asset = data.get_asset()
            if not isinstance(asset, unreal.Texture2D):
                continue
            width = int(asset.blueprint_get_size_x())
            height = int(asset.blueprint_get_size_y())
            if max(width, height) <= max_tex:
                continue
            filename = _export_texture(asset, out_dir / f"tex_{index}")
            if not filename:
                skipped.append(package)
                continue
            exported.append({
                "package": package,
                "assetName": str(data.asset_name),
                "destinationPath": package.rsplit("/", 1)[0],
                "file": filename,
                "width": width,
                "height": height,
                "bytesBefore": package_bytes(content, package),
            })
    return {"exported": exported, "skipped": skipped}


def reimport_resized_textures(items):
    """Reimports resized image files over existing Texture2D assets, preserving texture settings."""
    content = Path(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_content_dir()))
    tools = unreal.AssetToolsHelpers.get_asset_tools()
    downscaled = 0
    saved_bytes = 0
    skipped = []
    for item in items:
        package = item["package"]
        asset = unreal.EditorAssetLibrary.load_asset(package)
        if not isinstance(asset, unreal.Texture2D):
            skipped.append(package)
            continue
        preserved = {}
        for prop in PRESERVED_TEXTURE_PROPERTIES:
            try:
                preserved[prop] = asset.get_editor_property(prop)
            except Exception:
                pass
        task = unreal.AssetImportTask()
        task.filename = item["resizedFile"]
        task.destination_path = item["destinationPath"]
        task.destination_name = item["assetName"]
        task.replace_existing = True
        task.replace_existing_settings = False
        task.automated = True
        task.save = False
        tools.import_asset_tasks([task])
        reimported = unreal.EditorAssetLibrary.load_asset(package)
        if not isinstance(reimported, unreal.Texture2D):
            skipped.append(package)
            continue
        for prop, value in preserved.items():
            try:
                reimported.set_editor_property(prop, value)
            except Exception:
                pass
        if not unreal.EditorAssetLibrary.save_loaded_asset(reimported, only_if_is_dirty=False):
            raise RuntimeError(f"Could not save downscaled texture: {package}")
        bytes_after = package_bytes(content, package)
        downscaled += 1
        saved_bytes += max(0, int(item["bytesBefore"]) - bytes_after)
    return {"downscaled": downscaled, "savedBytes": saved_bytes, "skipped": skipped}
