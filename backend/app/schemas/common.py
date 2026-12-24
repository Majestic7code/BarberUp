from datetime import UTC, datetime
from typing import Annotated

from pydantic import BaseModel, BeforeValidator, ConfigDict, PlainSerializer, field_validator


def to_naive_utc(value):
    if value is None or isinstance(value, datetime) and value.tzinfo is None:
        return value
    if isinstance(value, str):
        value = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if isinstance(value, datetime) and value.tzinfo is not None:
        return value.astimezone(UTC).replace(tzinfo=None)
    return value


def _serialize_utc(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


UTCDateTimeIn = Annotated[datetime, BeforeValidator(to_naive_utc)]
UTCDateTimeOut = Annotated[datetime, PlainSerializer(_serialize_utc, return_type=str)]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class MessageOut(BaseModel):
    message: str


class TimeStringMixin(BaseModel):
    @field_validator(
        "open_time",
        "close_time",
        "break_start",
        "break_end",
        "start_time",
        "end_time",
        mode="before",
        check_fields=False,
    )
    @classmethod
    def normalize_time(cls, value):
        if value is None:
            return None
        if hasattr(value, "strftime"):
            return value.strftime("%H:%M")
        text = str(value)
        return text[:5] if len(text) >= 5 else text


class TimeRangeValidationMixin(BaseModel):
    @staticmethod
    def check_times(
        start: str | None, end: str | None, label_start: str = "início", label_end: str = "fim"
    ) -> None:
        if start and end and start >= end:
            raise ValueError(f"O horário de {label_start} deve ser anterior ao de {label_end}")


def forbid_null_fields(model: BaseModel, fields: tuple[str, ...]) -> None:
    """Impede que campos não anuláveis sejam enviados explicitamente como null em PATCH/PUT."""
    nulls = [name for name in fields if name in model.model_fields_set and getattr(model, name) is None]
    if nulls:
        raise ValueError("Estes campos não podem ser nulos: " + ", ".join(nulls))
