import argparse
import os
import secrets
import sqlite3
import sys
from datetime import time, timedelta
from pathlib import Path

from sqlalchemy import select

from app.core.config import settings
from app.core.security import (
    hash_password,
    normalize_email,
    slugify,
    validate_password_strength,
)
from app.core.timeutils import local_to_utc_naive, utc_naive_to_local, utcnow
from app.db.models import (
    Customer,
    Expense,
    Payment,
    Plan,
    Professional,
    ProfessionalService,
    Service,
    Tenant,
    TenantMember,
    User,
)
from app.db.session import SessionLocal, init_db
from app.services.audit import log_audit
from app.services.billing import create_subscription_for_tenant, seed_default_plans
from app.services.booking import (
    create_appointment,
    seed_default_business_hours,
    seed_professional_schedule,
)
from app.services.notifications import enqueue_reminders, process_pending


def _init() -> None:
    init_db()


def cmd_init_db(_args) -> int:
    _init()
    print(f"Banco inicializado em: {settings.database_url}")
    return 0


def cmd_seed_plans(_args) -> int:
    _init()
    with SessionLocal() as db:
        created = seed_default_plans(db)
    print(f"{created} plano(s) padrão criado(s).")
    return 0


def _create_or_update_superadmin(email: str, password: str, name: str | None) -> int:
    email = normalize_email(email) or ""
    try:
        validate_password_strength(password)
    except ValueError as exc:
        print(f"Senha inválida: {exc}", file=sys.stderr)
        return 2
    with SessionLocal() as db:
        user = db.scalars(select(User).where(User.email == email)).first()
        if user:
            user.platform_role = "superadmin"
            user.is_active = True
            user.password_hash = hash_password(password)
            if name:
                user.name = name
        else:
            user = User(
                name=name or "Superadministrador",
                email=email,
                password_hash=hash_password(password),
                platform_role="superadmin",
                is_active=True,
            )
            db.add(user)
        db.flush()
        log_audit(
            db,
            "platform.superadmin_provisioned",
            actor=user,
            entity_type="user",
            entity_id=user.id,
            meta={"email": email},
        )
        db.commit()
    print(f"Superadministrador provisionado: {email}")
    return 0


def cmd_create_superadmin(args) -> int:
    _init()
    email = args.email or os.getenv("SUPERADMIN_EMAIL")
    password = args.password or os.getenv("SUPERADMIN_PASSWORD")
    if not email or not password:
        print(
            "Informe --email/--password ou defina SUPERADMIN_EMAIL e SUPERADMIN_PASSWORD. Nenhuma senha padrão é usada.",
            file=sys.stderr,
        )
        return 2
    return _create_or_update_superadmin(email, password, args.name)


def cmd_reset_password(args) -> int:
    _init()
    try:
        validate_password_strength(args.password)
    except ValueError as exc:
        print(f"Senha inválida: {exc}", file=sys.stderr)
        return 2
    with SessionLocal() as db:
        user = db.scalars(select(User).where(User.email == normalize_email(args.email))).first()
        if not user:
            print("Usuário não encontrado.", file=sys.stderr)
            return 1
        user.password_hash = hash_password(args.password)
        log_audit(db, "auth.password_reset_by_cli", actor=user, entity_type="user", entity_id=user.id)
        db.commit()
    print(f"Senha redefinida para {args.email}")
    return 0


def cmd_import_legacy(args) -> int:
    _init()
    path = Path(args.path)
    if not path.exists():
        print(f"Banco legado não encontrado: {path}", file=sys.stderr)
        return 1
    connection = sqlite3.connect(str(path))
    try:
        rows = connection.execute(
            "SELECT id, name, email, password, created_at FROM users ORDER BY id"
        ).fetchall()
    except sqlite3.Error as exc:
        print(f"Banco legado inválido: {exc}", file=sys.stderr)
        return 1
    finally:
        connection.close()
    imported = 0
    with SessionLocal() as db:
        for _old_id, name, email, password_hash, _created in rows:
            normalized = normalize_email(email) or ""
            if not normalized or db.scalars(select(User.id).where(User.email == normalized)).first():
                continue
            user = User(
                name=name or "Usuário legado",
                email=normalized,
                password_hash=password_hash,
                platform_role="user",
                is_active=True,
            )
            db.add(user)
            imported += 1
        db.commit()
    print(f"{imported} usuário(s) legado(s) importado(s). Senhas bcrypt originais foram preservadas.")
    return 0


def cmd_process_notifications(_args) -> int:
    _init()
    with SessionLocal() as db:
        result = process_pending(db)
    print(result)
    return 0


def cmd_send_reminders(_args) -> int:
    _init()
    with SessionLocal() as db:
        count = enqueue_reminders(db)
    print(f"{count} lembrete(s) enfileirado(s).")
    return 0


def cmd_seed_demo(args) -> int:
    _init()
    email = normalize_email(args.email or "dono@demo.barbaflow.local") or ""
    password = args.password or os.getenv("DEMO_PASSWORD") or ("Demo!" + secrets.token_urlsafe(9) + "Aa1")
    try:
        validate_password_strength(password)
    except ValueError as exc:
        print(f"Senha inválida: {exc}", file=sys.stderr)
        return 2
    with SessionLocal() as db:
        seed_default_plans(db)
        if db.scalars(select(Tenant).where(Tenant.slug == args.slug)).first():
            print(f"Barbearia demo '{args.slug}' já existe.")
            return 0
        plan = (
            db.scalars(select(Plan).where(Plan.slug == "profissional")).first()
            or db.scalars(select(Plan).order_by(Plan.id)).first()
        )
        owner = db.scalars(select(User).where(User.email == email)).first()
        if not owner:
            owner = User(
                name=args.owner_name,
                email=email,
                phone="11988887777",
                password_hash=hash_password(password),
                platform_role="user",
                is_active=True,
            )
            db.add(owner)
            db.flush()
        tenant = Tenant(
            name=args.name,
            slug=args.slug,
            description="Barbearia premium com atendimento personalizado, ambiente acolhedor e profissionais especializados.",
            phone="1133334444",
            whatsapp="11988887777",
            email=email,
            address="Rua das Tesouras, 120",
            city="São Paulo",
            state="SP",
            postal_code="01000-000",
            timezone="America/Sao_Paulo",
            status="active",
            settings={
                "booking_rules": {
                    "booking_min_advance_minutes": 30,
                    "booking_max_advance_days": 60,
                    "cancellation_min_hours": 2,
                    "allow_customer_cancel": True,
                    "slot_step_minutes": 30,
                    "auto_confirm_booking": True,
                }
            },
        )
        db.add(tenant)
        db.flush()
        seed_default_business_hours(db, tenant.id)
        db.add(TenantMember(tenant_id=tenant.id, user_id=owner.id, role="owner", is_active=True))
        create_subscription_for_tenant(db, tenant.id, plan)
        service_defs = [
            ("Corte masculino", "Corte moderno com finalização e consultoria de estilo.", "Cortes", 5000, 30),
            ("Barba completa", "Modelagem, toalha quente e hidratação da barba.", "Barba", 4000, 30),
            ("Corte + barba", "Combo completo com corte e barba.", "Combos", 8000, 60),
            ("Sobrancelha", "Design e alinhamento de sobrancelha.", "Estética", 2000, 15),
            ("Pigmentação de barba", "Realce de falhas com pigmentação profissional.", "Estética", 7000, 45),
        ]
        services = []
        for name, description, category, price, duration in service_defs:
            svc = Service(
                tenant_id=tenant.id,
                name=name,
                description=description,
                category=category,
                price_cents=price,
                duration_minutes=duration,
            )
            db.add(svc)
            services.append(svc)
        db.flush()
        pro_defs = [
            (
                "Rafael Almeida",
                "Barbeiro especialista em cortes clássicos e degradê.",
                [0, 1, 2],
                "11999990001",
            ),
            (
                "Bruno Costa",
                "Especialista em barba, pigmentação e visagismo.",
                [0, 1, 2, 3, 4],
                "11999990002",
            ),
        ]
        professionals = []
        for idx, (name, bio, svc_indices, phone) in enumerate(pro_defs):
            pro = Professional(
                tenant_id=tenant.id,
                name=name,
                bio=bio,
                phone=phone,
                email=f"{slugify(name)}@demo.barbaflow.local",
                sort_order=idx,
            )
            db.add(pro)
            db.flush()
            for i in svc_indices:
                db.add(
                    ProfessionalService(
                        tenant_id=tenant.id, professional_id=pro.id, service_id=services[i].id
                    )
                )
            seed_professional_schedule(db, tenant.id, pro.id)
            professionals.append(pro)
        db.flush()
        customer_defs = [
            ("Lucas Ferreira", "11991110001", "lucas@example.com"),
            ("Pedro Henrique", "11991110002", "pedro@example.com"),
            ("Marcos Silva", "11991110003", "marcos@example.com"),
            ("João Pereira", "11991110004", "joao@example.com"),
        ]
        customers = []
        for name, phone, customer_email in customer_defs:
            c = Customer(
                tenant_id=tenant.id,
                name=name,
                phone=phone,
                email=customer_email,
                consent_whatsapp=True,
                created_by_user_id=owner.id,
            )
            db.add(c)
            customers.append(c)
        db.flush()
        local_now = utc_naive_to_local(utcnow(), tenant.timezone)
        today = local_now.date()
        # Two completed appointments yesterday with payments.
        yesterday = today - timedelta(days=1)
        while yesterday.weekday() == 6:
            yesterday -= timedelta(days=1)
        created_demo = 0
        for idx, hour in enumerate([10, 14]):
            svc = services[idx]
            pro = professionals[idx]
            start = local_to_utc_naive(yesterday, time(hour, 0), tenant.timezone)
            appt, _ = create_appointment(
                db,
                tenant=tenant,
                service=svc,
                professional=pro,
                customer_id=customers[idx].id,
                start_at=start,
                end_at=start + timedelta(minutes=svc.duration_minutes),
                status="completed",
                source="panel",
                notes=None,
                actor_id=owner.id,
            )
            appt.completed_at = start + timedelta(minutes=svc.duration_minutes)
            db.add(
                Payment(
                    tenant_id=tenant.id,
                    appointment_id=appt.id,
                    customer_id=customers[idx].id,
                    amount_cents=svc.price_cents,
                    method="pix" if idx == 0 else "credit",
                    status="paid",
                    paid_at=start + timedelta(minutes=svc.duration_minutes),
                    created_by_user_id=owner.id,
                )
            )
            created_demo += 1
        # Upcoming appointments on the next open day.
        day = today
        if local_now.time() >= time(17, 0) or day.weekday() == 6:
            day = today + timedelta(days=1)
            while day.weekday() == 6:
                day += timedelta(days=1)
        planned = [(10, 0, 0, 0, 2), (11, 30, 1, 1, 3), (14, 0, 2, 0, 1)]
        for hour, minute, svc_idx, pro_idx, cust_idx in planned:
            svc = services[svc_idx]
            pro = professionals[pro_idx]
            start = local_to_utc_naive(day, time(hour, minute), tenant.timezone)
            if start <= utcnow():
                continue
            appt, _ = create_appointment(
                db,
                tenant=tenant,
                service=svc,
                professional=pro,
                customer_id=customers[cust_idx].id,
                start_at=start,
                end_at=start + timedelta(minutes=svc.duration_minutes),
                status="confirmed",
                source="panel",
                notes=None,
                actor_id=owner.id,
            )
            created_demo += 1
        db.add(
            Expense(
                tenant_id=tenant.id,
                description="Produtos de barbearia",
                category="produtos",
                amount_cents=18500,
                incurred_on=today,
                created_by_user_id=owner.id,
            )
        )
        db.add(
            Expense(
                tenant_id=tenant.id,
                description="Energia e aluguel",
                category="estrutura",
                amount_cents=90000,
                incurred_on=today - timedelta(days=2),
                created_by_user_id=owner.id,
            )
        )
        log_audit(
            db, "demo.seeded", tenant_id=tenant.id, actor=owner, entity_type="tenant", entity_id=tenant.id
        )
        db.commit()
    print("Barbearia demo criada com sucesso.")
    print(f"URL pública: {settings.public_base_url.rstrip('/')}/b/{args.slug}")
    print(f"Login do dono: {email}")
    print(f"Senha do dono: {password}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="barbaflow", description="BarbaFlow — comandos administrativos")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("init-db", help="Cria as tabelas e proteções do banco (desenvolvimento)")
    p.set_defaults(func=cmd_init_db)

    p = sub.add_parser("seed-plans", help="Cria os planos padrão")
    p.set_defaults(func=cmd_seed_plans)

    p = sub.add_parser("create-superadmin", help="Provisiona um superadministrador (sem senha padrão)")
    p.add_argument("--email")
    p.add_argument("--password")
    p.add_argument("--name")
    p.set_defaults(func=cmd_create_superadmin)

    p = sub.add_parser("reset-password", help="Redefine a senha de um usuário")
    p.add_argument("--email", required=True)
    p.add_argument("--password", required=True)
    p.set_defaults(func=cmd_reset_password)

    p = sub.add_parser(
        "import-legacy", help="Importa usuários do antigo banco BarberUp (preserva hashes bcrypt)"
    )
    p.add_argument("--path", default=str(Path(__file__).resolve().parents[1] / "barberup.db"))
    p.set_defaults(func=cmd_import_legacy)

    p = sub.add_parser("process-notifications", help="Processa a fila de notificações pendentes")
    p.set_defaults(func=cmd_process_notifications)

    p = sub.add_parser("send-reminders", help="Enfileira lembretes dos atendimentos das próximas 24h")
    p.set_defaults(func=cmd_send_reminders)

    p = sub.add_parser("seed-demo", help="Cria uma barbearia demo com dados reais de exemplo")
    p.add_argument("--slug", default="demo")
    p.add_argument("--name", default="Barbearia BarbaFlow Demo")
    p.add_argument("--owner-name", default="Dono da Barbearia")
    p.add_argument("--email", default="dono@demo.barbaflow.local")
    p.add_argument("--password")
    p.set_defaults(func=cmd_seed_demo)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args) or 0)


if __name__ == "__main__":
    raise SystemExit(main())
