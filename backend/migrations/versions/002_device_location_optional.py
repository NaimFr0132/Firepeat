"""Lokasi node opsional, sesuai model dan API."""
from alembic import op

revision = "002"
down_revision = "001"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE device ALTER COLUMN location DROP NOT NULL")


def downgrade():
    op.execute("ALTER TABLE device ALTER COLUMN location SET NOT NULL")
