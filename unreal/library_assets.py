"""Puts a game's library things into its data assets, and reads back what Blockout shows of them (src/library-assets.js)."""
import json
import os

import unreal


def _by_id(kind):
    package, name = kind["class"].rsplit(".", 1)
    registry = unreal.AssetRegistryHelpers.get_asset_registry()
    found = registry.get_assets_by_class(unreal.TopLevelAssetPath(package, name), True)
    assets = [unreal.load_asset(str(data.package_name)) for data in found]
    return {str(asset.get_editor_property(kind["id"])): asset for asset in assets}


def _create(kind, thing_id):
    name = "DA_" + "".join(part.capitalize() for part in thing_id.split(".", 1)[1].split("-"))
    factory = unreal.DataAssetFactory()
    factory.set_editor_property("data_asset_class", unreal.load_class(None, kind["class"]))
    asset = unreal.AssetToolsHelpers.get_asset_tools().create_asset(name, kind["folder"], None, factory)
    if not asset:
        raise RuntimeError(f"Could not create {kind['folder']}/{name} for {thing_id}")
    asset.set_editor_property(kind["id"], thing_id)
    return asset


def _write(asset, values):
    """Leaves an asset that already has the values untouched, so it isn't saved again."""
    changed = False
    for name, value in values.items():
        now = asset.get_editor_property(name)
        if isinstance(value, str):
            value = unreal.load_asset(value)
            if not value:
                raise RuntimeError(f"No asset for {name} of {asset.get_name()}: {values[name]}")
        elif isinstance(now, unreal.Vector):
            value = unreal.Vector(value, value, value)
        elif isinstance(now, unreal.Rotator):
            value = unreal.Rotator(pitch=value[0], yaw=value[1], roll=value[2])
            if now.is_near_equal(value, 0.001):
                continue
        elif isinstance(now, unreal.Vector2D):
            value = unreal.Vector2D(*value)
        if now != value:
            asset.set_editor_property(name, value)
            changed = True
    return changed


def _read(asset, kind, photo_file):
    """Lengths and speeds in metres."""
    values = {}
    for what, name in kind.get("read", {}).items():
        value = asset.get_editor_property(name)
        if value is None:
            continue
        if what == "size":
            scale = kind.get("write", {}).get("look.scale")
            scale = asset.get_editor_property(scale) if scale else unreal.Vector(1, 1, 1)
            box = value.get_bounding_box()
            size = (box.max - box.min) * scale
            values["size"] = [round(length / 100, 3) for length in size.to_tuple()]
        elif what == "speed":
            values["speed"] = round(value / 100, 3)
        elif what == "photo":
            task = unreal.AssetExportTask()
            task.set_editor_properties({"object": value, "filename": photo_file, "exporter": unreal.TextureExporterPNG(),
                                        "automated": True, "prompt": False, "replace_identical": True})
            if not unreal.Exporter.run_asset_export_task(task):
                raise RuntimeError(f"Could not export {value.get_path_name()}")
    return values


def run(plan):
    saved, read = [], {}
    os.makedirs(plan["out"], exist_ok=True)
    for kind in plan["kinds"]:
        assets = _by_id(kind)
        for thing_id, values in kind["things"].items():
            created = thing_id not in assets
            if created and "folder" not in kind:
                continue
            asset = assets.setdefault(thing_id, None) or _create(kind, thing_id)
            assets[thing_id] = asset
            if _write(asset, values) or created:
                if not unreal.EditorAssetLibrary.save_loaded_asset(asset, False):
                    raise RuntimeError(f"Could not save {asset.get_path_name()}")
                saved.append(str(asset.get_path_name()))
        kind["assets"] = assets
    for step in plan["after"]:
        eval(step, {"unreal": unreal})
    for kind in plan["kinds"]:
        for thing_id, asset in kind["assets"].items():
            read[thing_id] = _read(asset, kind, f"{plan['out']}/{thing_id}.png")
    with open(f"{plan['out']}/read.json", "w", encoding="utf-8") as file:
        json.dump({"saved": saved, "read": read}, file)
    return {"saved": saved}
