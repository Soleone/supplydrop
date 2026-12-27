"""Run with `python3 test/process_fetch_test.py`; no Unreal installation needed."""

from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest


class FakeSlot:
    def __init__(self, material_interface):
        self._props = {"material_interface": material_interface}

    def get_editor_property(self, name):
        return self._props[name]

    def set_editor_property(self, name, value):
        self._props[name] = value


class FakeStaticMesh:
    def __init__(self, package, materials):
        self.package = package
        self._props = {"static_materials": [FakeSlot(m) for m in materials]}

    def get_editor_property(self, name):
        return self._props[name]

    def set_editor_property(self, name, value):
        self._props[name] = value


class FakeSkeletalMesh:
    def __init__(self, package, materials):
        self.package = package
        self._props = {"materials": [FakeSlot(m) for m in materials]}

    def get_editor_property(self, name):
        return self._props[name]

    def set_editor_property(self, name, value):
        self._props[name] = value


class FakeTexture2D:
    def __init__(self, package, width, height, props):
        self.package = package
        self.width = width
        self.height = height
        self._props = dict(props)

    def blueprint_get_size_x(self):
        return self.width

    def blueprint_get_size_y(self):
        return self.height

    def get_editor_property(self, name):
        return self._props[name]

    def set_editor_property(self, name, value):
        self._props[name] = value


class ProcessFetchTest(unittest.TestCase):
    def _load(self, unreal_ns):
        source = Path(__file__).resolve().parents[1] / "unreal" / "process_fetch.py"
        env = {"unreal": unreal_ns}
        exec(compile(source.read_text(), str(source), "exec"), env)
        return env

    def test_clear_mesh_materials_resets_static_and_skeletal_slots(self):
        default_mat = object()
        pack_mat = object()
        static_mesh = FakeStaticMesh("/Game/Props/SM_Arch", [pack_mat, pack_mat])
        skel_mesh = FakeSkeletalMesh("/Game/Chars/SKM_Knight", [pack_mat])
        assets = {
            "/Engine/EngineMaterials/WorldGridMaterial": default_mat,
            "/Game/Props/SM_Arch": static_mesh,
            "/Game/Chars/SKM_Knight": skel_mesh,
        }
        saved = []

        def get_by_pkg(pkg):
            asset = assets.get(pkg)
            return [SimpleNamespace(asset_name=pkg.rsplit("/", 1)[-1], get_asset=lambda a=asset: a)] if asset else []

        unreal = SimpleNamespace(
            StaticMesh=FakeStaticMesh,
            SkeletalMesh=FakeSkeletalMesh,
            EditorAssetLibrary=SimpleNamespace(
                load_asset=lambda path: assets.get(path),
                save_loaded_asset=lambda asset, only_if_is_dirty=False: (saved.append(asset.package), True)[1],
            ),
        )
        env = self._load(unreal)
        result = env["clear_mesh_materials"](
            SimpleNamespace(get_assets_by_package_name=get_by_pkg),
            ["/Game/Props/SM_Arch", "/Game/Chars/SKM_Knight"],
        )
        self.assertEqual(result, {"clearedMeshes": 2})
        self.assertEqual(saved, ["/Game/Props/SM_Arch", "/Game/Chars/SKM_Knight"])
        self.assertTrue(all(slot.get_editor_property("material_interface") is default_mat for slot in static_mesh.get_editor_property("static_materials")))
        self.assertTrue(all(slot.get_editor_property("material_interface") is default_mat for slot in skel_mesh.get_editor_property("materials")))

    def test_export_and_reimport_downscales_oversized_textures_and_preserves_settings(self):
        with TemporaryDirectory() as temp:
            content = Path(temp) / "Content"
            (content / "Props").mkdir(parents=True)
            big_file = content / "Props" / "T_Normal_8K.uasset"
            small_file = content / "Props" / "T_Small.uasset"
            big_file.write_bytes(b"x" * 20_000)
            small_file.write_bytes(b"y" * 2_000)

            original_props = {
                "compression_settings": "TC_Normalmap",
                "srgb": False,
                "lod_group": "TEXTUREGROUP_WorldNormalMap",
                "flip_green_channel": True,
                "mip_gen_settings": "TMGS_FromTextureGroup",
                "address_x": "TA_Wrap",
                "address_y": "TA_Wrap",
                "filter": "TF_Default",
                "max_texture_size": 0,
            }
            big_tex = FakeTexture2D("/Game/Props/T_Normal_8K", 8192, 8192, original_props)
            small_tex = FakeTexture2D("/Game/Props/T_Small", 1024, 1024, {"compression_settings": "TC_Default", "srgb": True})
            assets = {"/Game/Props/T_Normal_8K": big_tex, "/Game/Props/T_Small": small_tex}

            class ExportTask:
                pass

            class ImportTask:
                pass

            def run_export(task):
                Path(task.filename).write_bytes(b"PNGDATA")
                return True

            def import_tasks(tasks):
                for task in tasks:
                    pkg = f"{task.destination_path}/{task.destination_name}"
                    # Simulate UE resetting compression/sRGB on fresh import and writing smaller bulk data.
                    assets[pkg] = FakeTexture2D(pkg, 2048, 2048, {"compression_settings": "TC_Default", "srgb": True, "flip_green_channel": False})
                    big_file.write_bytes(b"x" * 4_000)

            def get_by_pkg(pkg):
                asset = assets.get(pkg)
                return [SimpleNamespace(asset_name=pkg.rsplit("/", 1)[-1], get_asset=lambda a=asset: a)] if asset else []

            unreal = SimpleNamespace(
                Texture2D=FakeTexture2D,
                AssetExportTask=ExportTask,
                AssetImportTask=ImportTask,
                Exporter=SimpleNamespace(run_asset_export_task=run_export),
                AssetToolsHelpers=SimpleNamespace(get_asset_tools=lambda: SimpleNamespace(import_asset_tasks=import_tasks)),
                Paths=SimpleNamespace(convert_relative_path_to_full=lambda p: p, project_content_dir=lambda: str(content)),
                EditorAssetLibrary=SimpleNamespace(
                    load_asset=lambda path: assets.get(path),
                    save_loaded_asset=lambda asset, only_if_is_dirty=False: True,
                ),
            )
            env = self._load(unreal)
            export_dir = Path(temp) / "export"
            exported = env["export_oversized_textures"](
                SimpleNamespace(get_assets_by_package_name=get_by_pkg),
                ["/Game/Props/T_Normal_8K", "/Game/Props/T_Small"],
                2048,
                str(export_dir),
            )
            self.assertEqual(exported["skipped"], [])
            self.assertEqual(len(exported["exported"]), 1)
            item = exported["exported"][0]
            self.assertEqual(item["package"], "/Game/Props/T_Normal_8K")
            self.assertEqual(item["bytesBefore"], 20_000)

            resized = Path(temp) / "resized.png"
            resized.write_bytes(b"RESIZED")
            reimported = env["reimport_resized_textures"]([{**item, "resizedFile": str(resized)}])
            self.assertEqual(reimported, {"downscaled": 1, "savedBytes": 16_000, "skipped": []})
            final_tex = assets["/Game/Props/T_Normal_8K"]
            self.assertEqual(final_tex.get_editor_property("compression_settings"), "TC_Normalmap")
            self.assertEqual(final_tex.get_editor_property("srgb"), False)
            self.assertEqual(final_tex.get_editor_property("flip_green_channel"), True)
            self.assertEqual(final_tex.get_editor_property("lod_group"), "TEXTUREGROUP_WorldNormalMap")


if __name__ == "__main__":
    unittest.main()
