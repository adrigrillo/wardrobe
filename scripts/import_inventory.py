#!/usr/bin/env python3
"""Convierte el inventario XLSX local al backup JSON de Wardrobe."""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from uuid import NAMESPACE_URL, UUID, uuid5
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile


XML_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
Q = lambda tag: f"{{{XML_NS}}}{tag}"
ID_NAMESPACE = uuid5(NAMESPACE_URL, "https://github.com/adrigrillo/wardrobe")

LOCATIONS = ("Alcorcón", "Pueblo", "Coruña", "Sin ubicar")
USAGES = (
    "Salir",
    "Gimnasio",
    "Guarreo",
    "Montaña",
    "Campo",
    "Casa",
    "Bici",
    "Trabajo",
    "Sin especificar",
)
SEASONS = {
    "verano": "summer",
    "invierno": "winter",
    "anual": "all-year",
}

# Solo aliases explícitos: no hay similitud aproximada ni adivinación.
TYPE_ALIASES = {
    ("chandal",): ("Chándal", ""),
    ("camiseta",): ("Camiseta", ""),
    ("polo",): ("Polo", ""),
    ("banador",): ("Bañador", ""),
    ("pantalones",): ("Pantalón", ""),
    ("vaqueros",): ("Pantalón", "vaquero"),
    ("chinos",): ("Pantalón", "chino"),
    ("leggins",): ("Leggings", ""),
    ("termica",): ("Camiseta", "térmica"),
    ("culot",): ("Culot", ""),
    ("maiot",): ("Maillot", ""),
    ("polar",): ("Polar", ""),
    ("sudadera",): ("Sudadera", ""),
    ("cortavientos",): ("Cortavientos", ""),
    ("chaqueta",): ("Chaqueta", ""),
    ("sobrecamisa",): ("Sobrecamisa", ""),
    ("jersey",): ("Jersey", ""),
    ("tobilleros",): ("Calcetín", "tobillero"),
    ("calcetines",): ("Calcetín", ""),
    ("calzoncillos",): ("Calzoncillo", ""),
    ("calzocillos",): ("Calzoncillo", ""),
    ("camisa",): ("Camisa", ""),
    ("gorro",): ("Gorro", ""),
    ("braga",): ("Braga de cuello", ""),
    ("guantes",): ("Guantes", ""),
}

BRAND_ALIASES = {
    ("nisu",): "Sin marca",
    ("adidas",): "Adidas",
    ("alcott",): "Alcott",
    ("alvaro", "moreno"): "Álvaro Moreno",
    ("asics",): "Asics",
    ("ath", "mind"): "Ath Mind",
    ("c&a",): "C&A",
    ("cerda", "wood", "state"): "Cedar Wood State",
    ("cerdawood",): "Cedar Wood State",
    ("champions",): "Champion",
    ("clockhouse",): "Clockhouse",
    ("cortefiel",): "Cortefiel",
    ("crivit",): "Crivit",
    ("dechatlon",): "Decathlon",
    ("decathlon",): "Decathlon",
    ("decimas",): "Décimas",
    ("desakato",): "Desakato",
    ("dim",): "DIM",
    ("doymos",): "Domyos",
    ("easy", "wear"): "Easy Wear",
    ("ecolos",): "Ecolos",
    ("el", "nino"): "El Niño",
    ("fullluwaa",): "Fullluwaa",
    ("green", "coast"): "Green Coast",
    ("h&m",): "H&M",
    ("inextenso",): "Inextenso",
    ("inside",): "Inside",
    ("izas",): "Izas",
    ("jack", "and", "jones"): "Jack & Jones",
    ("jack&jones",): "Jack & Jones",
    ("joma",): "Joma",
    ("john", "smith"): "John Smith",
    ("kiabi",): "Kiabi",
    ("la", "moda"): "La Moda",
    ("lee",): "Lee",
    ("lefties",): "Lefties",
    ("lidl",): "Lidl",
    ("lotto",): "Lotto",
    ("milano",): "Milano",
    ("nike",): "Nike",
    ("ovs",): "OVS",
    ("primark",): "Primark",
    ("pull", "and", "bear"): "Pull & Bear",
    ("puma",): "Puma",
    ("quechua",): "Quechua",
    ("skechers",): "Skechers",
    ("smog",): "Smog",
    ("springfield",): "Springfield",
    ("springflied",): "Springfield",
    ("tenth",): "Tenth",
    ("vaho",): "Vaho",
    ("valento",): "Valento",
    ("ziki",): "Ziki",
}
SHOE_BRANDS = {"adidas", "asics", "nike", "puma", "skechers"}

EXPECTED = {
    "units": 276,
    "models": 232,
    "allocations": 242,
    "statuses": {"good": 264, "retired": 11, "broken": 1},
    "locations": {"Alcorcón": 191, "Pueblo": 78, "Coruña": 2, "Sin ubicar": 5},
    "reviewIssues": 22,
}


def normalize(value: str) -> str:
    value = " ".join(value.split()).casefold()
    return "".join(
        char
        for char in unicodedata.normalize("NFKD", value)
        if not unicodedata.combining(char)
    )


def stable_id(kind: str, value: str) -> str:
    return str(uuid5(ID_NAMESPACE, f"{kind}:{normalize(value)}"))


def _phrase_at(tokens: list[str], phrase: tuple[str, ...], start: int) -> bool:
    return tuple(tokens[start : start + len(phrase)]) == phrase


def parse_name(source_name: str) -> tuple[str, str, str, list[str]]:
    """Separa un nombre sin aplicar fusiones aproximadas."""
    words = " ".join(source_name.split()).split(" ")
    keys = [normalize(word) for word in words]
    issues: list[str] = []

    type_name = "Sin especificar"
    style_prefix = ""
    type_length = 0
    for alias, parsed in sorted(TYPE_ALIASES.items(), key=lambda item: -len(item[0])):
        if _phrase_at(keys, alias, 0):
            type_name, style_prefix = parsed
            type_length = len(alias)
            break
    if not type_length and keys and keys[0] in SHOE_BRANDS:
        type_name = "Zapatillas"
    elif not type_length:
        issues.append("No se reconoce el tipo de prenda")

    candidates: list[tuple[int, int, str]] = []
    for alias, canonical in sorted(BRAND_ALIASES.items(), key=lambda item: -len(item[0])):
        for start in range(type_length, len(keys) - len(alias) + 1):
            if _phrase_at(keys, alias, start):
                candidates.append((start, len(alias), canonical))
                break

    brand_name = "Sin marca"
    removed: set[int] = set(range(type_length))
    if candidates:
        candidates.sort(key=lambda item: (-item[1], item[0]))
        start, length, brand_name = candidates[0]
        removed.update(range(start, start + length))
        alternatives = {candidate[2] for candidate in candidates if candidate[2] != brand_name}
        if alternatives:
            issues.append("Se reconocen varias marcas posibles")

    style_words = [word for index, word in enumerate(words) if index not in removed]
    color_style = " ".join(part for part in (style_prefix, " ".join(style_words)) if part)
    color_style = " ".join(color_style.split())
    if not color_style:
        color_style = "Sin especificar"
        issues.append("Falta el color/estilo")
    return type_name, color_style, brand_name, issues


def _cell_value(cell: ET.Element, shared_strings: list[str]) -> str:
    cell_type = cell.get("t")
    if cell_type == "inlineStr":
        return "".join(node.text or "" for node in cell.iter(Q("t")))
    value = cell.find(Q("v"))
    if value is None or value.text is None:
        return ""
    if cell_type == "s":
        return shared_strings[int(value.text)]
    return value.text


def read_xlsx(path: Path) -> list[dict[str, object]]:
    """Lee las filas necesarias de la primera hoja usando solo la stdlib."""
    try:
        archive = ZipFile(path)
    except (BadZipFile, OSError) as error:
        raise ValueError(f"No se puede abrir {path}: {error}") from error

    with archive:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in archive.namelist():
            root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            shared_strings = [
                "".join(node.text or "" for node in item.iter(Q("t")))
                for item in root.findall(Q("si"))
            ]

        strike_styles: set[int] = set()
        styles = ET.fromstring(archive.read("xl/styles.xml"))
        fonts_element = styles.find(Q("fonts"))
        formats_element = styles.find(Q("cellXfs"))
        fonts = list(fonts_element) if fonts_element is not None else []
        formats = list(formats_element) if formats_element is not None else []
        for index, cell_format in enumerate(formats):
            font_index = int(cell_format.get("fontId", "0"))
            if font_index < len(fonts) and fonts[font_index].find(Q("strike")) is not None:
                strike_styles.add(index)

        sheet = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))
        rows: list[dict[str, object]] = []
        for row in sheet.iter(Q("row")):
            number = int(row.get("r", "0"))
            if number <= 1:
                continue
            values: dict[str, str] = {}
            name_struck = False
            for cell in row.findall(Q("c")):
                reference = cell.get("r", "")
                column_match = re.match(r"[A-Z]+", reference)
                if not column_match:
                    continue
                column = column_match.group()
                values[column] = _cell_value(cell, shared_strings)
                if column == "A":
                    name_struck = int(cell.get("s", "0")) in strike_styles
            name = values.get("A", "").strip()
            if name:
                rows.append({"row": number, "values": values, "nameStruck": name_struck})
        return rows


def _catalog_entry(kind: str, name: str, protected: bool = False) -> dict[str, object]:
    entry: dict[str, object] = {
        "id": stable_id(kind, name),
        "name": name,
        "active": True,
    }
    if protected:
        entry["protected"] = True
    return entry


def _issue(kind: str, row: int, source_name: str, message: str, value: str = "") -> dict[str, object]:
    return {
        "id": stable_id("issue", f"{kind}:{row}:{message}:{value}"),
        "kind": kind,
        "row": row,
        "sourceName": source_name,
        "message": message,
        "value": value,
    }


def build_backup(path: Path) -> dict[str, object]:
    rows = read_xlsx(path)
    models_by_key: dict[tuple[str, str, str], dict[str, object]] = {}
    source_names_by_model: dict[tuple[str, str, str], set[str]] = {}
    allocations_by_key: dict[tuple[str, str, str, str], dict[str, object]] = {}
    review_issues: list[dict[str, object]] = []
    type_names = {"Sin especificar"}
    brand_names = {"Sin marca"}

    for row_data in rows:
        row = int(row_data["row"])
        values = row_data["values"]
        assert isinstance(values, dict)
        source_name = str(values.get("A", "")).strip()
        type_name, color_style, brand_name, parse_issues = parse_name(source_name)
        type_names.add(type_name)
        brand_names.add(brand_name)
        for message in parse_issues:
            review_issues.append(_issue("name-parsing", row, source_name, message))

        model_key = (normalize(type_name), normalize(color_style), normalize(brand_name))
        source_key = normalize(source_name)
        source_names_by_model.setdefault(model_key, set()).add(source_key)
        if len(source_names_by_model[model_key]) > 1:
            sources = ", ".join(sorted(source_names_by_model[model_key]))
            raise ValueError(
                f"Las fuentes [{sources}] producen la misma identidad de modelo; "
                "hay que revisarlas antes de importar"
            )

        model_id = stable_id("model", "|".join(model_key))
        model = models_by_key.setdefault(
            model_key,
            {
                "id": model_id,
                "typeId": stable_id("type", type_name),
                "brandId": stable_id("brand", brand_name),
                "colorStyle": color_style,
                "season": "unspecified",
                "notes": "",
            },
        )

        season_source = str(values.get("E", "")).strip()
        season = SEASONS.get(normalize(season_source), "unspecified")
        if season_source and season == "unspecified":
            review_issues.append(
                _issue(
                    "unrecognized-season",
                    row,
                    source_name,
                    "El valor heredado no es una temporada reconocida",
                    season_source,
                )
            )
        if season != "unspecified":
            if model["season"] not in ("unspecified", season):
                review_issues.append(
                    _issue(
                        "conflicting-season",
                        row,
                        source_name,
                        "El modelo aparece con temporadas incompatibles",
                        season_source,
                    )
                )
            else:
                model["season"] = season

        location_source = str(values.get("D", "")).strip()
        location_by_key = {normalize(name): name for name in LOCATIONS[:-1]}
        location = location_by_key.get(normalize(location_source), "Sin ubicar")
        if location == "Sin ubicar":
            review_issues.append(
                _issue(
                    "missing-location",
                    row,
                    source_name,
                    "La ubicación no existe o no está indicada",
                    location_source,
                )
            )

        usage_source = str(values.get("C", "")).strip()
        usage_by_key = {normalize(name): name for name in USAGES[:-1]}
        usage = usage_by_key.get(normalize(usage_source), "Sin especificar")
        status_marker = normalize(usage_source) == "rotos" or normalize(location_source) == "rotos"
        status = "retired" if row_data["nameStruck"] else "broken" if status_marker else "good"

        legacy_marker = str(values.get("H", "")).strip()
        if legacy_marker:
            review_issues.append(
                _issue(
                    "legacy-marker",
                    row,
                    source_name,
                    "La marca heredada requiere revisión",
                    legacy_marker,
                )
            )

        location_id = stable_id("location", location)
        usage_id = stable_id("usage", usage)
        allocation_key = (model_id, location_id, usage_id, status)
        allocation = allocations_by_key.setdefault(
            allocation_key,
            {
                "id": stable_id("allocation", "|".join(allocation_key)),
                "modelId": model_id,
                "locationId": location_id,
                "usageId": usage_id,
                "status": status,
                "quantity": 0,
            },
        )
        allocation["quantity"] = int(allocation["quantity"]) + 1

    backup: dict[str, object] = {
        "schemaVersion": 1,
        "wardrobeId": stable_id("wardrobe", "personal"),
        "revision": 0,
        "updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "types": [
            _catalog_entry("type", name, name == "Sin especificar")
            for name in sorted(type_names, key=normalize)
        ],
        "brands": [
            _catalog_entry("brand", name, name == "Sin marca")
            for name in sorted(brand_names, key=normalize)
        ],
        "locations": [
            _catalog_entry("location", name, name == "Sin ubicar") for name in LOCATIONS
        ],
        "usages": [
            _catalog_entry("usage", name, name == "Sin especificar") for name in USAGES
        ],
        "models": list(models_by_key.values()),
        "allocations": list(allocations_by_key.values()),
        "trips": [],
        "tripEntries": [],
        "reviewIssues": review_issues,
    }
    validate_backup(backup)
    return backup


def validate_backup(backup: dict[str, object]) -> None:
    if backup.get("schemaVersion") != 1:
        raise ValueError("schemaVersion debe ser 1")
    for field in ("wardrobeId",):
        UUID(str(backup[field]))

    catalogs: dict[str, set[str]] = {}
    for field in ("types", "brands", "locations", "usages"):
        entries = backup[field]
        assert isinstance(entries, list)
        ids = {str(entry["id"]) for entry in entries}
        names = {normalize(str(entry["name"])) for entry in entries}
        if len(ids) != len(entries) or len(names) != len(entries):
            raise ValueError(f"El catálogo {field} contiene duplicados")
        for identifier in ids:
            UUID(identifier)
        catalogs[field] = ids

    models = backup["models"]
    assert isinstance(models, list)
    model_ids: set[str] = set()
    identities: set[tuple[str, str, str]] = set()
    for model in models:
        model_id = str(model["id"])
        identity = (
            str(model["typeId"]),
            normalize(str(model["colorStyle"])),
            str(model["brandId"]),
        )
        if model_id in model_ids or identity in identities:
            raise ValueError("Hay modelos duplicados")
        UUID(model_id)
        if model["typeId"] not in catalogs["types"] or model["brandId"] not in catalogs["brands"]:
            raise ValueError("Un modelo referencia un tipo o una marca inexistente")
        if model["season"] not in {"summer", "winter", "all-year", "unspecified"}:
            raise ValueError("Temporada no válida")
        model_ids.add(model_id)
        identities.add(identity)

    allocations = backup["allocations"]
    assert isinstance(allocations, list)
    allocation_keys: set[tuple[str, str, str, str]] = set()
    for allocation in allocations:
        key = tuple(str(allocation[field]) for field in ("modelId", "locationId", "usageId", "status"))
        if key in allocation_keys:
            raise ValueError("Hay repartos equivalentes sin fusionar")
        if allocation["modelId"] not in model_ids:
            raise ValueError("Un reparto referencia un modelo inexistente")
        if allocation["locationId"] not in catalogs["locations"] or allocation["usageId"] not in catalogs["usages"]:
            raise ValueError("Un reparto referencia un catálogo inexistente")
        if allocation["status"] not in {"good", "broken", "retired"}:
            raise ValueError("Estado no válido")
        if not isinstance(allocation["quantity"], int) or allocation["quantity"] <= 0:
            raise ValueError("La cantidad de un reparto debe ser positiva")
        UUID(str(allocation["id"]))
        allocation_keys.add(key)

    trips = backup["trips"]
    assert isinstance(trips, list)
    if sum(trip.get("finishedAt") is None for trip in trips) > 1:
        raise ValueError("Solo puede haber un viaje activo")
    if backup["tripEntries"]:
        raise ValueError("La importación del Excel debe comenzar sin viaje")

    issues = backup["reviewIssues"]
    assert isinstance(issues, list)
    issue_ids = {str(issue["id"]) for issue in issues}
    if len(issue_ids) != len(issues):
        raise ValueError("Hay incidencias duplicadas")
    for identifier in issue_ids:
        UUID(identifier)


def summarize(backup: dict[str, object]) -> dict[str, object]:
    locations = {entry["id"]: entry["name"] for entry in backup["locations"]}
    allocations = backup["allocations"]
    return {
        "units": sum(allocation["quantity"] for allocation in allocations),
        "models": len(backup["models"]),
        "allocations": len(allocations),
        "statuses": dict(Counter({status: sum(a["quantity"] for a in allocations if a["status"] == status) for status in ("good", "retired", "broken")})),
        "locations": dict(Counter({name: sum(a["quantity"] for a in allocations if locations[a["locationId"]] == name) for name in LOCATIONS})),
        "reviewIssues": len(backup["reviewIssues"]),
    }


def check_expected(backup: dict[str, object]) -> dict[str, object]:
    summary = summarize(backup)
    if summary != EXPECTED:
        differences = [
            f"{key}: esperado {EXPECTED[key]!r}, obtenido {summary[key]!r}"
            for key in EXPECTED
            if summary[key] != EXPECTED[key]
        ]
        raise ValueError("El Excel no coincide con el inventario esperado:\n- " + "\n- ".join(differences))
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="valida el Excel actual sin escribir")
    parser.add_argument("input", type=Path, help="Inventario.xlsx")
    parser.add_argument("output", nargs="?", type=Path, help="backup JSON de salida")
    args = parser.parse_args(argv)
    if args.check and args.output:
        parser.error("--check no admite un archivo de salida")
    if not args.check and not args.output:
        parser.error("falta el archivo JSON de salida")
    if args.output and args.input.exists() and args.output.exists() and args.input.samefile(args.output):
        parser.error("la entrada y la salida no pueden ser el mismo archivo")

    try:
        backup = build_backup(args.input)
        summary = check_expected(backup) if args.check else summarize(backup)
        if args.output:
            args.output.write_text(json.dumps(backup, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except (KeyError, ValueError, ET.ParseError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1

    print(
        f"OK: {summary['units']} unidades, {summary['models']} modelos, "
        f"{summary['allocations']} repartos y {summary['reviewIssues']} incidencias"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
