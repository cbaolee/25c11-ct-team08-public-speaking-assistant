"""Load app_constants.toml (repo root) once at import time."""

import os
import tomllib
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
CONSTANTS_FILE = REPO_ROOT / "app_constants.toml"


def load_constants(path: Path = CONSTANTS_FILE) -> dict[str, Any]:
    """Read the TOML file and return its sections as nested dicts."""
    with path.open("rb") as handle:
        return tomllib.load(handle)


# Settings an operator may change on the server without a new image, for tuning under load
ENV_OVERRIDES = {
    "EVAL_MAX_RUNNING_GLOBAL": ("evaluate_job", "max_running_global"),
    "EVAL_CPU_SLOTS": ("evaluate_job", "cpu_slots"),
}


def apply_env_overrides(constants: dict[str, Any], environ=os.environ) -> dict[str, Any]:
    """Replace a constant with the whole number in its environment variable, when set."""
    for name, (section, key) in ENV_OVERRIDES.items():
        value = environ.get(name, "").strip()
        if value:
            constants[section][key] = int(value)
    return constants


CONSTANTS: dict[str, Any] = apply_env_overrides(load_constants())
