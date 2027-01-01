from pathlib import Path

from pydantic_settings import BaseSettings

_app = Path(__file__).resolve().parent
_demo = _app / "demo" if (_app / "demo").is_dir() else _app.parents[1] / "data" / "demo"


class Settings(BaseSettings):
    app_env: str = "development"
    database_url: str = "postgresql+psycopg://firepeat:firepeat@localhost:5433/firepeat"
    mqtt_host: str = "localhost"
    mqtt_port: int = 1883
    mqtt_username: str = "worker"
    mqtt_password: str = ""
    firms_map_key: str = ""
    firms_auto_sync: bool = False
    routing_base_url: str = ""
    simulation_enabled: bool = False
    session_hours: int = 12
    cookie_secure: bool = False
    demo_data_dir: str = str(_demo)
    pump_max_seconds: int = 60


settings = Settings()
