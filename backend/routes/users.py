from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from schemas.user import (
    UserCreate,
    UserResponse
)

from services.user_services import create_user

from app.database.dependencies import get_db

router = APIRouter(
    prefix="/users",
    tags=["Users"]
)


@router.post(
    "/register",
    response_model=UserResponse
)
def register_user(
    user: UserCreate,
    db: Session = Depends(get_db)
):
    return create_user(db, user)