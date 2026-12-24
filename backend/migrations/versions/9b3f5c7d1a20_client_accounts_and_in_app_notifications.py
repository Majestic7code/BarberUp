"""client accounts and in-app notifications

Revision ID: 9b3f5c7d1a20
Revises: 66bd6eb26592
Create Date: 2026-12-24 10:00:00.000000

Migração aditiva e reversível:
- vincula contas de cliente (users) a registros de customers por tenant;
- acrescenta preferência de e-mail (consent_email) em customers;
- acrescenta destinatário (user_id) e leitura (read_at) em notifications para a
  central de notificações no aplicativo.

As tabelas legadas de planos/assinaturas e as colunas legadas (tenants.whatsapp,
customers.consent_whatsapp) são preservadas para não descartar dados existentes.
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = '9b3f5c7d1a20'
down_revision: str | None = '66bd6eb26592'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('customers', schema=None) as batch_op:
        batch_op.add_column(sa.Column('user_id', sa.Integer(), nullable=True))
        batch_op.add_column(
            sa.Column('consent_email', sa.Boolean(), nullable=False, server_default=sa.true())
        )
        batch_op.create_foreign_key(
            'fk_customers_user_id_users', 'users', ['user_id'], ['id'], ondelete='SET NULL'
        )
        batch_op.create_index(batch_op.f('ix_customers_user_id'), ['user_id'], unique=False)
        batch_op.create_index('uq_customer_tenant_user', ['tenant_id', 'user_id'], unique=True)

    with op.batch_alter_table('notifications', schema=None) as batch_op:
        batch_op.add_column(sa.Column('user_id', sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column('read_at', sa.DateTime(), nullable=True))
        batch_op.create_foreign_key(
            'fk_notifications_user_id_users', 'users', ['user_id'], ['id'], ondelete='CASCADE'
        )
        batch_op.create_index(batch_op.f('ix_notifications_user_id'), ['user_id'], unique=False)
        batch_op.create_index('ix_notifications_user_read', ['user_id', 'read_at'], unique=False)


def downgrade() -> None:
    with op.batch_alter_table('notifications', schema=None) as batch_op:
        batch_op.drop_index('ix_notifications_user_read')
        batch_op.drop_index(batch_op.f('ix_notifications_user_id'))
        batch_op.drop_constraint('fk_notifications_user_id_users', type_='foreignkey')
        batch_op.drop_column('read_at')
        batch_op.drop_column('user_id')

    with op.batch_alter_table('customers', schema=None) as batch_op:
        batch_op.drop_index('uq_customer_tenant_user')
        batch_op.drop_index(batch_op.f('ix_customers_user_id'))
        batch_op.drop_constraint('fk_customers_user_id_users', type_='foreignkey')
        batch_op.drop_column('consent_email')
        batch_op.drop_column('user_id')
