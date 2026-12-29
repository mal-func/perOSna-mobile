from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
APP_ROOT = ROOT / "mobile" / "app"
DOMAIN_ROOT = ROOT / "packages" / "domain" / "src"
REPOSITORY = ROOT / "mobile" / "src" / "db" / "repository.ts"

NETWORK_CALL = re.compile(r"\b(?:fetch|XMLHttpRequest|WebSocket)\s*\(")
AUTH_OR_SYNC_IMPORT = re.compile(
    r"""from\s+["'][^"']*(?:/auth/|/db/sync)["']"""
)


def assert_local_only(path: Path) -> None:
    source = path.read_text(encoding="utf-8")
    if NETWORK_CALL.search(source):
        raise AssertionError(f"Network API used by offline screen: {path.relative_to(ROOT)}")
    if AUTH_OR_SYNC_IMPORT.search(source):
        raise AssertionError(f"Auth/sync adapter imported by offline screen: {path.relative_to(ROOT)}")


def main() -> None:
    # Sign-in is intentionally isolated as a dormant route. It must not be
    # imported by the core app shell or any local workspace screen.
    screens = [
        *((APP_ROOT / "(tabs)").rglob("*.tsx")),
        *((APP_ROOT / "node").rglob("*.tsx")),
        APP_ROOT / "_layout.tsx",
        APP_ROOT / "index.tsx",
    ]
    for screen in screens:
        assert_local_only(screen)

    repository_source = REPOSITORY.read_text(encoding="utf-8")
    if NETWORK_CALL.search(repository_source):
        raise AssertionError("The SQLite repository must not perform network calls.")

    forbidden_domain_imports = re.compile(
        r"""from\s+["'][^"']*(?:react-native|expo-|react|sqlite|fetch|http)["']"""
    )
    for source_path in DOMAIN_ROOT.rglob("*.ts"):
        if forbidden_domain_imports.search(source_path.read_text(encoding="utf-8")):
            raise AssertionError(
                f"Platform or transport dependency leaked into shared domain: "
                f"{source_path.relative_to(ROOT)}"
            )

    print("Offline boundary: core screens, local repository, and shared domain are transport-independent.")


if __name__ == "__main__":
    main()
