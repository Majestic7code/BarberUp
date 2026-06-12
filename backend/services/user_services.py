from models.user import User
from app.security.password import hash_password


def create_user(db, user_data):
    user = User(
        name = user_data.name,
        email=user_data.email,
        password=hash_password(user_data.password)
    )

    db.add(user)
    db.commit()
    db.refresh(user)

    return user

def get_user_by_email(
        db,
        email: str
):
    return db.query(User).filter(
        User.email == email
    ).first()