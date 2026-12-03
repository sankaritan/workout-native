"""Apply versioned D1 migrations and reconcile the private account allowlist."""

import json
import os
import re
import subprocess
import tempfile
from pathlib import Path


def main():
    env = os.environ.copy()
    env["CI"] = "1"
    token = env.pop("WORKOUT_API_TOKEN", "")
    if token:
        env["CLOUDFLARE_API_TOKEN"] = token
    if not env.get("CLOUDFLARE_API_TOKEN"):
        raise SystemExit("Set CLOUDFLARE_API_TOKEN for D1 migrations.")

    emails = json.loads(env.pop("WORKOUT_EMAILS"))
    if not emails or not all(re.fullmatch(r"[a-z0-9.]+@gmail\.com", email) for email in emails):
        raise SystemExit("Supply personal Gmail addresses in the Terraform allowlist.")

    name = env.pop("WORKOUT_DB_NAME")
    config = {
        "name": "workout-database-setup",
        "compatibility_date": "2026-01-30",
        "d1_databases": [{
            "binding": "WORKOUT_DB",
            "database_name": name,
            "database_id": env.pop("WORKOUT_DB_ID"),
            "migrations_dir": str(Path(__file__).resolve().parent / "migrations"),
        }],
    }
    with tempfile.TemporaryDirectory(prefix="workout-d1-") as directory:
        config_path = Path(directory) / "wrangler.json"
        config_path.write_text(json.dumps(config))
        wrangler = ["npx", "--yes", "wrangler@4.65.0"]
        subprocess.run(
            [*wrangler, "d1", "migrations", "apply", name, "--remote", "--config", str(config_path)],
            env=env, check=True,
        )

        # Addresses are validated before interpolation.
        changes = Path(directory) / "allowlist.sql"
        changes.write_text(
            f"INSERT INTO workout_access VALUES (1, '{json.dumps(emails)}') "
            "ON CONFLICT (singleton) DO UPDATE SET emails = excluded.emails;\n"
        )
        subprocess.run(
            [*wrangler, "d1", "execute", name, "--remote", "--config", str(config_path),
             "--file", str(changes), "--yes"],
            env=env, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )


if __name__ == "__main__":
    main()
