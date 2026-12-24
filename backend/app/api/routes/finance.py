import csv
import io
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import TenantContext, client_ip, require_tenant
from app.core.timeutils import month_bounds, period_bounds_utc, utc_naive_to_local, utcnow
from app.db.models import Appointment, Expense, Payment
from app.db.session import get_db
from app.schemas.barber import (
    ExpenseIn,
    ExpenseOut,
    ExpenseUpdateIn,
    FinanceSummaryOut,
    PaymentIn,
    PaymentOut,
    PaymentUpdateIn,
)
from app.schemas.common import MessageOut
from app.services.audit import log_audit
from app.services.barber_helpers import (
    owned_appointment,
    owned_customer,
    owned_expense,
    owned_payment,
    serialize_payments,
)

router = APIRouter(prefix="/barber/finance", tags=["Financeiro"])
WRITE = ("owner", "manager")


def _resolve_range(tenant, date_from: date | None, date_to: date | None) -> tuple[date, date]:
    if date_from is None and date_to is None:
        today = utc_naive_to_local(utcnow(), tenant.timezone).date()
        return month_bounds(today)
    if not date_from or not date_to:
        raise HTTPException(status_code=422, detail="Informe date_from e date_to")
    if date_to < date_from:
        raise HTTPException(status_code=422, detail="date_to deve ser igual ou posterior a date_from")
    if (date_to - date_from).days > 366:
        raise HTTPException(status_code=422, detail="Período máximo de 366 dias")
    return date_from, date_to


def _summary(db: Session, tenant, date_from: date, date_to: date) -> FinanceSummaryOut:
    start_utc, end_utc = period_bounds_utc(date_from, date_to, tenant.timezone)
    paid_rows = list(
        db.scalars(
            select(Payment).where(
                Payment.tenant_id == tenant.id,
                Payment.status == "paid",
                Payment.paid_at >= start_utc,
                Payment.paid_at < end_utc,
            )
        ).all()
    )
    received = sum(p.amount_cents for p in paid_rows)
    pending = (
        db.scalar(
            select(func.coalesce(func.sum(Payment.amount_cents), 0)).where(
                Payment.tenant_id == tenant.id,
                Payment.status == "pending",
                Payment.created_at >= start_utc,
                Payment.created_at < end_utc,
            )
        )
        or 0
    )
    expenses = (
        db.scalar(
            select(func.coalesce(func.sum(Expense.amount_cents), 0)).where(
                Expense.tenant_id == tenant.id,
                Expense.incurred_on >= date_from,
                Expense.incurred_on <= date_to,
            )
        )
        or 0
    )
    completed_count, completed_value = db.execute(
        select(func.count(Appointment.id), func.coalesce(func.sum(Appointment.price_cents), 0)).where(
            Appointment.tenant_id == tenant.id,
            Appointment.status == "completed",
            Appointment.start_at >= start_utc,
            Appointment.start_at < end_utc,
        )
    ).one()
    total_appointments = (
        db.scalar(
            select(func.count(Appointment.id)).where(
                Appointment.tenant_id == tenant.id,
                Appointment.start_at >= start_utc,
                Appointment.start_at < end_utc,
            )
        )
        or 0
    )
    cancelled = (
        db.scalar(
            select(func.count(Appointment.id)).where(
                Appointment.tenant_id == tenant.id,
                Appointment.start_at >= start_utc,
                Appointment.start_at < end_utc,
                Appointment.status == "cancelled",
            )
        )
        or 0
    )
    by_method: dict[str, int] = {}
    paid_by_day: dict[date, int] = {}
    for p in paid_rows:
        by_method[p.method] = by_method.get(p.method, 0) + p.amount_cents
        day = utc_naive_to_local(p.paid_at, tenant.timezone).date()
        paid_by_day[day] = paid_by_day.get(day, 0) + p.amount_cents
    expense_rows = db.execute(
        select(Expense.incurred_on, func.coalesce(func.sum(Expense.amount_cents), 0))
        .where(
            Expense.tenant_id == tenant.id,
            Expense.incurred_on >= date_from,
            Expense.incurred_on <= date_to,
        )
        .group_by(Expense.incurred_on)
    ).all()
    expense_by_day = {row[0]: int(row[1]) for row in expense_rows}
    by_day = []
    cursor = date_from
    while cursor <= date_to:
        by_day.append(
            {
                "date": cursor.isoformat(),
                "received_cents": paid_by_day.get(cursor, 0),
                "expenses_cents": expense_by_day.get(cursor, 0),
                "profit_cents": paid_by_day.get(cursor, 0) - expense_by_day.get(cursor, 0),
            }
        )
        cursor += timedelta(days=1)
    return FinanceSummaryOut(
        date_from=date_from.isoformat(),
        date_to=date_to.isoformat(),
        received_cents=int(received),
        pending_cents=int(pending),
        expenses_cents=int(expenses),
        estimated_profit_cents=int(received) - int(expenses),
        completed_services_count=int(completed_count or 0),
        completed_services_value_cents=int(completed_value or 0),
        average_ticket_cents=int(received // len(paid_rows)) if paid_rows else 0,
        cancellation_rate=round((cancelled / total_appointments * 100) if total_appointments else 0, 1),
        by_method=by_method,
        by_day=by_day,
    )


@router.get("/summary", response_model=FinanceSummaryOut)
def finance_summary(
    date_from: date | None = None,
    date_to: date | None = None,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    start, end = _resolve_range(ctx.tenant, date_from, date_to)
    return _summary(db, ctx.tenant, start, end)


@router.get("/payments")
def list_payments(
    date_from: date | None = None,
    date_to: date | None = None,
    status: str | None = None,
    method: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    stmt = select(Payment).where(Payment.tenant_id == ctx.tenant.id)
    if date_from or date_to:
        start, end = _resolve_range(ctx.tenant, date_from, date_to)
        start_utc, end_utc = period_bounds_utc(start, end, ctx.tenant.timezone)
        stmt = stmt.where(
            func.coalesce(Payment.paid_at, Payment.created_at) >= start_utc,
            func.coalesce(Payment.paid_at, Payment.created_at) < end_utc,
        )
    if status:
        stmt = stmt.where(Payment.status == status)
    if method:
        stmt = stmt.where(Payment.method == method)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = list(
        db.scalars(
            stmt.order_by(func.coalesce(Payment.paid_at, Payment.created_at).desc(), Payment.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
    )
    return {
        "items": [p.model_dump(mode="json") for p in serialize_payments(db, rows)],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


def _check_appointment_amount(
    db: Session, appointment: Appointment, new_amount: int, exclude_payment_id: int | None = None
) -> None:
    stmt = select(func.coalesce(func.sum(Payment.amount_cents), 0)).where(
        Payment.tenant_id == appointment.tenant_id,
        Payment.appointment_id == appointment.id,
        Payment.status.in_(("paid", "pending")),
    )
    if exclude_payment_id:
        stmt = stmt.where(Payment.id != exclude_payment_id)
    existing = db.scalar(stmt) or 0
    if existing + new_amount > appointment.price_cents:
        raise HTTPException(status_code=422, detail="O total de pagamentos excede o valor do atendimento")


@router.post("/payments", response_model=PaymentOut, status_code=201)
def create_payment(
    data: PaymentIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    if data.status not in ("paid", "pending"):
        raise HTTPException(status_code=422, detail="Status inicial deve ser pago ou pendente")
    appointment = None
    if data.appointment_id is not None:
        appointment = owned_appointment(db, ctx, data.appointment_id)
        if appointment.status != "completed":
            raise HTTPException(
                status_code=422, detail="Conclua o atendimento antes de registrar o pagamento"
            )
        if data.status in ("paid", "pending"):
            _check_appointment_amount(db, appointment, data.amount_cents)
    elif data.customer_id is not None:
        owned_customer(db, ctx, data.customer_id)
    paid_at = None
    if data.status == "paid":
        paid_at = data.paid_at or utcnow()
    payment = Payment(
        tenant_id=ctx.tenant.id,
        appointment_id=appointment.id if appointment else None,
        customer_id=appointment.customer_id if appointment else data.customer_id,
        amount_cents=data.amount_cents,
        method=data.method,
        status=data.status,
        paid_at=paid_at,
        notes=data.notes,
        created_by_user_id=ctx.user.id,
    )
    db.add(payment)
    db.flush()
    log_audit(
        db,
        "payment.created",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="payment",
        entity_id=payment.id,
        meta={"amount_cents": payment.amount_cents, "method": payment.method, "status": payment.status},
        ip_address=client_ip(request),
    )
    db.commit()
    return serialize_payments(db, [payment])[0]


@router.patch("/payments/{payment_id}", response_model=PaymentOut)
def update_payment(
    payment_id: int,
    data: PaymentUpdateIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    payment = owned_payment(db, ctx, payment_id)
    changes = data.model_dump(exclude_unset=True)
    new_amount = changes.get("amount_cents", payment.amount_cents)
    new_status = changes.get("status", payment.status)
    if payment.appointment_id and new_status in ("paid", "pending"):
        appointment = owned_appointment(db, ctx, payment.appointment_id)
        _check_appointment_amount(db, appointment, new_amount, exclude_payment_id=payment.id)
    for key, value in changes.items():
        setattr(payment, key, value)
    if new_status == "paid" and payment.paid_at is None:
        payment.paid_at = changes.get("paid_at") or utcnow()
    if new_status == "pending":
        payment.paid_at = None
    log_audit(
        db,
        "payment.updated",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="payment",
        entity_id=payment.id,
        meta={"fields": list(data.model_fields_set)},
        ip_address=client_ip(request),
    )
    db.commit()
    return serialize_payments(db, [payment])[0]


@router.delete("/payments/{payment_id}", response_model=MessageOut)
def delete_payment(
    payment_id: int,
    request: Request,
    ctx: TenantContext = Depends(require_tenant("owner")),
    db: Session = Depends(get_db),
):
    payment = owned_payment(db, ctx, payment_id)
    log_audit(
        db,
        "payment.deleted",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="payment",
        entity_id=payment.id,
        meta={"amount_cents": payment.amount_cents},
        ip_address=client_ip(request),
    )
    db.delete(payment)
    db.commit()
    return {"message": "Pagamento removido"}


@router.get("/expenses")
def list_expenses(
    date_from: date | None = None,
    date_to: date | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    stmt = select(Expense).where(Expense.tenant_id == ctx.tenant.id)
    if date_from:
        stmt = stmt.where(Expense.incurred_on >= date_from)
    if date_to:
        stmt = stmt.where(Expense.incurred_on <= date_to)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = list(
        db.scalars(
            stmt.order_by(Expense.incurred_on.desc(), Expense.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
    )
    return {
        "items": [ExpenseOut.model_validate(r).model_dump(mode="json") for r in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("/expenses", response_model=ExpenseOut, status_code=201)
def create_expense(
    data: ExpenseIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    expense = Expense(
        tenant_id=ctx.tenant.id,
        description=data.description.strip(),
        category=data.category.strip(),
        amount_cents=data.amount_cents,
        incurred_on=data.incurred_on,
        notes=data.notes,
        created_by_user_id=ctx.user.id,
    )
    db.add(expense)
    db.flush()
    log_audit(
        db,
        "expense.created",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="expense",
        entity_id=expense.id,
        meta={"amount_cents": expense.amount_cents},
        ip_address=client_ip(request),
    )
    db.commit()
    db.refresh(expense)
    return ExpenseOut.model_validate(expense)


@router.patch("/expenses/{expense_id}", response_model=ExpenseOut)
def update_expense(
    expense_id: int,
    data: ExpenseUpdateIn,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    expense = owned_expense(db, ctx, expense_id)
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(expense, key, value)
    log_audit(
        db,
        "expense.updated",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="expense",
        entity_id=expense.id,
        meta={"fields": list(data.model_fields_set)},
        ip_address=client_ip(request),
    )
    db.commit()
    db.refresh(expense)
    return ExpenseOut.model_validate(expense)


@router.delete("/expenses/{expense_id}", response_model=MessageOut)
def delete_expense(
    expense_id: int,
    request: Request,
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    expense = owned_expense(db, ctx, expense_id)
    log_audit(
        db,
        "expense.deleted",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="expense",
        entity_id=expense.id,
        meta={"amount_cents": expense.amount_cents},
        ip_address=client_ip(request),
    )
    db.delete(expense)
    db.commit()
    return {"message": "Despesa removida"}


def _safe_cell(value) -> str:
    text = "" if value is None else str(value)
    if text[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


@router.get("/export.csv")
def export_csv(
    date_from: date | None = None,
    date_to: date | None = None,
    kind: str = Query(default="payments", pattern="^(payments|expenses)$"),
    ctx: TenantContext = Depends(require_tenant(*WRITE)),
    db: Session = Depends(get_db),
):
    start, end = _resolve_range(ctx.tenant, date_from, date_to)
    start_utc, end_utc = period_bounds_utc(start, end, ctx.tenant.timezone)
    output = io.StringIO()
    writer = csv.writer(output)
    if kind == "payments":
        writer.writerow(
            ["Data", "Referência", "Cliente", "Valor (centavos)", "Método", "Status", "Observação"]
        )
        rows = list(
            db.scalars(
                select(Payment)
                .where(
                    Payment.tenant_id == ctx.tenant.id,
                    func.coalesce(Payment.paid_at, Payment.created_at) >= start_utc,
                    func.coalesce(Payment.paid_at, Payment.created_at) < end_utc,
                )
                .order_by(Payment.paid_at)
            ).all()
        )
        appts = (
            {
                a.id: a
                for a in db.scalars(
                    select(Appointment).where(
                        Appointment.tenant_id == ctx.tenant.id,
                        Appointment.id.in_({p.appointment_id for p in rows if p.appointment_id}),
                    )
                ).all()
            }
            if rows
            else {}
        )
        for p in rows:
            appt = appts.get(p.appointment_id) if p.appointment_id else None
            when = p.paid_at or p.created_at
            writer.writerow(
                [
                    utc_naive_to_local(when, ctx.tenant.timezone).strftime("%d/%m/%Y %H:%M"),
                    appt.reference if appt else "",
                    p.customer_id or "",
                    f"{p.amount_cents / 100:.2f}".replace(".", ","),
                    p.method,
                    p.status,
                    _safe_cell(p.notes or ""),
                ]
            )
    else:
        writer.writerow(["Data", "Descrição", "Categoria", "Valor (centavos)", "Observação"])
        rows = list(
            db.scalars(
                select(Expense)
                .where(
                    Expense.tenant_id == ctx.tenant.id,
                    Expense.incurred_on >= start,
                    Expense.incurred_on <= end,
                )
                .order_by(Expense.incurred_on)
            ).all()
        )
        for e in rows:
            writer.writerow(
                [
                    e.incurred_on.strftime("%d/%m/%Y"),
                    _safe_cell(e.description),
                    _safe_cell(e.category),
                    f"{e.amount_cents / 100:.2f}".replace(".", ","),
                    _safe_cell(e.notes or ""),
                ]
            )
    data = "\ufeff" + output.getvalue()
    filename = f"barbaflow-{kind}-{start.isoformat()}-{end.isoformat()}.csv"
    log_audit(
        db,
        "finance.exported",
        tenant_id=ctx.tenant.id,
        actor=ctx.user,
        entity_type="report",
        meta={"kind": kind, "date_from": start.isoformat(), "date_to": end.isoformat()},
    )
    db.commit()
    return StreamingResponse(
        iter([data.encode("utf-8")]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
