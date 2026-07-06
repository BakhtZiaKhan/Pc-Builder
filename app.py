import math
import os
import re
from decimal import Decimal

import psycopg
from psycopg.rows import dict_row
from flask import Flask, jsonify, render_template, request

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

app = Flask(__name__)

PART_TYPES = ["CPU", "GPU", "RAM", "SSD", "PSU", "Motherboard"]
BUILD_KEYS = {
    "cpu": "CPU",
    "gpu": "GPU",
    "ram": "RAM",
    "ssd": "SSD",
    "psu": "PSU",
    "motherboard": "Motherboard",
}


def db_config():
    return {
        "dbname": os.getenv("DB_NAME", "pc_builder"),
        "user": os.getenv("DB_USER", "postgres"),
        "password": os.getenv("DB_PASSWORD", "Database"),
        "host": os.getenv("DB_HOST", "localhost"),
        "port": os.getenv("DB_PORT", "5432"),
    }


def get_connection():
    return psycopg.connect(**db_config())


def money(value):
    if value is None:
        return 0.0
    if isinstance(value, Decimal):
        return float(value)
    return float(value)


def component_to_json(row):
    return {
        "id": row["id"],
        "type": row["component_type"],
        "name": row["name"],
        "price": money(row["price"]),
        "socket": row.get("socket") or "",
        "ram_type": row.get("ram_type") or "",
        "capacity": row.get("capacity") or "",
        "category": row.get("category") or "",
        "power_draw": int(row.get("power_draw") or 0),
    }


def get_component(component_id):
    with get_connection() as conn:
        with conn.cursor(row_factory=dict_row) as cursor:
            cursor.execute(
                """
                SELECT id, component_type, name, price, socket, ram_type, capacity, category, power_draw
                FROM components
                WHERE id = %s;
                """,
                (component_id,),
            )
            row = cursor.fetchone()
    return row


def parse_watts(component):
    """Try to read PSU wattage from capacity first, then the product name."""
    text = f"{component.get('capacity') or ''} {component.get('name') or ''}"
    match = re.search(r"(\d{3,4})\s*W", text, flags=re.IGNORECASE)
    if match:
        return int(match.group(1))
    return int(component.get("power_draw") or 0)


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/categories")
def categories():
    return jsonify(["AAA", "Esports", "Workstation"])


@app.route("/api/components")
def components():
    part_type = request.args.get("type")
    category = request.args.get("category")

    if part_type not in PART_TYPES:
        return jsonify({"error": "Invalid component type"}), 400

    sql = """
        SELECT id, component_type, name, price, socket, ram_type, capacity, category, power_draw
        FROM components
        WHERE component_type = %s
    """
    params = [part_type]

    if category:
        sql += " AND category = %s"
        params.append(category)

    sql += " ORDER BY price ASC, name ASC;"

    with get_connection() as conn:
        with conn.cursor(row_factory=dict_row) as cursor:
            cursor.execute(sql, params)
            rows = cursor.fetchall()

    return jsonify([component_to_json(row) for row in rows])


@app.route("/api/motherboards")
def motherboards():
    cpu_id = request.args.get("cpu_id", type=int)
    category = request.args.get("category")

    if not cpu_id or not category:
        return jsonify({"error": "cpu_id and category are required"}), 400

    cpu = get_component(cpu_id)
    if not cpu or cpu["component_type"] != "CPU":
        return jsonify({"error": "CPU not found"}), 404

    with get_connection() as conn:
        with conn.cursor(row_factory=dict_row) as cursor:
            cursor.execute(
                """
                SELECT id, component_type, name, price, socket, ram_type, capacity, category, power_draw
                FROM components
                WHERE component_type = 'Motherboard'
                  AND category = %s
                  AND socket = %s
                ORDER BY price ASC, name ASC;
                """,
                (category, cpu["socket"]),
            )
            rows = cursor.fetchall()

    return jsonify([component_to_json(row) for row in rows])


@app.route("/api/build/summary", methods=["POST"])
def build_summary():
    data = request.get_json(silent=True) or {}
    part_ids = data.get("parts", {})

    selected = {}
    errors = []
    warnings = []

    for key, expected_type in BUILD_KEYS.items():
        component_id = part_ids.get(key)
        if not component_id:
            errors.append(f"Missing {expected_type}")
            continue

        component = get_component(component_id)
        if not component:
            errors.append(f"{expected_type} not found")
            continue

        if component["component_type"] != expected_type:
            errors.append(f"Selected {key} is not a {expected_type}")
            continue

        selected[key] = component_to_json(component)

    cpu = selected.get("cpu")
    motherboard = selected.get("motherboard")
    ram = selected.get("ram")
    psu = selected.get("psu")

    if cpu and motherboard and cpu["socket"] != motherboard["socket"]:
        errors.append(
            f"CPU socket {cpu['socket']} does not match motherboard socket {motherboard['socket']}"
        )

    if ram and motherboard and ram["ram_type"] and motherboard["ram_type"]:
        if ram["ram_type"] != motherboard["ram_type"]:
            errors.append(
                f"RAM type {ram['ram_type']} does not match motherboard RAM type {motherboard['ram_type']}"
            )

    total_price = sum(part["price"] for part in selected.values())
    total_power_draw = sum(
        part["power_draw"] for key, part in selected.items() if key != "psu"
    )
    recommended_psu_watts = int(math.ceil(total_power_draw * 1.3 / 50) * 50) if total_power_draw else 0

    if psu and recommended_psu_watts:
        psu_watts = parse_watts(psu)
        if psu_watts and psu_watts < recommended_psu_watts:
            warnings.append(
                f"Selected PSU is around {psu_watts}W. Recommended minimum is {recommended_psu_watts}W."
            )

    return jsonify(
        {
            "valid": len(errors) == 0,
            "errors": errors,
            "warnings": warnings,
            "parts": [selected[key] for key in BUILD_KEYS if key in selected],
            "total_price": round(total_price, 2),
            "total_power_draw": total_power_draw,
            "recommended_psu_watts": recommended_psu_watts,
        }
    )


if __name__ == "__main__":
    app.run(debug=True)
