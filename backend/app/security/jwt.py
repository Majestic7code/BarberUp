from datetime import datetime, timedelta
from jose import jwt 

SECRET_KEY = "barberup-super-secret-key"
ALGORITHM = "HS256"
ACESS_TOKEN_EXPIRE_MINUTES = 60


def create_acess_token(data: dict):
    to_encode = data.copy()

    expire = datetime.utcnow() + timedelta(
        minutes=ACESS_TOKEN_EXPIRE_MINUTES
    )

    to_encode.update({"exp": expire})

    return jwt.encode(
        to_encode,
        SECRET_KEY,
        algorithm=ALGORITHM
    )