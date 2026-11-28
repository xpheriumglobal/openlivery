"""Minimal broadcasts + per-recipient delivery tracking, same DB.

8.5.1: broadcasts is one row per campaign send.
broadcast_recipients is one row per lead per broadcast, with status
pending / sent / delivered / read / failed.
Leads stay as leads, this does not duplicate them.
"""
from alembic import op
import sqlalchemy as sa

revision = "0061_broadcasts"
down_revision = "0060_widget_appearance"
branch_labels = None
depends_on = None

def upgrade():
    op.create_table(
        "broadcasts",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("agency_id", sa.Text(), nullable=False),
        sa.Column("client_id", sa.Text(), nullable=False),
        sa.Column("template_name", sa.Text(), nullable=False),
        sa.Column("template_language", sa.Text(), nullable=False, server_default="en_US"),
        sa.Column("status", sa.Text(), nullable=False, server_default="sending"),
        sa.Column("total_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("sent_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("delivered_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("read_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("failed_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        schema="lyra",
    )
    op.create_table(
        "broadcast_recipients",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("broadcast_id", sa.Integer(), nullable=False),
        sa.Column("lead_id", sa.Integer(), nullable=True),
        sa.Column("phone", sa.Text(), nullable=False),
        sa.Column("name", sa.Text(), nullable=True),
        sa.Column("stage", sa.Text(), nullable=True),
        sa.Column("status", sa.Text(), nullable=False, server_default="pending"),
        sa.Column("whatsapp_message_id", sa.Text(), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("failed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.ForeignKeyConstraint(["broadcast_id"], ["lyra.broadcasts.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("broadcast_id", "phone", name="uq_broadcast_recipient_phone"),
        schema="lyra",
    )
    op.create_index("ix_broadcasts_agency", "broadcasts", ["agency_id"], schema="lyra")
    op.create_index("ix_broadcast_recipients_broadcast", "broadcast_recipients", ["broadcast_id"], schema="lyra")
    op.create_index("ix_broadcast_recipients_phone", "broadcast_recipients", ["phone"], schema="lyra")

def downgrade():
    op.drop_index("ix_broadcast_recipients_phone", table_name="broadcast_recipients", schema="lyra")
    op.drop_index("ix_broadcast_recipients_broadcast", table_name="broadcast_recipients", schema="lyra")
    op.drop_index("ix_broadcasts_agency", table_name="broadcasts", schema="lyra")
    op.drop_table("broadcast_recipients", schema="lyra")
    op.drop_table("broadcasts", schema="lyra")