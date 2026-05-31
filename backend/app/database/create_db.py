from app.database.base import Base
from app.database.connection import engine

import app.database.models

Base.metadata.create_all(bind=engine)

print("Banco criado com Sucesso!")