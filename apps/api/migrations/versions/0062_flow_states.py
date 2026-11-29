"""Per-client flow states + Super Admin n8n webhook URL.

flow_states: one row per (client, flow_key). Only Active / Paused is stored.
Needs attention is derived at read time from failed_messages + channel + template,
never stored, so it can never go stale.

automation_settings: one row per agency. Holds the n8n webhook URL for
custom on-demand automations, editable from Automations UI with Save.
No n8n call happens until the URL is set.
"""
from alembic import op
import sqlalchemy as sa

revision = "0062_flow_states"
down_revision = "0061_broadcasts"
branch_labels = None
depends_on = None

def upgrade():
    op.create_table(
        "flow_states",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("client_id", sa.Text(), nullable=False),
        sa.Column("agency_id", sa.Text(), nullable=False),
        sa.Column("flow_key", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="active"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.UniqueConstraint("client_id", "flow_key", name="uq_flow_states_client_flow"),
        schema="lyra",
    )
    op.create_index("ix_flow_states_client", "flow_states", ["client_id"], schema="lyra")

    op.create_table(
        "automation_settings",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("agency_id", sa.Text(), nullable=False),
        sa.Column("n8n_webhook_url", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.UniqueConstraint("agency_id", name="uq_automation_settings_agency"),
        schema="lyra",
    )
    op.create_index("ix_automation_settings_agency", "automation_settings", ["agency_id"], schema="lyra")

def downgrade():
    op.drop_index("ix_automation_settings_agency", table_name="automation_settings", schema="lyra")
    op.drop_table("automation_settings", schema="lyra")
    op.drop_index("ix_flow_states_client", table_name="flow_states", schema="lyra")
    op.drop_table("flow_states", schema="lyra")