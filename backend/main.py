from fastapi import FastAPI
from routes.health import router as health_router
from routes.users import router as users_router

app = FastAPI(
    title="BarberUp API",
    version="0.1.0"
)

app.include_router(health_router)
app.include_router(users_router)


@app.get("/")
def root():
    return {"message": "BarberUp API"}
