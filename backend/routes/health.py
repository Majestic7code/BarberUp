from fastapi import APIRouter

router = APIRouter()

@router.get("/health")
def health_check():
    return {
        "status": "online",
        "project": "BarberUp",
        "version": "0.1.0",
    }