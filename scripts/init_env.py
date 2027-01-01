"""Membuat .env dengan rahasia acak. Tidak menimpa file yang sudah ada."""
import secrets
from pathlib import Path

root = Path(__file__).resolve().parent.parent
target = root / ".env"
if target.exists():
    raise SystemExit(".env sudah ada, tidak diubah")
lines = [f"{line}{secrets.token_urlsafe(12)}" if line.endswith("PASSWORD=") else line
         for line in (root / ".env.example").read_text(encoding="utf8").splitlines()]
target.write_text("\n".join(lines) + "\n", encoding="utf8", newline="\n")
print("Selesai. Kata sandi akun demo ada pada DEMO_PASSWORD di file .env")
