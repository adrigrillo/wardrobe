import importlib.util
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "import_inventory.py"
SPEC = importlib.util.spec_from_file_location("import_inventory", SCRIPT)
IMPORTER = importlib.util.module_from_spec(SPEC)
assert SPEC.loader
SPEC.loader.exec_module(IMPORTER)


class ImportInventoryTest(unittest.TestCase):
    def test_name_parser_is_conservative(self):
        cases = {
            "Camiseta blanca Adidas Ovni": ("Camiseta", "blanca Ovni", "Adidas"),
            "Pantalones verdes Adidas bolsillos": ("Pantalón", "verdes bolsillos", "Adidas"),
            "Nike negras Windflow": ("Zapatillas", "negras Windflow", "Nike"),
            "Bañador palmeras azul": ("Bañador", "palmeras azul", "Sin marca"),
            "Pantalones cortos beige Easy Wear": ("Pantalón", "cortos beige", "Easy Wear"),
            "Tobilleros negros nisu": ("Calcetín", "tobillero negros", "Sin marca"),
        }
        for source, expected in cases.items():
            with self.subTest(source=source):
                parsed = IMPORTER.parse_name(source)
                self.assertEqual(parsed[:3], expected)
                self.assertEqual(parsed[3], [])

    def test_review_issues_on_the_same_row_keep_distinct_ids(self):
        first = IMPORTER._issue("name-parsing", 7, "Prenda", "Tipo desconocido")
        second = IMPORTER._issue("name-parsing", 7, "Prenda", "Varias marcas")
        self.assertNotEqual(first["id"], second["id"])

    def test_rejects_the_input_file_as_output(self):
        with tempfile.TemporaryDirectory() as directory:
            inventory = Path(directory) / "Inventario.xlsx"
            original = b"source workbook"
            inventory.write_bytes(original)
            result = subprocess.run(
                [sys.executable, str(SCRIPT), str(inventory), str(inventory)],
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertEqual(result.returncode, 2, result.stderr)
            self.assertIn("no pueden ser el mismo archivo", result.stderr)
            self.assertEqual(inventory.read_bytes(), original)

    @unittest.skipUnless(
        (ROOT / "data" / "Inventario.xlsx").exists(),
        "el Excel privado no se publica en el repositorio",
    )
    def test_check_real_inventory_does_not_write(self):
        with tempfile.TemporaryDirectory() as directory:
            result = subprocess.run(
                [sys.executable, str(SCRIPT), "--check", str(ROOT / "data" / "Inventario.xlsx")],
                cwd=directory,
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("276 unidades, 232 modelos, 242 repartos", result.stdout)
            self.assertEqual(list(Path(directory).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
