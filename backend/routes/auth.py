from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from schemas.auth import LoginRequest

from services.user_services import(
    get_user_by_email
)

from app.database.dependencies import get_db

from app.security.password import verify_password
from app.security.jwt import create_acess_token

router = APIRouter(
    prefix="/auth",
    tags=["Auth"]
)

@router.post("/login")
def login(
    data: LoginRequest,
    db: Session = Depends(get_db)
):
    
    user = get_user_by_email(
        db,
        data.email
    )

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Credenciais inválidas"
        )
    
    if not verify_password(
        data.password,
        user.password
    ):
        raise HTTPException(
            status_code=401,
            detail="Credenciais inválidas"
        )
    
    token = create_acess_token(
        {"sub": str(user.id)}
    )

    return {
        "acess_token": token,
        "token_type": "bearer"
    }