import argparse
import os
import re
import secrets
import sqlite3
import sys
from datetime import time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select, update

from app.core.config import settings
from app.core.security import (
    hash_password,
    normalize_email,
    normalize_phone,
    slugify,
    validate_password_strength,
)
from app.core.timeutils import local_to_utc_naive, utc_naive_to_local, utcnow
from app.db.models import (
    Customer,
    Expense,
    PasswordResetToken,
    Payment,
    Professional,
    ProfessionalService,
    RefreshToken,
    Service,
    Tenant,
    TenantMember,
    User,
)
from app.db.session import SessionLocal, init_db
from app.services.audit import log_audit
from app.services.booking import (
    create_appointment,
    seed_default_business_hours,
    seed_professional_schedule,
)
from app.services.notifications import enqueue_reminders, process_pending

SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
DEFAULT_BOOKING_RULES = {
    "booking_min_advance_minutes": 60,
    "booking_max_advance_days": 60,
    "cancellation_min_hours": 2,
    "allow_customer_cancel": True,
    "slot_step_minutes": 30,
    "auto_confirm_booking": True,
}


def _init() -> None:
    init_db()


def cmd_init_db(_args) -> int:
    _init()
    print(f"Banco inicializado em: {settings.database_url}")
    return 0


def cmd_create_tenant_owner(args) -> int:
    """Provisiona a primeira conta de dono de uma barbearia (sem senha padrão)."""
    _init()
    shop_name = (args.shop_name or "").strip()
    slug = (args.slug or "").strip().lower()
    owner_name = (args.owner_name or "").strip()
    email = normalize_email(args.owner_email) or ""
    password = args.owner_password or os.getenv("BARBAFLOW_OWNER_PASSWORD") or ""
    timezone = (args.timezone or "America/Sao_Paulo").strip()
    errors: list[str] = []
    if len(shop_name) < 2 or len(shop_name) > 120:
        errors.append("--shop-name deve ter entre 2 e 120 caracteres.")
    if not SLUG_RE.match(slug) or not (2 <= len(slug) <= 70):
        errors.append(
            "--slug deve ter de 2 a 70 caracteres usando apenas letras minúsculas, números e hífens."
        )
    if len(owner_name) < 2 or len(owner_name) > 120:
        errors.append("--owner-name deve ter entre 2 e 120 caracteres.")
    if not email or "@" not in email:
        errors.append("--owner-email deve ser um e-mail válido.")
    if not password:
        errors.append(
            "--owner-password (ou variável de ambiente BARBAFLOW_OWNER_PASSWORD) é obrigatório; nenhuma senha padrão é usada."
        )
    else:
        try:
            validate_password_strength(password)
        except ValueError as exc:
            errors.append(f"Senha inválida: {exc}")
    try:
        ZoneInfo(timezone)
    except ZoneInfoNotFoundError:
        errors.append(f"--timezone inválido: {timezone}")
    state = (args.state or "").strip().upper() or None
    if state and len(state) != 2:
        errors.append("--state deve ter 2 letras (UF).")
    owner_phone = normalize_phone(args.owner_phone) if args.owner_phone else None
    if owner_phone and not (10 <= len(owner_phone) <= 15):
        errors.append("--owner-phone inválido: informe DDD + número.")
    shop_email = normalize_email(args.shop_email) if args.shop_email else None
    if shop_email and "@" not in shop_email:
        errors.append("--shop-email deve ser um e-mail válido.")
    if errors:
        for message in errors:
            print(message, file=sys.stderr)
        return 2

    with SessionLocal() as db:
        if db.scalars(select(User.id).where(User.email == email)).first():
            print(f"Já existe um usuário com o e-mail {email}.", file=sys.stderr)
            return 2
        if db.scalars(select(Tenant.id).where(Tenant.slug == slug)).first():
            print(f"Já existe uma barbearia com o slug '{slug}'.", file=sys.stderr)
            return 2
        owner = User(
            name=owner_name,
            email=email,
            phone=owner_phone,
            password_hash=hash_password(password),
            platform_role="user",
            is_active=True,
        )
        tenant = Tenant(
            name=shop_name,
            slug=slug,
            description=(args.description or "").strip() or None,
            phone=(args.phone or "").strip() or None,
            email=shop_email,
            city=(args.city or "").strip() or None,
            state=state,
            timezone=timezone,
            status="active",
            settings={"booking_rules": dict(DEFAULT_BOOKING_RULES)},
        )
        try:
            db.add(owner)
            db.flush()
            db.add(tenant)
            db.flush()
            seed_default_business_hours(db, tenant.id)
            db.add(TenantMember(tenant_id=tenant.id, user_id=owner.id, role="owner", is_active=True))
            log_audit(
                db,
                "tenant.owner_provisioned",
                tenant_id=tenant.id,
                actor=owner,
                entity_type="tenant",
                entity_id=tenant.id,
                meta={"name": tenant.name, "slug": tenant.slug, "owner": owner.email},
            )
            db.commit()
        except Exception:
            db.rollback()
            raise
        shop_url = f"{settings.public_base_url.rstrip('/')}/b/{tenant.slug}"
        panel_url = f"{settings.frontend_url.rstrip('/')}/login"
    print("Barbearia e dono provisionados com sucesso.")
    print(f"Barbearia: {shop_name} (slug: {slug})")
    print(f"Página pública: {shop_url}")
    print(f"Dono: {owner_name} <{email}>")
    print(f"Acesso ao painel: {panel_url}")
    print("Senha: definida por você e não é exibida nem armazenada em texto puro.")
    return 0


def _revoke_user_sessions(db, user_id: int) -> None:
    now = utcnow()
    db.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    db.execute(
        update(PasswordResetToken)
        .where(PasswordResetToken.user_id == user_id, PasswordResetToken.used_at.is_(None))
        .values(used_at=now)
    )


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
            _revoke_user_sessions(db, user.id)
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
        _revoke_user_sessions(db, user.id)
        log_audit(db, "auth.password_reset_by_cli", actor=user, entity_type="user", entity_id=user.id)
        db.commit()
    print(f"Senha redefinida para {args.email}")
    return 0


def cmd_create_barber_access(args) -> int:
    """Cria/atualiza o login de um barbeiro e vincula ao profissional informado."""
    _init()
    email = normalize_email(args.email) or ""
    password = args.password or os.getenv("BARBAFLOW_BARBER_PASSWORD") or ""
    try:
        validate_password_strength(password)
    except ValueError as exc:
        print(f"Senha inválida: {exc}", file=sys.stderr)
        return 2
    if "@" not in email:
        print("Informe um --email válido.", file=sys.stderr)
        return 2
    slug = (args.tenant_slug or "").strip().lower()
    with SessionLocal() as db:
        tenant = db.scalars(
            select(Tenant).where(Tenant.slug == slug, Tenant.deleted_at.is_(None))
        ).first()
        if not tenant:
            print(f"Barbearia não encontrada para o slug '{slug}'.", file=sys.stderr)
            return 1
        professional = db.get(Professional, args.professional_id)
        if not professional or professional.tenant_id != tenant.id or professional.deleted_at is not None:
            print("Profissional não encontrado nesta barbearia.", file=sys.stderr)
            return 1
        if not professional.is_active:
            print("Profissional inativo. Ative-o no painel antes de criar o acesso.", file=sys.stderr)
            return 1
        if professional.user_id is not None:
            linked = db.get(User, professional.user_id)
            if linked and (normalize_email(linked.email) or "") != email:
                print(
                    "Este profissional já está vinculado a outro login. Use o mesmo e-mail ou desvincule antes.",
                    file=sys.stderr,
                )
                return 1
        user = db.scalars(select(User).where(User.email == email)).first()
        member = None
        if user:
            if user.platform_role != "user":
                print("Este e-mail pertence a um superadministrador da plataforma.", file=sys.stderr)
                return 1
            member = db.scalars(
                select(TenantMember).where(
                    TenantMember.tenant_id == tenant.id, TenantMember.user_id == user.id
                )
            ).first()
            if member and member.role != "barber":
                print("Este usuário já possui outro papel nesta barbearia.", file=sys.stderr)
                return 1
            if db.scalars(select(Customer.id).where(Customer.user_id == user.id).limit(1)).first():
                print(
                    "Este e-mail pertence a uma conta de cliente; use outro e-mail para o barbeiro.",
                    file=sys.stderr,
                )
                return 1
            user.password_hash = hash_password(password)
            user.is_active = True
            _revoke_user_sessions(db, user.id)
        else:
            user = User(
                name=professional.name,
                email=email,
                phone=professional.phone,
                password_hash=hash_password(password),
                platform_role="user",
                is_active=True,
            )
            db.add(user)
            db.flush()
        if member:
            member.role = "barber"
            member.is_active = True
        else:
            db.add(TenantMember(tenant_id=tenant.id, user_id=user.id, role="barber", is_active=True))
        professional.user_id = user.id
        log_audit(
            db,
            "barber.access_provisioned",
            tenant_id=tenant.id,
            actor=user,
            entity_type="professional",
            entity_id=professional.id,
            meta={"email": email},
        )
        db.commit()
    print(f"Acesso de barbeiro provisionado para {email} (barbearia '{slug}', profissional #{args.professional_id}).")
    print("Senha definida pelo operador e não exibida.")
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
        if db.scalars(select(Tenant).where(Tenant.slug == args.slug)).first():
            print(f"Barbearia demo '{args.slug}' já existe.")
            return 0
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
        barber_email = normalize_email(args.barber_email or "barbeiro@demo.barbaflow.local") or ""
        barber = db.scalars(select(User).where(User.email == barber_email)).first()
        if not barber:
            barber = User(
                name="Barbeiro Demo",
                email=barber_email,
                phone="11988887766",
                password_hash=hash_password(password),
                platform_role="user",
                is_active=True,
            )
            db.add(barber)
            db.flush()
        if not db.scalars(
            select(TenantMember).where(
                TenantMember.tenant_id == tenant.id, TenantMember.user_id == barber.id
            )
        ).first():
            db.add(TenantMember(tenant_id=tenant.id, user_id=barber.id, role="barber", is_active=True))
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
        # O login demo de barbeiro gerencia o expediente do primeiro profissional demo.
        professionals[0].user_id = barber.id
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
                consent_email=True,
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
    print(f"Login do barbeiro (demo): {barber_email}")
    print(f"Senha do barbeiro (demo): {password}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="barbaflow", description="BarbaFlow — comandos administrativos")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("init-db", help="Cria as tabelas e proteções do banco (desenvolvimento)")
    p.set_defaults(func=cmd_init_db)

    p = sub.add_parser(
        "create-tenant-owner",
        help="Provisiona a primeira conta de dono e a barbearia (sem senha padrão)",
    )
    p.add_argument("--shop-name", required=True, help="Nome da barbearia")
    p.add_argument("--slug", required=True, help="Endereço público (letras minúsculas, números e hífens)")
    p.add_argument("--owner-name", required=True, help="Nome do dono")
    p.add_argument("--owner-email", required=True, help="E-mail de acesso do dono")
    p.add_argument(
        "--owner-password",
        help="Senha segura do dono (ou use a variável de ambiente BARBAFLOW_OWNER_PASSWORD)",
    )
    p.add_argument("--owner-phone", help="Telefone do dono (opcional)")
    p.add_argument("--shop-email", help="E-mail público da barbearia (opcional)")
    p.add_argument("--phone", help="Telefone público da barbearia (opcional)")
    p.add_argument("--city", help="Cidade da barbearia (opcional)")
    p.add_argument("--state", help="UF da barbearia (opcional)")
    p.add_argument("--timezone", default="America/Sao_Paulo", help="Fuso IANA (padrão America/Sao_Paulo)")
    p.add_argument("--description", help="Descrição pública da barbearia (opcional)")
    p.set_defaults(func=cmd_create_tenant_owner)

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
        "create-barber-access",
        help="Cria/atualiza o login de um barbeiro e vincula ao profissional informado",
    )
    p.add_argument("--tenant-slug", required=True, help="Slug da barbearia")
    p.add_argument("--professional-id", required=True, type=int, help="ID do profissional na barbearia")
    p.add_argument("--email", required=True, help="E-mail de acesso do barbeiro")
    p.add_argument(
        "--password",
        help="Senha segura do barbeiro (ou use a variável de ambiente BARBAFLOW_BARBER_PASSWORD)",
    )
    p.set_defaults(func=cmd_create_barber_access)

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
    p.add_argument("--barber-email", default="barbeiro@demo.barbaflow.local", help="E-mail do usuário demo com papel de barbeiro")
    p.set_defaults(func=cmd_seed_demo)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args) or 0)


if __name__ == "__main__":
    raise SystemExit(main())
