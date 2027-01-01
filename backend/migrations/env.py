from alembic import context
from geoalchemy2 import alembic_helpers
from app.db import engine
from app.models import Base

OURS = set(Base.metadata.tables)


def include_object(obj, name, type_, reflected, compare_to):
    # Image PostGIS membawa tabel tiger/topology yang bukan milik aplikasi.
    if type_ == "table" and name not in OURS:
        return False
    return alembic_helpers.include_object(obj, name, type_, reflected, compare_to)


with engine.connect() as connection:
    context.configure(
        connection=connection,
        target_metadata=Base.metadata,
        include_object=include_object,
        process_revision_directives=alembic_helpers.writer,
        render_item=alembic_helpers.render_item,
    )
    with context.begin_transaction():
        context.run_migrations()
